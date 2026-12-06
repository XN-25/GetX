use crate::catalog::all_apps;
use crate::commands::portable::find_exe_in_dir;
use crate::commands::winget::scan_installed_apps;
use crate::state::{no_window_tokio_cmd, portable_app_dir};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use winreg::enums::*;
use winreg::RegKey;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderSettings {
    pub update_reminder: String,
    pub safety_reminder: String,
    pub minimize_to_tray: bool,
    pub last_update_notified_at: Option<i64>,
    pub last_safety_notified_at: Option<i64>,
}

impl Default for ReminderSettings {
    fn default() -> Self {
        Self {
            update_reminder: "daily".to_string(),
            safety_reminder: "weekly".to_string(),
            minimize_to_tray: true,
            last_update_notified_at: None,
            last_safety_notified_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppAuditEntry {
    pub app_id: String,
    pub winget_id: Option<String>,
    pub name: String,
    pub install_path: Option<String>,
    pub exe_path: Option<String>,
    pub signature_status: String,
    pub signer: Option<String>,
    pub size_mb: f64,
    pub days_since_last_use: Option<i64>,
    pub is_unused_60d: bool,
    pub cpu_seconds: f64,
    pub memory_mb: f64,
    pub energy_impact: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyAuditReport {
    pub scanned_at: i64,
    pub has_battery: bool,
    pub total_apps: usize,
    pub signed_count: usize,
    pub unsigned_count: usize,
    pub unused_60d_count: usize,
    pub apps: Vec<AppAuditEntry>,
}

/// Update-management preferences (Stage 2): scan schedule, global update
/// mode, per-app overrides and bookkeeping for notification de-duplication
/// and auto-update retry limits. Stored in the same audit_state.json; saves
/// read-modify-write so theme, onboarding, audit and reminder data survive.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePrefs {
    /// "manual" | "daily" | "weekly" | "onLaunch"
    pub schedule: String,
    /// "notify" | "autoUpdate" | "never"
    pub default_mode: String,
    pub last_auto_scan_at: Option<i64>,
    /// Per-app override of `default_mode`, keyed by app id. Removed when the
    /// app is uninstalled so the file does not collect stale entries.
    #[serde(default)]
    pub per_app: HashMap<String, String>,
    /// appId -> version already covered by a notification; prevents repeating
    /// the same update notification on every scan.
    #[serde(default)]
    pub notified_updates: HashMap<String, String>,
    /// appId -> auto-update attempts for the version in `version`. Lets an
    /// auto-update retry at most once per newly detected version.
    #[serde(default)]
    pub auto_update_attempts: HashMap<String, AutoUpdateAttempt>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoUpdateAttempt {
    pub version: String,
    pub attempts: u32,
}

impl Default for UpdatePrefs {
    fn default() -> Self {
        Self {
            // Defaults for new and existing users: nothing installs or scans
            // until the user opts in; schedule is checked on every launch.
            schedule: "onLaunch".to_string(),
            default_mode: "notify".to_string(),
            last_auto_scan_at: None,
            per_app: HashMap::new(),
            notified_updates: HashMap::new(),
            auto_update_attempts: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct AuditStateFile {
    settings: ReminderSettings,
    last_audit: Option<SafetyAuditReport>,
    /// UI preferences (theme, onboarding). Kept in the same state file; saves
    /// read-modify-write so audit data and reminder timestamps are preserved.
    #[serde(default)]
    ui: UiConfig,
    /// Stage 2 update-management preferences (schedule, modes, overrides).
    #[serde(default)]
    updates: UpdatePrefs,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiConfig {
    pub theme: String,
    pub onboarding_completed: bool,
    /// Installed list: show runtimes/SDKs/MSIX system packages (default off).
    #[serde(default)]
    pub show_system_components: bool,
    /// Legacy single remote catalog URL (Stage 3a). Kept only so the Stage 3
    /// multi-source migration can read and clear it; new code uses
    /// `custom_catalog_url`.
    #[serde(default)]
    pub remote_catalog_url: String,
    /// Optional user-entered remote catalog URL (Stage 3, custom source).
    #[serde(default)]
    pub custom_catalog_url: String,
    /// Whether the default hosted catalog is fetched/merged (default on).
    #[serde(default = "default_true")]
    pub default_catalog_enabled: bool,
}

fn default_true() -> bool {
    true
}

impl Default for UiConfig {
    fn default() -> Self {
        Self {
            theme: "system".to_string(),
            onboarding_completed: false,
            show_system_components: false,
            remote_catalog_url: String::new(),
            custom_catalog_url: String::new(),
            default_catalog_enabled: true,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PsBatchResult {
    has_battery: bool,
    signatures: HashMap<String, PsSigInfo>,
    processes: Vec<PsProcessInfo>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PsSigInfo {
    status: String,
    signer: Option<String>,
    days_since_access: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PsProcessInfo {
    name: String,
    path: Option<String>,
    cpu: f64,
    memory_mb: f64,
}

fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn audit_state_path() -> Result<PathBuf, String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data)
        .join("GetX")
        .join("audit_state.json"))
}

fn load_state_file() -> AuditStateFile {
    let Ok(path) = audit_state_path() else {
        return AuditStateFile::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return AuditStateFile::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_state_file(state: &AuditStateFile) -> Result<(), String> {
    let path = audit_state_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create GetX state dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize audit_state.json: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write audit_state.json: {e}"))
}

pub fn should_minimize_to_tray() -> bool {
    let state = load_state_file();
    let settings = &state.settings;
    // Hide to tray only when the tray itself or background reminders stay active;
    // otherwise closing the window exits the app fully.
    settings.minimize_to_tray
        || settings.update_reminder != "off"
        || settings.safety_reminder != "off"
}

#[tauri::command]
pub async fn get_reminder_settings() -> Result<ReminderSettings, String> {
    Ok(load_state_file().settings)
}

#[tauri::command]
pub async fn save_reminder_settings(settings: ReminderSettings) -> Result<ReminderSettings, String> {
    let mut state = load_state_file();
    state.settings = settings.clone();
    save_state_file(&state)?;
    Ok(settings)
}

#[tauri::command]
pub async fn get_ui_config() -> Result<UiConfig, String> {
    Ok(load_state_file().ui)
}

#[tauri::command]
pub async fn save_ui_config(config: UiConfig) -> Result<UiConfig, String> {
    // Read-modify-write: only the ui section changes; reminder settings and
    // the cached safety audit are loaded and written back untouched.
    let mut state = load_state_file();
    state.ui = config.clone();
    save_state_file(&state)?;
    Ok(config)
}

#[tauri::command]
pub async fn get_cached_safety_audit() -> Result<Option<SafetyAuditReport>, String> {
    Ok(load_state_file().last_audit)
}

#[tauri::command]
pub async fn get_update_prefs() -> Result<UpdatePrefs, String> {
    Ok(load_state_file().updates)
}

#[tauri::command]
pub async fn save_update_prefs(prefs: UpdatePrefs) -> Result<UpdatePrefs, String> {
    // Read-modify-write: only the `updates` section changes; theme,
    // onboarding, reminder settings and the cached audit are untouched.
    let mut state = load_state_file();
    state.updates = prefs.clone();
    save_state_file(&state)?;
    Ok(prefs)
}

#[tauri::command]
pub async fn run_safety_audit() -> Result<SafetyAuditReport, String> {
    // The audit only needs the app list; a winget-degradation warning is
    // irrelevant here (the audit surfaces its own errors).
    let installed = scan_installed_apps().await?.apps;
    let uninstall_map = tokio::task::spawn_blocking(read_uninstall_registry)
        .await
        .map_err(|e| format!("Registry scan failed: {e}"))?;

    struct ResolvedApp {
        app_id: String,
        winget_id: Option<String>,
        name: String,
        install_path: Option<PathBuf>,
        exe_path: Option<PathBuf>,
    }

    let mut resolved: Vec<ResolvedApp> = Vec::new();
    let mut exe_paths_for_ps: Vec<String> = Vec::new();

    for item in installed {
        let catalog_entry = all_apps().iter().find(|a| a.id == item.app_id);
        let mut install_path: Option<PathBuf> = None;
        let mut exe_path: Option<PathBuf> = None;

        if item.is_portable {
            if let Ok(pdir) = portable_app_dir(&item.app_id) {
                if pdir.is_dir() {
                    install_path = Some(pdir.clone());
                    if let Some(cat) = catalog_entry {
                        let exe_name = cat.executable_name.as_deref().unwrap_or(&cat.launch_exe);
                        exe_path = find_exe_in_dir(&pdir, exe_name, 2);
                    }
                }
            }
        }

        if exe_path.is_none() {
            if let Some(reg_info) = find_uninstall_match(&uninstall_map, &item.name, &item.id) {
                if install_path.is_none() {
                    install_path = reg_info.install_location.clone();
                }
                exe_path = reg_info.exe_path.clone();
            }
        }

        if exe_path.is_none() {
            if let Some(cat) = catalog_entry {
                exe_path = find_in_app_paths(&cat.launch_exe);
                if install_path.is_none() {
                    install_path = exe_path.as_ref().and_then(|p| p.parent().map(|d| d.to_path_buf()));
                }
            }
        }

        if let Some(ref ep) = exe_path {
            let s = ep.to_string_lossy().into_owned();
            if !exe_paths_for_ps.contains(&s) {
                exe_paths_for_ps.push(s);
            }
        }

        resolved.push(ResolvedApp {
            app_id: item.app_id,
            winget_id: Some(item.id),
            name: item.name,
            install_path,
            exe_path,
        });
    }

    // Run single batched PowerShell script for Authenticode signatures, last access, battery, and process stats
    let ps_data = run_batched_ps_audit(&exe_paths_for_ps).await?;

    // Compute install folder sizes in blocking pool
    let paths_for_size: Vec<Option<PathBuf>> =
        resolved.iter().map(|r| r.install_path.clone()).collect();
    let sizes = tokio::task::spawn_blocking(move || {
        paths_for_size
            .into_iter()
            .map(|p| p.map(|dir| dir_size_mb(&dir)).unwrap_or(0.0))
            .collect::<Vec<f64>>()
    })
    .await
    .unwrap_or_else(|_| vec![0.0; resolved.len()]);

    let mut entries = Vec::with_capacity(resolved.len());
    let mut signed_count = 0usize;
    let mut unsigned_count = 0usize;
    let mut unused_60d_count = 0usize;

    for (idx, app) in resolved.into_iter().enumerate() {
        let exe_str = app.exe_path.as_ref().map(|p| p.to_string_lossy().into_owned());
        let sig_info = exe_str
            .as_deref()
            .and_then(|p| ps_data.signatures.get(p));

        let signature_status = sig_info
            .map(|s| s.status.clone())
            .unwrap_or_else(|| "Unknown".to_string());
        let signer = sig_info.and_then(|s| s.signer.clone());
        let days_since_last_use = sig_info.and_then(|s| s.days_since_access);
        let is_unused_60d = days_since_last_use.map(|d| d >= 60).unwrap_or(false);

        if signature_status == "Valid" {
            signed_count += 1;
        } else if signature_status == "NotSigned" {
            unsigned_count += 1;
        }
        if is_unused_60d {
            unused_60d_count += 1;
        }

        // Match active process metrics
        let mut cpu_seconds = 0.0;
        let mut memory_mb = 0.0;
        let lower_name = app.name.to_lowercase();
        let lower_exe = app
            .exe_path
            .as_ref()
            .and_then(|p| p.file_stem())
            .and_then(|s| s.to_str())
            .map(|s| s.to_lowercase());

        for proc in &ps_data.processes {
            let matches_exe = exe_str
                .as_deref()
                .and_then(|ep| proc.path.as_deref().map(|pp| pp.eq_ignore_ascii_case(ep)))
                .unwrap_or(false);
            let matches_stem = lower_exe
                .as_deref()
                .map(|stem| proc.name.to_lowercase() == stem)
                .unwrap_or(false);
            let matches_name = proc.name.to_lowercase() == lower_name;

            if matches_exe || matches_stem || matches_name {
                cpu_seconds += proc.cpu;
                memory_mb += proc.memory_mb;
            }
        }

        let energy_impact = if ps_data.has_battery && (memory_mb > 0.0 || cpu_seconds > 0.0) {
            if cpu_seconds > 120.0 || memory_mb > 600.0 {
                Some("High".to_string())
            } else if cpu_seconds > 20.0 || memory_mb > 200.0 {
                Some("Moderate".to_string())
            } else {
                Some("Low".to_string())
            }
        } else {
            None
        };

        entries.push(AppAuditEntry {
            app_id: app.app_id,
            winget_id: app.winget_id,
            name: app.name,
            install_path: app.install_path.map(|p| p.to_string_lossy().into_owned()),
            exe_path: exe_str,
            signature_status,
            signer,
            size_mb: (sizes.get(idx).copied().unwrap_or(0.0) * 10.0).round() / 10.0,
            days_since_last_use,
            is_unused_60d,
            cpu_seconds: (cpu_seconds * 10.0).round() / 10.0,
            memory_mb: (memory_mb * 10.0).round() / 10.0,
            energy_impact,
        });
    }

    let report = SafetyAuditReport {
        scanned_at: now_epoch_secs(),
        has_battery: ps_data.has_battery,
        total_apps: entries.len(),
        signed_count,
        unsigned_count,
        unused_60d_count,
        apps: entries,
    };

    let mut state = load_state_file();
    state.last_audit = Some(report.clone());
    let _ = save_state_file(&state);

    Ok(report)
}

struct UninstallRegInfo {
    display_name: String,
    install_location: Option<PathBuf>,
    exe_path: Option<PathBuf>,
}

fn read_uninstall_registry() -> Vec<UninstallRegInfo> {
    let mut results = Vec::new();
    let subkeys = [
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
    ];

    for root in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let hive = RegKey::predef(root);
        for subkey in &subkeys {
            let Ok(parent) = hive.open_subkey(subkey) else {
                continue;
            };
            for key_name in parent.enum_keys().flatten() {
                let Ok(app_key) = parent.open_subkey(&key_name) else {
                    continue;
                };
                let Ok(display_name) = app_key.get_value::<String, _>("DisplayName") else {
                    continue;
                };
                let install_location = app_key
                    .get_value::<String, _>("InstallLocation")
                    .ok()
                    .map(|s| s.trim().trim_matches('"').to_string())
                    .filter(|s| !s.is_empty())
                    .map(PathBuf::from)
                    .filter(|p| p.is_dir());

                let exe_path = app_key
                    .get_value::<String, _>("DisplayIcon")
                    .ok()
                    .and_then(|s| parse_icon_exe_path(&s));

                results.push(UninstallRegInfo {
                    display_name,
                    install_location,
                    exe_path,
                });
            }
        }
    }
    results
}

fn parse_icon_exe_path(raw: &str) -> Option<PathBuf> {
    let without_idx = raw.split(',').next()?.trim().trim_matches('"');
    let p = PathBuf::from(without_idx);
    if p.is_file()
        && p.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("exe"))
            .unwrap_or(false)
    {
        Some(p)
    } else {
        None
    }
}

fn find_uninstall_match<'a>(
    entries: &'a [UninstallRegInfo],
    app_name: &str,
    winget_id: &str,
) -> Option<&'a UninstallRegInfo> {
    let target = app_name.to_lowercase();
    let short_id = winget_id
        .split('.')
        .last()
        .unwrap_or(winget_id)
        .to_lowercase();

    entries.iter().find(|e| {
        let dn = e.display_name.to_lowercase();
        dn == target || dn.starts_with(&format!("{target} ")) || dn.contains(&short_id)
    })
}

fn find_in_app_paths(launch_exe: &str) -> Option<PathBuf> {
    let subkey_paths = [
        format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{launch_exe}"),
        format!(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\{launch_exe}"),
    ];

    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let hive = RegKey::predef(root);
        for subkey in &subkey_paths {
            if let Ok(key) = hive.open_subkey(subkey) {
                if let Ok(val) = key.get_value::<String, _>("") {
                    let cleaned = val.trim().trim_matches('"');
                    let candidate = PathBuf::from(cleaned);
                    if candidate.is_file() {
                        return Some(candidate);
                    }
                }
            }
        }
    }
    None
}

fn dir_size_mb(dir: &Path) -> f64 {
    fn walk(path: &Path, depth: usize, files_seen: &mut usize) -> u64 {
        if depth == 0 || *files_seen > 4000 {
            return 0;
        }
        let Ok(entries) = std::fs::read_dir(path) else {
            return 0;
        };
        let mut total = 0u64;
        for entry in entries.flatten() {
            *files_seen += 1;
            if *files_seen > 4000 {
                break;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_file() {
                total = total.saturating_add(meta.len());
            } else if meta.is_dir() {
                total = total.saturating_add(walk(&entry.path(), depth - 1, files_seen));
            }
        }
        total
    }

    let mut seen = 0usize;
    let bytes = walk(dir, 5, &mut seen);
    (bytes as f64) / (1024.0 * 1024.0)
}

async fn run_batched_ps_audit(exe_paths: &[String]) -> Result<PsBatchResult, String> {
    let escaped_list = exe_paths
        .iter()
        .map(|p| format!("'{}'", p.replace('\'', "''")))
        .collect::<Vec<_>>()
        .join(",");

    let script = format!(
        "$ErrorActionPreference = 'SilentlyContinue'; \
         $hasBattery = ((Get-CimInstance Win32_Battery | Measure-Object).Count -gt 0); \
         $sigs = @{{}}; \
         $paths = @({escaped_list}); \
         $now = Get-Date; \
         foreach ($p in $paths) {{ \
           if (Test-Path -LiteralPath $p) {{ \
             $sig = Get-AuthenticodeSignature -LiteralPath $p; \
             $status = if ($sig.Status -eq 'Valid') {{ 'Valid' }} elseif ($sig.Status -eq 'NotSigned') {{ 'NotSigned' }} else {{ 'Unknown' }}; \
             $cn = $null; \
             if ($sig.SignerCertificate -and $sig.SignerCertificate.Subject -match 'CN=([^,]+)') {{ $cn = $Matches[1].Trim('\"') }}; \
             $item = Get-Item -LiteralPath $p; \
             $days = [int][Math]::Floor(($now - $item.LastAccessTime).TotalDays); \
             $sigs[$p] = @{{ status = $status; signer = $cn; daysSinceAccess = $days }}; \
           }} \
         }}; \
         $procs = @(Get-Process | Where-Object {{ $_.WorkingSet64 -gt 10485760 }} | ForEach-Object {{ \
           @{{ name = $_.ProcessName; path = $_.Path; cpu = [Math]::Round($_.CPU, 1); memoryMb = [Math]::Round($_.WorkingSet64 / 1MB, 1) }} \
         }}); \
         @{{ hasBattery = $hasBattery; signatures = $sigs; processes = $procs }} | ConvertTo-Json -Depth 4 -Compress"
    );

    let output = match tokio::time::timeout(
        std::time::Duration::from_secs(60),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output(),
    )
    .await
    {
        Ok(res) => res.map_err(|e| format!("Failed to run safety audit script: {e}"))?,
        Err(_) => {
            return Err(
                "Safety audit timed out after 60s. Please check system load and retry."
                    .to_string(),
            )
        }
    };

    if !output.status.success() {
        return Err("Safety audit script failed. Please retry.".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str::<PsBatchResult>(stdout.trim()).map_err(|e| {
        format!("Could not parse safety audit results: {e}. Please retry.")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A theme/onboarding save must never wipe audit data or reminder
    /// timestamps: load_state_file + save_state_file round-trips the whole
    /// file and save_ui_config only replaces the `ui` section.
    #[test]
    fn ui_config_save_preserves_audit_and_reminders() {
        let raw = r#"{
            "settings": {
                "updateReminder": "daily",
                "safetyReminder": "weekly",
                "minimizeToTray": true,
                "lastUpdateNotifiedAt": 1700000000,
                "lastSafetyNotifiedAt": 1700000001
            },
            "lastAudit": null
        }"#;

        // Existing file has no `ui` section yet: serde default must fill it
        // without touching anything else.
        let mut state: AuditStateFile = serde_json::from_str(raw).expect("parse existing state");
        assert_eq!(state.ui.theme, "system");
        assert!(!state.ui.onboarding_completed);
        assert_eq!(state.settings.last_update_notified_at, Some(1_700_000_000));
        assert_eq!(state.settings.last_safety_notified_at, Some(1_700_000_001));

        // Simulate save_ui_config: replace only `ui`, serialize back.
        state.ui = UiConfig {
            theme: "light".to_string(),
            onboarding_completed: true,
            show_system_components: false,
            remote_catalog_url: String::new(),
            custom_catalog_url: String::new(),
            default_catalog_enabled: true,
        };
        let out: serde_json::Value = serde_json::to_value(&state).expect("serialize");

        assert_eq!(out["ui"]["theme"], "light");
        assert_eq!(out["ui"]["onboardingCompleted"], true);
        assert_eq!(out["settings"]["updateReminder"], "daily");
        assert_eq!(out["settings"]["lastUpdateNotifiedAt"], 1_700_000_000);
        assert_eq!(out["settings"]["lastSafetyNotifiedAt"], 1_700_000_001);
        assert_eq!(out["settings"]["minimizeToTray"], true);
    }

    /// A save_update_prefs write must not wipe theme, onboarding, audit or
    /// reminder data, and a legacy file without an `updates` section must
    /// deserialize with the safe defaults (notify + onLaunch).
    #[test]
    fn update_prefs_save_preserves_other_sections() {
        let raw = r#"{
            "ui": { "theme": "dark", "onboardingCompleted": true },
            "settings": {
                "updateReminder": "daily",
                "safetyReminder": "weekly",
                "minimizeToTray": true,
                "lastUpdateNotifiedAt": 1700000000,
                "lastSafetyNotifiedAt": null
            }
        }"#;

        let state: AuditStateFile = serde_json::from_str(raw).expect("parse existing state");
        assert_eq!(state.updates.schedule, "onLaunch");
        assert_eq!(state.updates.default_mode, "notify");
        assert_eq!(state.ui.theme, "dark");

        let mut state = state;
        state.updates.default_mode = "autoUpdate".to_string();
        state.updates.per_app.insert("x".to_string(), "never".to_string());
        let out: serde_json::Value = serde_json::to_value(&state).expect("serialize");

        assert_eq!(out["updates"]["defaultMode"], "autoUpdate");
        assert_eq!(out["updates"]["perApp"]["x"], "never");
        assert_eq!(out["ui"]["theme"], "dark");
        assert_eq!(out["ui"]["onboardingCompleted"], true);
        assert_eq!(out["settings"]["lastUpdateNotifiedAt"], 1_700_000_000);
    }
}
