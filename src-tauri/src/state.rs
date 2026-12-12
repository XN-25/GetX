use crate::commands::ai::AiConfig;
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter};
use tokio::sync::{watch, Mutex};

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgressPayload {
    pub app_id: String,
    pub stage: String,
    pub progress: u8,
    pub message: String,
}

pub struct ActiveInstall {
    /// Unique per registration: set_pid/clear_install only touch the entry
    /// whose token matches, so a fresh operation for the same app id can
    /// never be cancelled or cleared by a stale older one's bookkeeping.
    pub token: u64,
    pub cancel_tx: watch::Sender<bool>,
    pub pid: Option<u32>,
}

/// One `register_install` result: the cancel channel plus the token the
/// operation must quote in `set_pid` / `clear_install`.
pub struct InstallRegistration {
    pub token: u64,
    pub cancel_rx: watch::Receiver<bool>,
}

static INSTALL_TOKEN: AtomicU64 = AtomicU64::new(1);

pub struct AppState {
    pub active_installs: Mutex<HashMap<String, ActiveInstall>>,
    pub ai_config: Mutex<AiConfig>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            active_installs: Mutex::new(HashMap::new()),
            ai_config: Mutex::new(crate::commands::ai::load_config_from_disk()),
        }
    }
}

impl AppState {
    pub async fn register_install(&self, app_id: &str) -> Result<InstallRegistration, String> {
        let (tx, rx) = watch::channel(false);
        let token = INSTALL_TOKEN.fetch_add(1, Ordering::Relaxed);
        let mut guard = self.active_installs.lock().await;
        if guard.contains_key(app_id) {
            return Err(format!("An operation for {app_id} is already in progress"));
        }
        guard.insert(
            app_id.to_string(),
            ActiveInstall {
                token,
                cancel_tx: tx,
                pid: None,
            },
        );
        Ok(InstallRegistration {
            token,
            cancel_rx: rx,
        })
    }

    pub async fn set_pid(&self, app_id: &str, token: u64, pid: u32) {
        let mut guard = self.active_installs.lock().await;
        if let Some(entry) = guard.get_mut(app_id) {
            if entry.token == token {
                entry.pid = Some(pid);
            }
        }
    }

    pub async fn clear_install(&self, app_id: &str, token: u64) {
        let mut guard = self.active_installs.lock().await;
        if guard.get(app_id).map(|e| e.token) == Some(token) {
            guard.remove(app_id);
        }
    }
}

/// Emits an `install-progress` event to the Tauri frontend.
pub fn emit_progress(
    app: &AppHandle,
    app_id: &str,
    stage: &str,
    progress: u8,
    message: impl Into<String>,
) {
    let payload = InstallProgressPayload {
        app_id: app_id.to_string(),
        stage: stage.to_string(),
        progress: progress.min(100),
        message: message.into(),
    };
    let _ = app.emit("install-progress", payload);
}

/// Creates a `tokio::process::Command` with `CREATE_NO_WINDOW` on Windows.
pub fn no_window_tokio_cmd(program: &str) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Creates a `std::process::Command` with `CREATE_NO_WINDOW` on Windows.
pub fn no_window_std_cmd(program: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Runs a tokio command's `output()` with a hard timeout so a hung `winget` or
/// PowerShell process can never leave a frontend spinner running forever.
/// On timeout the caller receives a clear "timed out" error the UI surfaces
/// together with its existing Retry affordance.
pub async fn timed_output(
    cmd: &mut tokio::process::Command,
    timeout_secs: u64,
    label: &str,
) -> Result<std::process::Output, String> {
    cmd.kill_on_drop(true);
    match tokio::time::timeout(std::time::Duration::from_secs(timeout_secs), cmd.output()).await {
        Ok(res) => res.map_err(|e| format!("Failed to run {label}: {e}")),
        Err(_) => Err(format!(
            "{label} timed out after {timeout_secs}s. Please retry."
        )),
    }
}

/// Returns `%LOCALAPPDATA%\GetX\Apps\<app_id>`.
pub fn portable_app_dir(app_id: &str) -> Result<PathBuf, String> {
    if app_id.is_empty()
        || app_id.chars().any(|c| matches!(c, '/' | '\\' | ':'))
        || app_id.contains("..")
        || Path::new(app_id).file_name() != Some(OsStr::new(app_id))
    {
        return Err("Portable app ID must be a bare filename.".to_string());
    }
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data)
        .join("GetX")
        .join("Apps")
        .join(app_id))
}

/// Returns `%LOCALAPPDATA%\GetX\Temp`.
pub fn temp_download_dir() -> Result<PathBuf, String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data).join("GetX").join("Temp"))
}

/// Returns `%APPDATA%\Microsoft\Windows\Start Menu\Programs\GetX`.
pub fn apphub_start_menu_dir() -> Result<PathBuf, String> {
    let app_data = std::env::var_os("APPDATA")
        .ok_or_else(|| "APPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(app_data)
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join("GetX"))
}
