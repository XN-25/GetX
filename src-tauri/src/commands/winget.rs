use crate::catalog::{all_apps, find_app, CatalogApp, InstallMethod};
use crate::commands::portable::{find_exe_in_dir, install_portable, uninstall_portable};
use crate::state::{
    emit_progress, no_window_std_cmd, no_window_tokio_cmd, portable_app_dir, timed_output, AppState,
};
use serde::{Deserialize, Serialize};
use futures_util::future::join_all;
use std::collections::HashMap;
use std::process::Stdio;
use tauri::{AppHandle, State};
use tokio::io::AsyncReadExt;
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;
use tokio::sync::watch;

/// Resolves the winget executable path. A bare `"winget"` lookup depends on
/// the user PATH, which is missing when the app is relaunched by the
/// self-updater from the NSIS bootstrapper's stripped environment — winget.exe
/// lives under the user's `%LOCALAPPDATA%\Microsoft\WindowsApps` alias. Fall
/// back to the known install locations so detection keeps working there.
fn resolve_winget_program() -> String {
    // 1. Search PATH ourselves (same result as a bare lookup, but resolved).
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("winget.exe");
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
    }
    // 2. Per-user App Execution alias.
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let candidate = std::path::PathBuf::from(local)
            .join("Microsoft")
            .join("WindowsApps")
            .join("winget.exe");
        if candidate.is_file() {
            return candidate.to_string_lossy().into_owned();
        }
    }
    // 3. Machine-wide WindowsApps package folder.
    for base in ["PROGRAMFILES", "ProgramW6432"] {
        if let Some(pf) = std::env::var_os(base) {
            let windows_apps = std::path::PathBuf::from(pf).join("WindowsApps");
            let Ok(entries) = std::fs::read_dir(&windows_apps) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name();
                if name.to_string_lossy().starts_with("Microsoft.DesktopAppInstaller_") {
                    let candidate = entry.path().join("winget.exe");
                    if candidate.is_file() {
                        return candidate.to_string_lossy().into_owned();
                    }
                }
            }
        }
    }
    // Nothing found: keep the bare name so the regular error path reports it.
    "winget".to_string()
}

/// `no_window_tokio_cmd` for winget, with the PATH-fallback resolution above.
fn winget_tokio_cmd() -> tokio::process::Command {
    no_window_tokio_cmd(&resolve_winget_program())
}

/// Winget table columns are width-limited: long ids end with the U+2026
/// ellipsis and are NOT real package ids — installing `--exact` with one
/// fails with "No package found matching input criteria".
fn is_truncated_field(value: &str) -> bool {
    value.contains('\u{2026}')
}

/// Matches winget failures caused by missing admin rights so the exact
/// command can be retried elevated (native UAC prompt).
fn is_elevation_required_failure(code: Option<i32>, text: &str) -> bool {
    let t = text.to_lowercase();
    code == Some(0x8007_3d28u32 as i32)      // ERROR_INSTALL_OPTION_FAILED-ish "admin required"
        || code == Some(0x8007_02e4u32 as i32) // ERROR_ELEVATION_REQUIRED (740)
        || t.contains("0x80073d28")
        || t.contains("0x800702e4")
        || t.contains("administrator privileges are required")
        || t.contains("requires elevation")
        || t.contains("elevation required")
}

/// Re-runs a winget command elevated via PowerShell `Start-Process -Verb
/// RunAs -Wait -PassThru` so Windows shows the native UAC Yes/No prompt.
/// Deliberately no short timeout (the user may take their time at the
/// prompt); returns the real winget exit code. UAC declined → 1223.
async fn run_winget_elevated(args: &[String]) -> Result<i32, String> {
    let winget_path = resolve_winget_program().replace('\'', "''");
    let quoted: Vec<String> = args
        .iter()
        .map(|a| format!("'{}'", a.replace('\'', "''")))
        .collect();
    let script = format!(
        "try {{ $p = Start-Process -FilePath '{winget}' -ArgumentList @({args}) -Verb RunAs -Wait -PassThru; exit ([int]$p.ExitCode) }} catch {{ exit 1223 }}",
        winget = winget_path,
        args = quoted.join(",")
    );
    let output = no_window_tokio_cmd("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .await
        .map_err(|e| format!("Failed to launch elevated winget: {e}"))?;
    Ok(output.status.code().unwrap_or(1))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetStatus {
    pub available: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub app_id: String,
    pub id: String,
    pub name: String,
    pub installed_version: String,
    pub available_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetSearchResult {
    pub name: String,
    pub id: String,
    pub version: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WingetPackageDetails {
    pub publisher: Option<String>,
    pub description: Option<String>,
    pub homepage: Option<String>,
    pub license: Option<String>,
    pub installer_url: Option<String>,
    pub preview_image: Option<String>,
    pub screenshots: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct WingetRow {
    name: String,
    id: String,
    version: String,
    available: String,
    source: String,
    /// True when the id (or name) was ellipsis-truncated by winget's
    /// width-limited table — such ids are not installable via --exact.
    truncated: bool,
}

/// Searches the WinGet repository for packages matching `query`.
#[tauri::command]
pub async fn search_winget(query: String) -> Result<Vec<WingetSearchResult>, String> {
    let trimmed = query.trim();
    if trimmed.len() < 2 {
        return Ok(Vec::new());
    }

    let output = timed_output(
        winget_tokio_cmd().args([
            "search",
            "--query",
            trimmed,
            "--count",
            "15",
            "--accept-source-agreements",
            "--disable-interactivity",
        ]),
        60,
        "winget search",
    )
    .await?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let rows = parse_winget_table(&stdout).into_iter().take(15).collect::<Vec<_>>();
    let resolved = join_all(rows.into_iter().map(|mut row| async move {
        if is_truncated_field(&row.id) {
            if let Some(id) = resolve_truncated_winget_id(&row.id, &row.source).await {
                row.id = id;
            } else {
                return None;
            }
        }
        Some(WingetSearchResult {
            name: row.name,
            id: row.id,
            version: row.version,
            source: row.source,
        })
    }))
    .await;

    Ok(resolved.into_iter().flatten().collect())
}

/// Resolve table-shortened IDs through WinGet's package details output. Only
/// accept a full bracketed package ID that begins with the visible prefix.
async fn resolve_truncated_winget_id(id_prefix: &str, source: &str) -> Option<String> {
    let prefix = id_prefix.trim_end_matches('…');
    if prefix.is_empty() {
        return None;
    }
    let mut command = winget_tokio_cmd();
    command.args(["show", "--id", prefix, "--accept-source-agreements", "--disable-interactivity"]);
    if source == "winget" || source == "msstore" {
        command.args(["--source", source]);
    }
    let output = timed_output(&mut command, 15, "winget show truncated search result")
        .await
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let candidates = String::from_utf8_lossy(&output.stdout).lines().filter_map(|line| {
        let (_, rest) = line.trim().split_once('[')?;
        let candidate = rest.split_once(']')?.0.trim();
        (candidate.len() > prefix.len()
            && !is_truncated_field(candidate)
            && candidate
                .get(..prefix.len())
                .is_some_and(|value| value.eq_ignore_ascii_case(prefix)))
        .then(|| candidate.to_string())
    }).collect::<Vec<_>>();
    let mut unique = candidates;
    unique.sort_unstable_by_key(|value| value.to_ascii_lowercase());
    unique.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    (unique.len() == 1).then(|| unique.remove(0))
}

/// Fetches package metadata (`Publisher`, `Description`, `Homepage`, `License`, `Installer Url`) via `winget show`.
#[tauri::command]
pub async fn get_winget_details(winget_id: String) -> Result<WingetPackageDetails, String> {
    let trimmed = winget_id.trim();
    if trimmed.is_empty() {
        return Err("Missing wingetId".to_string());
    }

    let output = timed_output(
        winget_tokio_cmd().args([
            "show",
            "--id",
            trimmed,
            "--exact",
            "--accept-source-agreements",
            "--disable-interactivity",
        ]),
        60,
        "winget show",
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("winget show exited with status {}", output.status)
        } else {
            stderr
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut details = parse_winget_show(&stdout);
    if let Some(ref homepage) = details.homepage {
        let shots = resolve_screenshots(homepage).await;
        details.preview_image = shots.first().cloned();
        details.screenshots = shots;
    }
    Ok(details)
}

/// Installs any WinGet package by its `winget_id` and `name` (for live search results
/// and generated/remote catalog entries). Optional `app_id` lets callers key progress
/// events on a catalog ID that differs from `winget_id`.
#[tauri::command]
pub async fn install_winget_package(
    app: AppHandle,
    state: State<'_, AppState>,
    winget_id: String,
    name: String,
    app_id: Option<String>,
    // Real source of the search result ("winget" / "msstore") when known.
    source: Option<String>,
) -> Result<(), String> {
    let phase_key = app_id.unwrap_or_else(|| winget_id.clone());
    let reg = state.register_install(&phase_key).await?;
    let cancel_check = reg.cancel_rx.clone();
    let result = run_winget_install_or_upgrade(
        &app,
        &state,
        &phase_key,
        &name,
        &winget_id,
        false,
        source.as_deref(),
        reg.token,
        reg.cancel_rx,
    )
    .await;

    state.clear_install(&phase_key, reg.token).await;

    if let Err(ref err) = result {
        if !*cancel_check.borrow() {
            emit_progress(&app, &phase_key, "error", 0, err.clone());
        }
    }
    result
}

/// Checks whether `winget` is installed and returns its version string.
#[tauri::command]
pub async fn check_winget_status() -> WingetStatus {
    match timed_output(
        winget_tokio_cmd().arg("--version"),
        30,
        "winget --version",
    )
    .await
    {
        Ok(output) if output.status.success() => {
            let ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
            WingetStatus {
                available: !ver.is_empty(),
                version: if ver.is_empty() { None } else { Some(ver) },
                error: None,
            }
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            WingetStatus {
                available: false,
                version: None,
                error: Some(if stderr.is_empty() {
                    format!("winget exited with status {}", output.status)
                } else {
                    stderr
                }),
            }
        }
        Err(e) => WingetStatus {
            available: false,
            version: None,
            error: Some(e),
        },
    }
}

/// Installs an app by catalog `app_id`, dispatching to `winget` or `portable_zip`.
#[tauri::command]
pub async fn install_app(
    app: AppHandle,
    state: State<'_, AppState>,
    app_id: String,
) -> Result<(), String> {
    let catalog_app = find_app(&app_id)?;
    let reg = state.register_install(&app_id).await?;
    let cancel_check = reg.cancel_rx.clone();

    let result = match catalog_app.install_method {
        InstallMethod::PortableZip => install_portable(&app, catalog_app, reg.cancel_rx).await,
        InstallMethod::Winget => {
            let winget_id = catalog_app
                .winget_id
                .as_deref()
                .ok_or_else(|| format!("Missing wingetId for app {app_id}"))?;
            run_winget_install_or_upgrade(
                &app,
                &state,
                &app_id,
                &catalog_app.name,
                winget_id,
                false,
                None,
                reg.token,
                reg.cancel_rx,
            )
            .await
        }
    };

    state.clear_install(&app_id, reg.token).await;

    if let Err(ref err) = result {
        if !*cancel_check.borrow() {
            emit_progress(&app, &app_id, "error", 0, err.clone());
        }
    }
    result
}

/// Upgrades an installed app by catalog `app_id` or direct `winget_id`.
#[tauri::command]
pub async fn upgrade_app(
    app: AppHandle,
    state: State<'_, AppState>,
    app_id: String,
    winget_id: Option<String>,
    name: Option<String>,
) -> Result<(), String> {
    let reg = state.register_install(&app_id).await?;
    let cancel_check = reg.cancel_rx.clone();

    let result = if let Ok(catalog_app) = find_app(&app_id) {
        match catalog_app.install_method {
            InstallMethod::PortableZip => install_portable(&app, catalog_app, reg.cancel_rx).await,
            InstallMethod::Winget => {
                let wid = catalog_app
                    .winget_id
                    .as_deref()
                    .ok_or_else(|| format!("Missing wingetId for app {app_id}"))?;
                run_winget_install_or_upgrade(
                    &app,
                    &state,
                    &app_id,
                    &catalog_app.name,
                    wid,
                    true,
                    None,
                    reg.token,
                    reg.cancel_rx,
                )
                .await
            }
        }
    } else {
        let wid = winget_id.unwrap_or_else(|| app_id.clone());
        let display_name = name.unwrap_or_else(|| wid.clone());
        run_winget_install_or_upgrade(
            &app,
            &state,
            &app_id,
            &display_name,
            &wid,
            true,
            None,
            reg.token,
            reg.cancel_rx,
        )
        .await
    };

    state.clear_install(&app_id, reg.token).await;

    if let Err(ref err) = result {
        if !*cancel_check.borrow() {
            emit_progress(&app, &app_id, "error", 0, err.clone());
        }
    }
    result
}

/// Cancels an active installation or upgrade for `app_id`.
#[tauri::command]
pub async fn cancel_install(
    app: AppHandle,
    state: State<'_, AppState>,
    app_id: String,
) -> Result<(), String> {
    let mut guard = state.active_installs.lock().await;
    if let Some(active) = guard.remove(&app_id) {
        let _ = active.cancel_tx.send(true);
        if let Some(pid) = active.pid {
            let _ = no_window_std_cmd("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .output();
        }
        emit_progress(&app, &app_id, "cancelled", 0, "Installation cancelled");
        Ok(())
    } else {
        Err(format!("No active installation for {app_id}"))
    }
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    /// Store/phase key: the catalog id for exact-ID matches, otherwise the
    /// item's own id (real WinGet id or `local:<name>`).
    pub app_id: String,
    /// The real WinGet id, or a stable synthetic id (`local:<normalized name>`)
    /// when WinGet has none. Never replaced by a different WinGet id.
    pub id: String,
    pub name: String,
    pub installed_version: String,
    /// Filled from the `Available` column when WinGet knows an upgrade.
    pub available_version: String,
    pub install_method: String,
    /// "winget" | "msstore" | "Local PC" | "GetX Portable"
    pub source: String,
    pub is_curated: bool,
    pub is_portable: bool,
    /// Set when the item matched a catalog app.
    pub catalog_id: Option<String>,
    /// "id" (WinGet id == catalog wingetId, upgrades allowed) or "name"
    /// (display-name match only, upgrades never offered).
    pub matched_by: Option<String>,
    /// Runtimes, redistributables, SDKs, drivers, KB updates — hidden behind
    /// the Installed tab's "Show system components" toggle.
    pub is_system: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledScanResult {
    pub apps: Vec<InstalledAppInfo>,
    /// Set when winget failed but the registry succeeded: the list is
    /// registry-based only and the UI should warn.
    pub warning: Option<String>,
}

/// One entry from the registry Uninstall keys (a primary detection source).
#[derive(Debug, Clone)]
struct RegistryInstallEntry {
    display_name: String,
    display_version: String,
    #[allow(dead_code)]
    publisher: String,
    #[allow(dead_code)]
    install_location: String,
    /// The registry key name, e.g. `Google Chrome` or a ProductCode GUID.
    key_name: String,
}

/// One Store (AppX/MSIX) package. Framework packages are filtered out in the
/// PowerShell query itself.
#[derive(Debug, Clone, Deserialize)]
struct AppxPackageEntry {
    name: String,
    #[serde(rename = "PackageFamilyName", alias = "packageFamilyName")]
    package_family_name: String,
}

/// Lowercase, whitespace-collapsed normalization for name matching.
fn normalize_display_name(s: &str) -> String {
    s.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Lowercase alphanumerics only, for AppX package-name matching.
fn alnum_key(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

/// Heuristic for runtimes, redistributables, SDKs, drivers, KB updates and
/// other machine-level noise that should be hidden behind the "Show system
/// components" toggle by default. `id` additionally classifies MSIX packages
/// (winget lists them as `MSIX\Microsoft.*`).
fn is_system_component(name: &str, id: &str) -> bool {
    let l = name.to_lowercase();
    let id_l = id.to_lowercase();
    // Microsoft MSIX/Store system packages: codecs, language packs, frameworks.
    if id_l.starts_with("msix\\microsoft") || id_l.starts_with("msix/microsoft") {
        return true;
    }
    if l.contains("redistributable") || l.starts_with("microsoft visual c++") {
        return true;
    }
    if l.contains(".net")
        && (l.contains("runtime")
            || l.contains("sdk")
            || l.contains("framework")
            || l.contains("developer pack")
            || l.contains("targeting pack"))
    {
        return true;
    }
    if l.contains("webview2")
        || l.contains("windows sdk")
        || l.contains("windows software development kit")
        || l.contains("feature on demand")
        || l.contains("features on demand")
        || l.contains("driver")
        || l.contains(" (kb")
    {
        return true;
    }
    if l.contains("runtime") && (l.starts_with("microsoft") || l.contains("package") || l.contains("windows")) {
        return true;
    }
    // MSIX noise by display name: local/language experience packs, VCLibs,
    // UI.Xaml, video/image codecs and media extensions, app frameworks.
    if l.contains("local experience pack")
        || l.contains("language experience pack")
        || l.contains("language pack")
        || l.contains("vclibs")
        || l.contains("ui.xaml")
        || l.contains("uixaml")
        || l.contains("codec")
        || l.contains("encoder video extension")
        || l.contains("decoder video extension")
        || l.contains("video extensions")
        || l.contains("video extension")
        || l.contains("media extension")
        || l.contains("raw image extension")
        || l.contains("webp image extension")
        || l.contains("hevc")
        || l.contains("vp9")
        || l.contains("av1 video")
        || l.contains("framework package")
        || (l.starts_with("microsoft") && l.contains("framework"))
    {
        return true;
    }
    l.starts_with("update")
        || l.starts_with("security update")
        || l.starts_with("cumulative update")
}

/// Matches a WinGet row to the catalog: exact wingetId first ("id"), then
/// normalized display name ("name"). Name-only matches must never drive
/// upgrades or uninstalls through the catalog id.
fn match_catalog_for_row(row_id: &str, row_name: &str) -> (Option<&'static CatalogApp>, Option<&'static str>) {
    if let Some(app) = all_apps().iter().find(|a| {
        a.winget_id
            .as_deref()
            .map(|w| w.eq_ignore_ascii_case(row_id))
            .unwrap_or(false)
    }) {
        return (Some(app), Some("id"));
    }
    if let Some(app) = find_catalog_by_name(row_name) {
        return (Some(app), Some("name"));
    }
    (None, None)
}

/// Matches by normalized display name (exact or "<catalog name> ..." prefix).
fn find_catalog_by_name(name: &str) -> Option<&'static CatalogApp> {
    let n = normalize_display_name(name);
    if n.is_empty() {
        return None;
    }
    all_apps().iter().find(|app| {
        let target = normalize_display_name(&app.name);
        n == target || n.starts_with(&format!("{target} "))
    })
}

/// Reads the three standard Uninstall hives. Entries without a DisplayName or
/// with SystemComponent = 1 are skipped.
fn read_uninstall_entries() -> Vec<RegistryInstallEntry> {
    let mut results = Vec::new();
    let hives = [
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
    ];

    for (root, subkey) in &hives {
        let hive = RegKey::predef(*root);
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
            if display_name.trim().is_empty() {
                continue;
            }
            if app_key.get_value::<u32, _>("SystemComponent").ok() == Some(1) {
                continue;
            }

            let display_version = app_key
                .get_value::<String, _>("DisplayVersion")
                .unwrap_or_default();
            let publisher = app_key
                .get_value::<String, _>("Publisher")
                .unwrap_or_default();
            let install_location = app_key
                .get_value::<String, _>("InstallLocation")
                .unwrap_or_default();

            results.push(RegistryInstallEntry {
                display_name,
                display_version,
                publisher,
                install_location,
                key_name,
            });
        }
    }
    results
}

/// One best-effort `Get-AppxPackage` call; framework packages are filtered
/// out in the query. Any failure yields an error the caller degrades on.
async fn read_appx_packages() -> Result<Vec<AppxPackageEntry>, String> {
    let script = "@(Get-AppxPackage | Where-Object { -not $_.IsFramework } | Select-Object Name,PackageFamilyName) | ConvertTo-Json -Compress";
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(20),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "AppX scan timed out".to_string())?
    .map_err(|e| format!("AppX scan failed: {e}"))?;

    if !output.status.success() {
        return Err("AppX scan failed: PowerShell exited nonzero".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let value: serde_json::Value =
        serde_json::from_str(stdout.trim()).map_err(|e| format!("AppX scan parse failed: {e}"))?;
    // ConvertTo-Json emits a single object for one element, an array otherwise.
    let items = match value {
        serde_json::Value::Array(arr) => arr,
        v @ serde_json::Value::Object(_) => vec![v],
        _ => Vec::new(),
    };
    Ok(items
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect())
}

/// Scans every installed app on the PC, UniGetUI-style:
///
///   1. `winget list` with no `--source` filter (real WinGet ids; `ARP\...`
///      pseudo-ids are skipped — the registry covers those apps).
///   2. Registry Uninstall entries (HKLM, HKLM\WOW6432Node, HKCU), skipping
///      rows already represented by a WinGet row (same normalized name, or
///      key name == winget id/name). Rows with no WinGet id get a stable
///      synthetic id `local:<normalized name>` and source "Local PC".
///   3. Optionally one `Get-AppxPackage` call (frameworks excluded), only
///      for packages not already covered.
///
/// The 16-app catalog is metadata only: it sets `catalogId` (and drives
/// Discover's Installed/Open state). Name-only matches keep their real id and
/// never get upgrades or catalog-routed uninstalls, so a Chrome install can
/// never be "upgraded" through a mismatched id like Google.Chrome.Dev.EXE.
/// winget, registry and AppX reads run in parallel; if winget fails but the
/// registry succeeds the list is returned with a warning, and only when both
/// fail does the command error.
#[tauri::command]
pub async fn scan_installed_apps() -> Result<InstalledScanResult, String> {
    let mut found: HashMap<String, InstalledAppInfo> = HashMap::new();

    // 1. Portable GetX installs in %LOCALAPPDATA%\GetX\Apps\<appId>
    for catalog_app in all_apps() {
        if let Ok(dir) = portable_app_dir(&catalog_app.id) {
            let exe_name = catalog_app
                .executable_name
                .as_deref()
                .unwrap_or(&catalog_app.launch_exe);
            if find_exe_in_dir(&dir, exe_name, 2).is_some() {
                found.insert(
                    catalog_app.id.clone(),
                    InstalledAppInfo {
                        app_id: catalog_app.id.clone(),
                        id: catalog_app
                            .winget_id
                            .clone()
                            .unwrap_or_else(|| catalog_app.id.clone()),
                        name: catalog_app.name.clone(),
                        installed_version: catalog_app.version.clone(),
                        available_version: String::new(),
                        install_method: "portable_zip".to_string(),
                        source: "GetX Portable".to_string(),
                        is_curated: true,
                        is_portable: true,
                        catalog_id: Some(catalog_app.id.clone()),
                        matched_by: Some("id".to_string()),
                        is_system: false,
                    },
                );
            }
        }
    }

    // 2. Run the three detection sources in parallel.
    let (winget_out, reg_res, appx_res) = tokio::join!(
        async {
            timed_output(
                winget_tokio_cmd().args([
                    "list",
                    "--accept-source-agreements",
                    "--disable-interactivity",
                ]),
                60,
                "winget list",
            )
            .await
        },
        tokio::task::spawn_blocking(read_uninstall_entries),
        read_appx_packages(),
    );

    let reg_entries = reg_res
        .map_err(|e| format!("Installed-app scan failed: registry read error: {e}"))?;

    let winget_rows: Option<Vec<WingetRow>> = match winget_out {
        Ok(output) if output.status.success() => {
            let stdout = String::from_utf8_lossy(&output.stdout).to_string();
            let rows = parse_winget_table(&stdout);
            // A successful exit with no table at all (and no "no packages"
            // message) means the output could not be parsed — treat like a
            // winget failure rather than an empty PC.
            if rows.is_empty()
                && !stdout.contains("---")
                && !stdout.to_lowercase().contains("no installed package")
            {
                None
            } else {
                Some(rows)
            }
        }
        _ => None,
    };

    let appx_pkgs = appx_res.unwrap_or_else(|_| Vec::new());

    if winget_rows.is_none() && reg_entries.is_empty() && appx_pkgs.is_empty() {
        return Err(
            "Installed-app scan failed: winget list and the registry scan both returned nothing."
                .to_string(),
        );
    }
    let warning = if winget_rows.is_none() && !reg_entries.is_empty() {
        Some(
            "WinGet list failed — showing apps detected from the registry only. Rescan for full results."
                .to_string(),
        )
    } else {
        None
    };

    // 3. WinGet rows with real ids. `ARP\...` pseudo-ids are skipped: they
    //    duplicate registry entries and are not stable package ids.
    if let Some(rows) = &winget_rows {
        for row in rows {
            if row.id.to_uppercase().starts_with("ARP\\") || row.name.trim().is_empty() {
                continue;
            }
            let norm_row_name = normalize_display_name(&row.name);
            let row_is_msix = row.id.to_uppercase().starts_with("MSIX\\");
            // winget can list the same installed app twice: once through its
            // Add/Remove Programs entry (real winget id) and once as the MSIX
            // package the same installer ships ("MSIX\\<family>", e.g. Quick
            // Share appears as Google.QuickShare and MSIX\\NearbyShare_* with
            // identical names and versions). Keep the actionable winget row
            // and drop the MSIX twin.
            if row_is_msix
                && found
                    .values()
                    .any(|i| normalize_display_name(&i.name) == norm_row_name)
            {
                continue;
            }
            if !row_is_msix {
                let msix_twin = found
                    .iter()
                    .find(|(_, i)| {
                        normalize_display_name(&i.name) == norm_row_name
                            && i.id.to_uppercase().starts_with("MSIX\\")
                    })
                    .map(|(k, _)| k.clone());
                if let Some(twin_key) = msix_twin {
                    found.remove(&twin_key);
                }
            }
            let (catalog_app, matched_by) = match_catalog_for_row(&row.id, &row.name);
            let app_id = if matched_by == Some("id") {
                catalog_app
                    .map(|a| a.id.clone())
                    .unwrap_or_else(|| row.id.clone())
            } else {
                row.id.clone()
            };
            found.entry(app_id.clone()).or_insert_with(|| InstalledAppInfo {
                is_system: is_system_component(&row.name, &row.id),
                app_id,
                id: row.id.clone(),
                name: row.name.clone(),
                installed_version: row.version.clone(),
                available_version: row.available.clone(),
                install_method: "winget".to_string(),
                source: if row.source.is_empty() {
                    "winget".to_string()
                } else {
                    row.source.clone()
                },
                is_curated: catalog_app.is_some(),
                is_portable: false,
                catalog_id: catalog_app.map(|a| a.id.clone()),
                matched_by: matched_by.map(|m| m.to_string()),
            });
        }
    }

    // 4. Registry entries not already represented by a WinGet row: real item,
    //    synthetic stable id, source "Local PC". The catalog only annotates.
    for entry in &reg_entries {
        let norm_name = normalize_display_name(&entry.display_name);
        let norm_key = normalize_display_name(&entry.key_name);
        let represented = winget_rows.as_ref().is_some_and(|rows| {
            rows.iter().any(|r| {
                !r.id.to_uppercase().starts_with("ARP\\")
                    && (normalize_display_name(&r.name) == norm_name
                        || (!norm_key.is_empty()
                            && (norm_key == normalize_display_name(&r.id)
                                || norm_key == normalize_display_name(&r.name))))
            })
        });
        if represented {
            continue;
        }

        let id = format!("local:{norm_name}");
        if found.contains_key(&id) {
            continue;
        }
        let catalog_app = find_catalog_by_name(&entry.display_name)
            .or_else(|| find_catalog_by_name(&entry.key_name));
        found.insert(
            id.clone(),
            InstalledAppInfo {
                is_system: is_system_component(&entry.display_name, &entry.key_name),
                app_id: id.clone(),
                id,
                name: entry.display_name.clone(),
                installed_version: entry.display_version.clone(),
                available_version: String::new(),
                install_method: "winget".to_string(),
                source: "Local PC".to_string(),
                is_curated: catalog_app.is_some(),
                is_portable: false,
                catalog_id: catalog_app.map(|a| a.id.clone()),
                matched_by: catalog_app.map(|_| "name".to_string()),
            },
        );
    }

    // 5. Optional AppX/MSIX packages (frameworks already excluded): only the
    //    ones no WinGet or registry row already covers.
    for pkg in &appx_pkgs {
        let norm_name = normalize_display_name(&pkg.name);
        if norm_name.is_empty()
            || found
                .values()
                .any(|i| normalize_display_name(&i.name) == norm_name)
        {
            continue;
        }
        let catalog_app = all_apps()
            .iter()
            .find(|a| alnum_key(&a.name) == alnum_key(&pkg.name));
        let id = if pkg.package_family_name.is_empty() {
            format!("local:{}", norm_name)
        } else {
            pkg.package_family_name.clone()
        };
        if found.contains_key(&id) {
            continue;
        }
        found.insert(
            id.clone(),
            InstalledAppInfo {
                is_system: is_system_component(&pkg.name, &pkg.package_family_name),
                app_id: id.clone(),
                id,
                name: pkg.name.clone(),
                installed_version: String::new(),
                available_version: String::new(),
                install_method: "winget".to_string(),
                source: "msstore".to_string(),
                is_curated: catalog_app.is_some(),
                is_portable: false,
                catalog_id: catalog_app.map(|a| a.id.clone()),
                matched_by: catalog_app.map(|_| "name".to_string()),
            },
        );
    }

    let mut list: Vec<InstalledAppInfo> = found.into_values().collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(InstalledScanResult { apps: list, warning })
}

/// Checks for available updates across all desktop WinGet packages (excluding `msstore`).
#[tauri::command]
pub async fn check_updates() -> Result<Vec<AppUpdateInfo>, String> {
    let output = timed_output(
        winget_tokio_cmd().args([
            "upgrade",
            "--source",
            "winget",
            "--accept-source-agreements",
            "--disable-interactivity",
        ]),
        60,
        "winget upgrade",
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let combined = format!("{} {}", stdout, stderr).to_lowercase();
        // Explicit "nothing to upgrade" exits are a clean empty list, not an
        // error — everything else must surface so the UI never mistakes a
        // failed scan for "All apps are up to date".
        const CLEAN_EMPTY_MARKERS: [&str; 4] = [
            "no installed package found matching input criteria",
            "no applicable update found",
            "no available upgrade found",
            "0x8a150014",
        ];
        if CLEAN_EMPTY_MARKERS.iter().any(|m| combined.contains(m)) {
            return Ok(Vec::new());
        }
        return Err(if stderr.is_empty() {
            format!(
                "winget upgrade failed with status {}: {}",
                output.status,
                if stdout.is_empty() { "no output" } else { &stdout }
            )
        } else {
            format!("winget upgrade failed with status {}: {}", output.status, stderr)
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let rows = parse_winget_table(&stdout);

    let mut updates = Vec::new();
    for row in rows {
        if row.available.is_empty() || row.id.to_uppercase().starts_with("ARP\\") {
            continue;
        }
        // A '…'-truncated id is not a real package id: skip it rather than
        // producing an upgrade entry that can never be actioned.
        if is_truncated_field(&row.id) {
            continue;
        }
        let matched_catalog = all_apps().iter().find(|app| {
            app.winget_id
                .as_deref()
                .map(|wid| wid.eq_ignore_ascii_case(&row.id))
                .unwrap_or(false)
        });

        updates.push(AppUpdateInfo {
            app_id: matched_catalog
                .map(|a| a.id.clone())
                .unwrap_or_else(|| row.id.clone()),
            id: row.id,
            name: matched_catalog
                .map(|a| a.name.clone())
                .unwrap_or(row.name),
            installed_version: row.version,
            available_version: row.available,
        });
    }

    Ok(updates)
}

/// Uninstalls an app cleanly (portable directory + shortcut, or silent winget uninstall).
#[tauri::command]
pub async fn uninstall_app(
    app_id: String,
    winget_id: Option<String>,
    name: Option<String>,
    source: Option<String>,
) -> Result<(), String> {
    let catalog_app = find_app(&app_id)
        .ok()
        .or_else(|| name.as_deref().and_then(find_catalog_by_name));
    if let Some(catalog_app) = catalog_app {
        // Check if installed as portable first
        if let Ok(dir) = portable_app_dir(&catalog_app.id) {
            if dir.exists() {
                return uninstall_portable(&catalog_app.id, &catalog_app.name).await;
            }
        }

        if catalog_app.install_method == InstallMethod::PortableZip {
            return uninstall_portable(&catalog_app.id, &catalog_app.name).await;
        }

        let catalog_wid = catalog_app
            .winget_id
            .as_deref()
            .ok_or_else(|| format!("Missing wingetId for app {app_id}"))?;
        let installed_id = winget_id.as_deref().unwrap_or(catalog_wid);
        let is_synthetic_id = installed_id.to_ascii_lowercase().starts_with("local:")
            || installed_id.to_ascii_uppercase().starts_with("ARP\\");
        let wid = if is_synthetic_id { catalog_wid } else { installed_id };
        if source.as_deref() == Some("msstore")
            && (wid.to_ascii_uppercase().starts_with("MSIX\\")
                || (wid.contains('_') && !wid.starts_with("local:")))
        {
            return remove_appx_package(wid, Some(&catalog_app.name)).await;
        }
        return run_winget_uninstall(wid, Some(&catalog_app.name), source.as_deref()).await;
    }

    let wid = winget_id.unwrap_or_else(|| app_id.clone());
    let is_msix_family = wid.to_ascii_uppercase().starts_with("MSIX\\");
    let is_package_family = wid.contains('_') && !wid.starts_with("local:");
    if is_msix_family || (source.as_deref() == Some("msstore") && is_package_family) {
        return remove_appx_package(&wid, name.as_deref()).await;
    }
    run_winget_uninstall(&wid, name.as_deref(), source.as_deref()).await
}

async fn remove_appx_package(package_id: &str, fallback_name: Option<&str>) -> Result<(), String> {
    let msix_prefix = format!("MSIX{}", char::from(92));
    let identity = package_id
        .strip_prefix(&msix_prefix)
        .or_else(|| {
            let prefix = format!("msix{}", char::from(92));
            package_id.strip_prefix(&prefix)
        })
        .unwrap_or(package_id)
        .replace(char::from(39), "''");
    let escaped_name = fallback_name.unwrap_or_default().replace(char::from(39), "''");
    let script = format!(
        "$id='{identity}'; $name='{escaped_name}'; \
         $normalize = {{ param([string]$value) ($value -replace '[^A-Za-z0-9]', '').ToLowerInvariant() }}; \
         $wantedName = & $normalize $name; \
         $matches = @(Get-AppxPackage | Where-Object {{ \
           $identityMatch = $_.PackageFamilyName -ieq $id -or $_.PackageFullName -ieq $id -or $_.Name -ieq $id; \
           $candidateName = & $normalize ([string]$_.Name); \
           $nameMatch = $wantedName -and ($_.Name -ieq $name -or $candidateName -eq $wantedName -or \
             ($wantedName.Length -ge 4 -and $candidateName.EndsWith($wantedName))); \
           $identityMatch -or $nameMatch \
         }}); \
         if ($matches.Count -ne 1) {{ throw 'No unique installed AppX package matched the exact identity.' }}; \
         $matches[0] | Remove-AppxPackage -ErrorAction Stop"
    );
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(120),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "AppX uninstall timed out".to_string())?
    .map_err(|e| format!("Failed to start AppX uninstall: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        Err(if stderr.is_empty() { stdout } else { stderr })
    }
}
async fn run_winget_uninstall(
    winget_id: &str,
    fallback_name: Option<&str>,
    source: Option<&str>,
) -> Result<(), String> {
    async fn verify_uninstall_removed(winget_id: &str, uninstall_output: &str) -> bool {
        let lower_output = uninstall_output.to_ascii_lowercase();
        let started = lower_output.contains("starting package uninstall")
            || lower_output.contains("found ");
        if !started || lower_output.contains("no installed package found") {
            return false;
        }

        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        let mut list_cmd = winget_tokio_cmd();
        list_cmd.args([
            "list",
            "--id",
            winget_id,
            "--exact",
            "--accept-source-agreements",
        ]);
        let Ok(list_output) = timed_output(&mut list_cmd, 15, "winget uninstall verification").await
        else {
            return false;
        };

        let list_text = format!(
            "{} {}",
            String::from_utf8_lossy(&list_output.stdout),
            String::from_utf8_lossy(&list_output.stderr)
        );
        let lower_list = list_text.to_ascii_lowercase();
        if lower_list.contains("no installed package found matching input criteria") {
            return true;
        }

        // A failed list command is not proof of removal when WinGet itself or
        // its source/network lookup failed.
        let lookup_failed = [
            "network",
            "internet",
            "connection",
            "failed when searching source",
            "source is not available",
            "0x8a15000f",
            "0x8a150006",
            "0x8a150010",
            "unexpected error",
            "exception",
            "crash",
        ]
        .iter()
        .any(|marker| lower_list.contains(marker));
        if lookup_failed {
            return false;
        }

        let still_listed = parse_winget_table(&String::from_utf8_lossy(&list_output.stdout))
            .iter()
            .any(|row| row.id.eq_ignore_ascii_case(winget_id));
        if still_listed {
            return false;
        }

        // A successful list with no exact row, or a non-zero list that did
        // not report a WinGet/source failure and has no exact row, confirms
        // that the package is no longer registered.
        true
    }

    if is_truncated_field(winget_id) {
        return Err(
            "Package id was truncated by the winget table and cannot be uninstalled by id."
                .to_string(),
        );
    }

    let uninstall_args: Vec<String> = vec![
        "uninstall".into(),
        "--id".into(),
        winget_id.into(),
        "--exact".into(),
        "--silent".into(),
        "--accept-source-agreements".into(),
        "--disable-interactivity".into(),
    ];
    let is_success_output = |result: &std::process::Output| {
        let text = format!(
            "{} {}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        result.status.success()
            || result.status.code() == Some(3010)
            || text.to_ascii_lowercase().contains("successfully uninstalled")
    };
    let mut scoped_args = uninstall_args.clone();
    if let Some(source) = source.filter(|source| *source == "winget" || *source == "msstore") {
        scoped_args.extend(["--source".into(), source.into()]);
    }
    let mut elevated_args = scoped_args.clone();
    let mut uninstall_cmd = winget_tokio_cmd();
    uninstall_cmd.args(&scoped_args);
    let mut output = timed_output(&mut uninstall_cmd, 120, "winget uninstall").await?;

    if is_success_output(&output) {
        return Ok(());
    }

    let output_text = format!(
        "{} {}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let is_no_installed_match = |text: &str| {
        text.to_ascii_lowercase()
            .contains("no installed package found matching input criteria")
    };
    if is_no_installed_match(&output_text) && scoped_args != uninstall_args {
        let mut unscoped_cmd = winget_tokio_cmd();
        unscoped_cmd.args(&uninstall_args);
        output = timed_output(&mut unscoped_cmd, 120, "winget uninstall without source").await?;
        elevated_args.clone_from(&uninstall_args);
        if is_success_output(&output) {
            return Ok(());
        }
    }
    let output_text = format!(
        "{} {}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let is_no_installed_match = is_no_installed_match(&output_text);
    let has_appx_family_suffix = winget_id
        .rsplit_once('_')
        .is_some_and(|(_, suffix)| suffix.len() == 13 && suffix.chars().all(|c| c.is_ascii_alphanumeric()));
    if is_no_installed_match
        && (source == Some("msstore")
            || winget_id.to_ascii_uppercase().starts_with("MSIX\\")
            || has_appx_family_suffix)
    {
        if remove_appx_package(winget_id, fallback_name).await.is_ok() {
            return Ok(());
        }
    }
    if is_success_output(&output) {
        return Ok(());
    }

    // Admin-required/installer failures retry elevated so the native UAC
    // prompt appears instead of returning a misleading name-based result.
    {
        let combined = format!(
            "{} {}",
            String::from_utf8_lossy(&output.stderr),
            String::from_utf8_lossy(&output.stdout)
        );
        let lower = combined.to_ascii_lowercase();
        let is_1603 = output.status.code() == Some(1603)
            || lower.contains("exit code: 1603")
            || lower.contains("exit code 1603");
        let should_elevate = is_1603
            || lower.contains("0x80070005")
            || lower.contains("access is denied")
            || lower.contains("access denied")
            || is_elevation_required_failure(output.status.code(), &combined);
        if should_elevate {
            return match run_winget_elevated(&elevated_args).await {
                Ok(0) => Ok(()),
                Ok(3010) => Ok(()),
                Ok(1223) => Err("Administrator permission was declined".to_string()),
                Ok(1603) => {
                    let mut interactive_args = elevated_args.clone();
                    interactive_args.retain(|arg| {
                        arg != "--silent" && arg != "--disable-interactivity"
                    });
                    match run_winget_elevated(&interactive_args).await {
                        Ok(0) => Ok(()),
                        Ok(3010) => Ok(()),
                        Ok(1223) => Err("Administrator permission was declined".to_string()),
                        Ok(1603) => {
                            if verify_uninstall_removed(winget_id, &output_text).await {
                                Ok(())
                            } else {
                                Err("Uninstall failed (code 1603) — make sure the app is closed and retry".to_string())
                            }
                        }
                        Ok(_code) if verify_uninstall_removed(winget_id, &output_text).await => Ok(()),
                        Ok(code) => Err(format!(
                            "winget uninstall failed even when elevated (exit code {code})"
                        )),
                        Err(e) => Err(e),
                    }
                }
                Ok(_code) if verify_uninstall_removed(winget_id, &output_text).await => Ok(()),
                Ok(code) => Err(format!(
                    "winget uninstall failed even when elevated (exit code {code})"
                )),
                Err(e) => Err(e),
            };
        }
    }

    if is_no_installed_match {
        if let Some(name) = fallback_name {
            let mut fallback_cmd = winget_tokio_cmd();
            let fallback_args = vec![
                "uninstall".to_string(),
                "--name".to_string(),
                name.to_string(),
                "--exact".to_string(),
                "--silent".to_string(),
                "--accept-source-agreements".to_string(),
                "--disable-interactivity".to_string(),
            ];
            let fallback = timed_output(
                fallback_cmd.args(&fallback_args),
                120,
                "winget uninstall fallback",
            )
            .await?;

            if is_success_output(&fallback) {
                return Ok(());
            }
            let stderr = String::from_utf8_lossy(&fallback.stderr);
            let stdout = String::from_utf8_lossy(&fallback.stdout);
            let fallback_text = format!("{stdout} {stderr}");
            if verify_uninstall_removed(winget_id, &fallback_text).await {
                return Ok(());
            }
            return Err(format!(
                "{}",
                if stderr.trim().is_empty() {
                    stdout.trim()
                } else {
                    stderr.trim()
                }
            ));
        }
    }

    if verify_uninstall_removed(winget_id, &output_text).await {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    Err(format!(
        "{}",
        if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        }
    ))
}

async fn run_winget_install_or_upgrade(
    app: &AppHandle,
    state: &AppState,
    app_id: &str,
    app_name: &str,
    winget_id: &str,
    is_upgrade: bool,
    source: Option<&str>,
    token: u64,
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<(), String> {
    let subcmd = if is_upgrade { "upgrade" } else { "install" };
    let action_label = if is_upgrade { "Upgrading" } else { "Installing" };

    // An ellipsis means the id was truncated by winget's width-limited table
    // and is not a real package id — `--exact` could never match it.
    if is_truncated_field(winget_id) {
        return Err(format!(
            "Package id '{winget_id}' was truncated by the winget table and cannot be installed. Please search again with a more specific query."
        ));
    }

    emit_progress(
        app,
        app_id,
        "downloading",
        5,
        format!("{action_label} {app_name}..."),
    );

    // Microsoft Store IDs are 12-char alphanumeric codes (e.g. `9NT1R1C2HH7J`);
    // winget package ids always contain a dot. Store installs may need UAC
    // elevation, which `--disable-interactivity` forbids — winget then fails
    // with 0x80073d28 ("administrator privileges are required") without ever
    // showing the prompt. Keep interactivity on for those so the elevation
    // popup can appear; plain winget installs stay fully non-interactive.
    let is_msstore_id = winget_id.len() == 12
        && !winget_id.contains('.')
        && winget_id.chars().all(|c| c.is_ascii_alphanumeric());
    let mut install_args: Vec<&str> = vec![
        subcmd,
        "--id",
        winget_id,
        "--exact",
        "--silent",
        "--accept-package-agreements",
        "--accept-source-agreements",
    ];
    // Pass the item's real source when the caller knows it; otherwise omit
    // --source entirely so winget resolves the id across all sources.
    if let Some(src) = source {
        if src == "winget" || src == "msstore" {
            install_args.push("--source");
            install_args.push(src);
        }
    }
    if !is_msstore_id {
        install_args.push("--disable-interactivity");
    }

    let mut child = winget_tokio_cmd()
        .args(&install_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Failed to spawn winget {subcmd}: {e}"))?;

    if let Some(pid) = child.id() {
        state.set_pid(app_id, token, pid).await;
    }

    let mut stdout = child.stdout.take();
    let stderr_task = child.stderr.take().map(|mut err_stream| {
        tokio::spawn(async move {
            let mut err_buf = Vec::new();
            let result = err_stream.read_to_end(&mut err_buf).await;
            (err_buf, result)
        })
    });
    let mut buf = [0u8; 1024];
    let mut pending = String::new();
    let mut recent_lines: Vec<String> = Vec::new();
    let mut current_pct: u8 = 5;
    let mut current_stage = "downloading";

    loop {
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    if let Some(pid) = child.id() {
                        let _ = no_window_std_cmd("taskkill")
                            .args(["/PID", &pid.to_string(), "/T", "/F"])
                            .output();
                    }
                    let _ = child.kill().await;
                    return Err("Installation cancelled".to_string());
                }
            }
            // Inactivity guard: winget streams progress/spinner output while it
            // works, so 3 minutes of total silence means it is hung. A slow but
            // healthy download keeps resetting this timer on every chunk.
            _ = tokio::time::sleep(std::time::Duration::from_secs(180)) => {
                if let Some(pid) = child.id() {
                    let _ = no_window_std_cmd("taskkill")
                        .args(["/PID", &pid.to_string(), "/T", "/F"])
                        .output();
                }
                let _ = child.kill().await;
                return Err(
                    "Operation timed out: winget showed no progress for 3 minutes. Please retry."
                        .to_string(),
                );
            }
            read_res = async {
                match stdout.as_mut() {
                    Some(out) => out.read(&mut buf).await,
                    None => Ok(0),
                }
            } => {
                match read_res {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = String::from_utf8_lossy(&buf[..n]);
                        pending.push_str(&chunk);
                        while let Some(pos) = pending.find(['\r', '\n']) {
                            let line = pending[..pos].trim().to_string();
                            pending.drain(..=pos);
                            if line.is_empty() {
                                continue;
                            }
                            if line.len() > 2 {
                                recent_lines.push(line.clone());
                                if recent_lines.len() > 12 {
                                    recent_lines.remove(0);
                                }
                            }
                            if let Some((stage, pct, msg)) = parse_winget_progress_line(&line, current_stage, current_pct) {
                                current_stage = stage;
                                current_pct = pct;
                                emit_progress(app, app_id, stage, pct, msg);
                            }
                        }
                    }
                    Err(e) => return Err(format!("Error reading winget output: {e}")),
                }
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for winget {subcmd}: {e}"))?;

    if status.success() {
        emit_progress(app, app_id, "done", 100, format!("{app_name} ready"));
        Ok(())
    } else {
        let mut err_buf = Vec::new();
        if let Some(task) = stderr_task {
            if let Ok((bytes, Ok(_))) = task.await {
                err_buf = bytes;
            }
        }
        let err_text = String::from_utf8_lossy(&err_buf).trim().to_string();
        let stdout_tail = recent_lines.join(" ");
        let combined_lower = format!("{err_text} {stdout_tail}").to_lowercase();

        let is_uac_or_denied = status.code() == Some(-2147023673)
            || combined_lower.contains("0x800704c7")
            || combined_lower.contains("cancelled")
            || combined_lower.contains("canceled")
            || combined_lower.contains("access is denied")
            || combined_lower.contains("elevation");

        // Admin-required failure: retry the exact same winget command
        // elevated so Windows shows the native UAC prompt. Regular installs
        // that succeed silently never reach this path (no UAC spam).
        if is_elevation_required_failure(status.code(), &combined_lower) {
            emit_progress(
                app,
                app_id,
                "downloading",
                5,
                "Administrator permission needed — approve the UAC prompt to continue...",
            );
            let elevated_args: Vec<String> = install_args.iter().map(|s| s.to_string()).collect();
            return match run_winget_elevated(&elevated_args).await {
                Ok(0) => {
                    emit_progress(app, app_id, "done", 100, format!("{app_name} ready"));
                    Ok(())
                }
                Ok(1223) => Err("Administrator permission was declined".to_string()),
                Ok(code) => Err(format!(
                    "winget {subcmd} failed even when elevated (exit code {code})"
                )),
                Err(e) => Err(e),
            };
        }

        if is_uac_or_denied {
            return Err("Installation cancelled — administrator permission (UAC) was declined.".to_string());
        }

        if !err_text.is_empty() {
            Err(err_text)
        } else if let Some(last_line) = recent_lines.last() {
            Err(last_line.clone())
        } else {
            Err(format!("winget {subcmd} failed with exit code {:?}", status.code()))
        }
    }
}

fn parse_winget_progress_line(
    line: &str,
    prev_stage: &'static str,
    prev_pct: u8,
) -> Option<(&'static str, u8, String)> {
    let lower = line.to_lowercase();

    if lower.contains("successfully installed") {
        return Some(("done", 100, line.to_string()));
    }
    if lower.contains("starting package install") || lower.contains("installing") {
        return Some(("installing", prev_pct.max(75).min(95), line.to_string()));
    }
    if lower.contains("verified installer hash") || lower.contains("successfully verified") {
        return Some(("verifying", prev_pct.max(70).min(75), line.to_string()));
    }

    // Parse percentage tokens like "45%"
    if let Some(pct_idx) = line.find('%') {
        let before = &line[..pct_idx];
        let digits: String = before
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        if let Ok(raw_pct) = digits.parse::<u8>() {
            let mapped = ((raw_pct as f32 / 100.0) * 70.0) as u8;
            return Some(("downloading", mapped.max(prev_pct).min(70), format!("Downloading... {raw_pct}%")));
        }
    }

    if lower.contains("downloading") {
        return Some(("downloading", prev_pct.max(10), line.to_string()));
    }

    // Ignore pure spinner frames ("-", "\", "|", "/")
    if line.len() <= 2 {
        return None;
    }

    Some((prev_stage, prev_pct, line.to_string()))
}

fn parse_winget_show(output: &str) -> WingetPackageDetails {
    let mut details = WingetPackageDetails::default();
    let mut in_description = false;
    let mut desc_lines: Vec<String> = Vec::new();

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if in_description && !desc_lines.is_empty() {
                in_description = false;
            }
            continue;
        }

        // Indented continuation line inside Description
        if in_description && (line.starts_with("  ") || line.starts_with('\t')) && !trimmed.contains(": ") {
            desc_lines.push(trimmed.to_string());
            continue;
        }

        if let Some((key, val)) = trimmed.split_once(':') {
            let key_lower = key.trim().to_lowercase();
            let val_trimmed = val.trim().to_string();
            in_description = false;

            match key_lower.as_str() {
                "publisher" => details.publisher = Some(val_trimmed).filter(|s| !s.is_empty()),
                // Only the "Homepage" label is the app's own website. The
                // "Publisher Url" label (e.g. Chatbox prints the author's
                // personal site before its Homepage) must not feed the
                // homepage field: it would override the catalog homepage in
                // the detail view and render the wrong favicon/site link.
                "homepage" => {
                    if details.homepage.is_none() && !val_trimmed.is_empty() {
                        details.homepage = Some(val_trimmed);
                    }
                }
                "license" => details.license = Some(val_trimmed).filter(|s| !s.is_empty()),
                "installer url" | "download url" => {
                    details.installer_url = Some(val_trimmed).filter(|s| !s.is_empty());
                }
                "description" => {
                    in_description = true;
                    if !val_trimmed.is_empty() {
                        desc_lines.push(val_trimmed);
                    }
                }
                _ => {}
            }
        }
    }

    if !desc_lines.is_empty() {
        details.description = Some(desc_lines.join(" "));
    }
    details
}

fn parse_github_owner_repo(homepage: &str) -> Option<(String, String)> {
    let parsed = reqwest::Url::parse(homepage.trim()).ok()?;
    if parsed.host_str()?.eq_ignore_ascii_case("github.com") {
        let mut segs = parsed.path_segments()?;
        let owner = segs.next()?.trim();
        let repo = segs.next()?.trim().trim_end_matches(".git");
        if !owner.is_empty() && !repo.is_empty() {
            return Some((owner.to_string(), repo.to_string()));
        }
    }
    None
}

fn is_ignored_image_url(url: &str, is_html_website: bool) -> bool {
    let lower = url.to_lowercase();
    if lower.is_empty() || lower.starts_with("data:") || lower.contains(".svg") {
        return true;
    }
    let common_skip = ["shields.io", "badge", "workflows", "avatar", "codecov", "travis-ci"];
    if common_skip.iter().any(|k| lower.contains(k)) {
        return true;
    }
    if is_html_website {
        let site_skip = ["logo", "favicon", "icon", "pixel", "tracking", "1x1"];
        if site_skip.iter().any(|k| lower.contains(k)) {
            return true;
        }
    }
    false
}

fn resolve_github_raw_url(raw: &str, owner: &str, repo: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some(trimmed.to_string());
    }
    let clean = trimmed
        .trim_start_matches("./")
        .trim_start_matches('/');
    Some(format!("https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{clean}"))
}

fn extract_markdown_and_html_images(readme: &str, owner: &str, repo: &str) -> Vec<String> {
    let mut results = Vec::new();
    let mut push_unique = |candidate: String| -> bool {
        if !is_ignored_image_url(&candidate, false) && !results.contains(&candidate) {
            results.push(candidate);
        }
        results.len() >= 4
    };

    // 1. Markdown images: ![alt](url)
    let mut idx = 0;
    while let Some(rel) = readme[idx..].find("![") {
        let start = idx + rel;
        if let Some(bracket_end_rel) = readme[start + 2..].find("](") {
            let url_start = start + 2 + bracket_end_rel + 2;
            if let Some(paren_end_rel) = readme[url_start..].find(')') {
                let raw_inner = readme[url_start..url_start + paren_end_rel].trim();
                let raw_url = raw_inner.split_whitespace().next().unwrap_or("");
                if let Some(resolved) = resolve_github_raw_url(raw_url, owner, repo) {
                    if push_unique(resolved) {
                        return results;
                    }
                }
                idx = url_start + paren_end_rel + 1;
                continue;
            }
        }
        idx = start + 2;
    }

    // 2. HTML <img src="...">
    // ASCII-only lowercasing preserves byte offsets into the original UTF-8 text.
    let lower = readme.to_ascii_lowercase();
    let mut img_idx = 0;
    while let Some(rel) = lower.get(img_idx..).and_then(|rest| rest.find("<img")) {
        let tag_start = img_idx + rel;
        let Some(tag_end_rel) = lower.get(tag_start..).and_then(|rest| rest.find('>')) else {
            break;
        };
        let tag_end = tag_start + tag_end_rel;
        let (Some(tag), Some(tag_lower)) = (
            readme.get(tag_start..=tag_end),
            lower.get(tag_start..=tag_end),
        ) else {
            break;
        };

        if let Some(src) = extract_attr_value(tag, tag_lower, "src") {
            if let Some(resolved) = resolve_github_raw_url(src, owner, repo) {
                if push_unique(resolved) {
                    return results;
                }
            }
        }
        img_idx = tag_end + 1;
    }

    results
}

fn extract_website_images(html: &str, base_url: &str) -> Vec<String> {
    let mut results = Vec::new();
    let Ok(base) = reqwest::Url::parse(base_url) else {
        return results;
    };
    // ASCII-only lowercasing preserves byte offsets into the original UTF-8 text.
    let lower = html.to_ascii_lowercase();
    let mut img_idx = 0;

    while let Some(rel) = lower.get(img_idx..).and_then(|rest| rest.find("<img")) {
        let tag_start = img_idx + rel;
        let Some(tag_end_rel) = lower.get(tag_start..).and_then(|rest| rest.find('>')) else {
            break;
        };
        let tag_end = tag_start + tag_end_rel;
        let (Some(tag), Some(tag_lower)) = (
            html.get(tag_start..=tag_end),
            lower.get(tag_start..=tag_end),
        ) else {
            break;
        };

        if let Some(src) = extract_attr_value(tag, tag_lower, "src") {
            let trimmed = src.trim();
            if !is_ignored_image_url(trimmed, true) {
                if let Ok(resolved) = base.join(trimmed) {
                    let s = resolved.to_string();
                    if !is_ignored_image_url(&s, true) && !results.contains(&s) {
                        results.push(s);
                        if results.len() >= 4 {
                            return results;
                        }
                    }
                }
            }
        }
        img_idx = tag_end + 1;
    }
    results
}

fn extract_attr_value<'a>(tag: &'a str, tag_lower: &str, attr: &str) -> Option<&'a str> {
    let idx = tag_lower.find(attr)?;
    let after_attr = &tag[idx + attr.len()..];
    let eq_idx = after_attr.find('=')?;
    let after_eq = after_attr[eq_idx + 1..].trim_start();
    let quote = after_eq.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &after_eq[1..];
    let end = rest.find(quote)?;
    Some(&rest[..end])
}

async fn resolve_screenshots(homepage: &str) -> Vec<String> {
    let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .user_agent("GetX")
        .build()
    else {
        return Vec::new();
    };

    if let Some((owner, repo)) = parse_github_owner_repo(homepage) {
        let api_url = format!("https://api.github.com/repos/{owner}/{repo}/readme");
        if let Ok(resp) = client
            .get(&api_url)
            .header("Accept", "application/vnd.github.raw+json")
            .header("User-Agent", "GetX")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(readme) = resp.text().await {
                    return extract_markdown_and_html_images(&readme, &owner, &repo);
                }
            }
        }
        return Vec::new();
    }

    let Ok(resp) = client.get(homepage.trim()).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(html) = resp.text().await else {
        return Vec::new();
    };
    extract_website_images(&html, homepage.trim())
}

// Test-only helper: production code uses match_catalog_for_row instead.
#[cfg(test)]
fn match_catalog_row<'a>(app: &CatalogApp, rows: &'a [WingetRow]) -> Option<&'a WingetRow> {
    if let Some(ref winget_id) = app.winget_id {
        if let Some(exact) = rows.iter().find(|r| r.id.eq_ignore_ascii_case(winget_id)) {
            return Some(exact);
        }
    }

    let target = app.name.to_lowercase();
    rows.iter().find(|r| {
        let row_name = r.name.to_lowercase();
        row_name == target || row_name.starts_with(&format!("{target} "))
    })
}

fn parse_winget_table(output: &str) -> Vec<WingetRow> {
    let lines: Vec<&str> = output.lines().collect();
    let Some(sep_idx) = lines
        .iter()
        .position(|l| l.trim().len() >= 10 && l.trim().chars().all(|c| c == '-'))
    else {
        return Vec::new();
    };

    if sep_idx == 0 {
        return Vec::new();
    }

    let header = lines[sep_idx - 1];
    let Some(id_col) = header.find("Id") else {
        return Vec::new();
    };
    let Some(ver_col) = header.find("Version") else {
        return Vec::new();
    };
    let avail_col = header.find("Available");
    let source_col = header.find("Source");

    // Convert byte offsets in ASCII header to char offsets
    let id_start = header[..id_col].chars().count();
    let ver_start = header[..ver_col].chars().count();
    let avail_start = avail_col.map(|c| header[..c].chars().count());
    let source_start = source_col.map(|c| header[..c].chars().count());

    let slice_chars = |line: &str, start: usize, end: Option<usize>| -> String {
        let chars: Vec<char> = line.chars().collect();
        if start >= chars.len() {
            return String::new();
        }
        let stop = end.unwrap_or(chars.len()).min(chars.len());
        if stop <= start {
            return String::new();
        }
        chars[start..stop].iter().collect::<String>().trim().to_string()
    };

    let mut rows = Vec::new();
    for line in &lines[sep_idx + 1..] {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("The following") {
            break;
        }
        let name = slice_chars(line, 0, Some(id_start));
        let id = slice_chars(line, id_start, Some(ver_start));
        let ver_end = avail_start.or(source_start);
        let version = slice_chars(line, ver_start, ver_end);
        let available = avail_start
            .map(|s| slice_chars(line, s, source_start))
            .unwrap_or_default();
        let source = source_start
            .map(|s| slice_chars(line, s, None))
            .unwrap_or_default();

        if !name.is_empty() && !id.is_empty() {
            // Mark width-truncated rows: the ellipsis means the real value is
            // longer than the column, so the sliced id is not installable.
            let truncated = is_truncated_field(&id) || is_truncated_field(&name);
            rows.push(WingetRow {
                name,
                id,
                version,
                available,
                source,
                truncated,
            });
        }
    }

    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_winget_list_with_arp_fallback() {
        let sample = "\
- 
Name                 Id                                 Version       Source
-----------------------------------------------------------------------------
Google Chrome        ARP\\Machine\\X64\\Google Chrome      131.0.6778.69
7-Zip 24.09 (x64)    7zip.7zip                          24.09         winget
";
        let rows = parse_winget_table(sample);
        assert_eq!(rows.len(), 2);

        let chrome = find_app("googlechrome").unwrap();
        let matched_chrome = match_catalog_row(chrome, &rows).unwrap();
        assert_eq!(matched_chrome.version, "131.0.6778.69");

        let sevenzip = find_app("7zip").unwrap();
        let matched_7zip = match_catalog_row(sevenzip, &rows).unwrap();
        assert_eq!(matched_7zip.id, "7zip.7zip");
    }

    #[test]
    fn parses_winget_upgrade_table() {
        let sample = "\
Name               Id                  Version   Available Source
-----------------------------------------------------------------
Microsoft PowerToys Microsoft.PowerToys 0.86.0   0.87.0    winget
";
        let rows = parse_winget_table(sample);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].available, "0.87.0");
    }

    #[test]
    fn resolves_readme_and_website_screenshots() {
        let md = r#"
![Badge](https://img.shields.io/badge/build-passing-green)
![Main UI](./docs/screen.png)
<img src="/assets/ui.png" />
"#;
        let shots = extract_markdown_and_html_images(md, "voidtools", "Everything");
        assert_eq!(
            shots,
            vec![
                "https://raw.githubusercontent.com/voidtools/Everything/HEAD/docs/screen.png",
                "https://raw.githubusercontent.com/voidtools/Everything/HEAD/assets/ui.png",
            ]
        );

        let html = r#"<html><body><img src="/img/logo.svg" /><img src="/img/hero.png" /></body></html>"#;
        let web_shots = extract_website_images(html, "https://example.com/app");
        assert_eq!(web_shots, vec!["https://example.com/img/hero.png"]);
    }
}
