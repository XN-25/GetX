use crate::catalog::{all_apps, find_app, CatalogApp, InstallMethod};
use crate::commands::portable::{find_exe_in_dir, install_portable, uninstall_portable};
use crate::state::{
    emit_progress, no_window_std_cmd, no_window_tokio_cmd, portable_app_dir, timed_output, AppState,
};
use serde::Serialize;
use std::collections::HashMap;
use std::process::Stdio;
use tauri::{AppHandle, State};
use tokio::io::AsyncReadExt;
use tokio::sync::watch;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WingetStatus {
    pub available: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub app_id: String,
    pub id: String,
    pub name: String,
    pub installed_version: String,
    pub install_method: String,
    pub source: String,
    pub is_curated: bool,
    pub is_portable: bool,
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
}

/// Searches the WinGet repository for packages matching `query`.
#[tauri::command]
pub async fn search_winget(query: String) -> Result<Vec<WingetSearchResult>, String> {
    let trimmed = query.trim();
    if trimmed.len() < 2 {
        return Ok(Vec::new());
    }

    let output = timed_output(
        no_window_tokio_cmd("winget").args([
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
    let rows = parse_winget_table(&stdout);

    Ok(rows
        .into_iter()
        .take(15)
        .map(|r| WingetSearchResult {
            name: r.name,
            id: r.id,
            version: r.version,
            source: r.source,
        })
        .collect())
}

/// Fetches package metadata (`Publisher`, `Description`, `Homepage`, `License`, `Installer Url`) via `winget show`.
#[tauri::command]
pub async fn get_winget_details(winget_id: String) -> Result<WingetPackageDetails, String> {
    let trimmed = winget_id.trim();
    if trimmed.is_empty() {
        return Err("Missing wingetId".to_string());
    }

    let output = timed_output(
        no_window_tokio_cmd("winget").args([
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

/// Installs any WinGet package by its `winget_id` and `name` (for live search results).
#[tauri::command]
pub async fn install_winget_package(
    app: AppHandle,
    state: State<'_, AppState>,
    winget_id: String,
    name: String,
) -> Result<(), String> {
    let cancel_rx = state.register_install(&winget_id).await;
    let cancel_check = cancel_rx.clone();
    let result =
        run_winget_install_or_upgrade(&app, &state, &winget_id, &name, &winget_id, false, cancel_rx)
            .await;

    state.clear_install(&winget_id).await;

    if let Err(ref err) = result {
        if !*cancel_check.borrow() {
            emit_progress(&app, &winget_id, "error", 0, err.clone());
        }
    }
    result
}

/// Checks whether `winget` is installed and returns its version string.
#[tauri::command]
pub async fn check_winget_status() -> WingetStatus {
    match timed_output(
        no_window_tokio_cmd("winget").arg("--version"),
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
    let cancel_rx = state.register_install(&app_id).await;
    let cancel_check = cancel_rx.clone();

    let result = match catalog_app.install_method {
        InstallMethod::PortableZip => install_portable(&app, catalog_app, cancel_rx).await,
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
                cancel_rx,
            )
            .await
        }
    };

    state.clear_install(&app_id).await;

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
    let cancel_rx = state.register_install(&app_id).await;
    let cancel_check = cancel_rx.clone();

    let result = if let Ok(catalog_app) = find_app(&app_id) {
        match catalog_app.install_method {
            InstallMethod::PortableZip => install_portable(&app, catalog_app, cancel_rx).await,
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
                    cancel_rx,
                )
                .await
            }
        }
    } else {
        let wid = winget_id.unwrap_or_else(|| app_id.clone());
        let display_name = name.unwrap_or_else(|| wid.clone());
        run_winget_install_or_upgrade(&app, &state, &app_id, &display_name, &wid, true, cancel_rx)
            .await
    };

    state.clear_install(&app_id).await;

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

/// Scans all installed desktop apps via `winget list --source winget` and `%LOCALAPPDATA%\GetX\Apps\`.
#[tauri::command]
pub async fn scan_installed_apps() -> Result<Vec<InstalledAppInfo>, String> {
    let mut found: HashMap<String, InstalledAppInfo> = HashMap::new();

    // 1. Scan portable installs in %LOCALAPPDATA%\GetX\Apps\<appId>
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
                        install_method: "portable_zip".to_string(),
                        source: "GetX Portable".to_string(),
                        is_curated: true,
                        is_portable: true,
                    },
                );
            }
        }
    }

    // 2. Scan all desktop WinGet packages (excluding msstore system bloat)
    let output = timed_output(
        no_window_tokio_cmd("winget").args([
            "list",
            "--source",
            "winget",
            "--accept-source-agreements",
            "--disable-interactivity",
        ]),
        60,
        "winget list",
    )
    .await?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        let rows = parse_winget_table(&stdout);

        for row in rows {
            if row.id.to_uppercase().starts_with("ARP\\") {
                continue;
            }

            let matched_catalog = all_apps().iter().find(|app| {
                app.winget_id
                    .as_deref()
                    .map(|wid| wid.eq_ignore_ascii_case(&row.id))
                    .unwrap_or(false)
                    || row.name.eq_ignore_ascii_case(&app.name)
                    || row
                        .name
                        .to_lowercase()
                        .starts_with(&format!("{} ", app.name.to_lowercase()))
            });

            if let Some(catalog_app) = matched_catalog {
                if found.contains_key(&catalog_app.id) {
                    continue;
                }
                found.insert(
                    catalog_app.id.clone(),
                    InstalledAppInfo {
                        app_id: catalog_app.id.clone(),
                        id: row.id.clone(),
                        name: catalog_app.name.clone(),
                        installed_version: row.version.clone(),
                        install_method: match catalog_app.install_method {
                            InstallMethod::Winget => "winget".to_string(),
                            InstallMethod::PortableZip => "portable_zip".to_string(),
                        },
                        source: if row.source.is_empty() {
                            "winget".to_string()
                        } else {
                            row.source.clone()
                        },
                        is_curated: true,
                        is_portable: false,
                    },
                );
            } else {
                found
                    .entry(row.id.clone())
                    .or_insert_with(|| InstalledAppInfo {
                        app_id: row.id.clone(),
                        id: row.id.clone(),
                        name: row.name.clone(),
                        installed_version: row.version.clone(),
                        install_method: "winget".to_string(),
                        source: if row.source.is_empty() {
                            "winget".to_string()
                        } else {
                            row.source.clone()
                        },
                        is_curated: false,
                        is_portable: false,
                    });
            }
        }
    }

    let mut list: Vec<InstalledAppInfo> = found.into_values().collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(list)
}

/// Checks for available updates across all desktop WinGet packages (excluding `msstore`).
#[tauri::command]
pub async fn check_updates() -> Result<Vec<AppUpdateInfo>, String> {
    let output = timed_output(
        no_window_tokio_cmd("winget").args([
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

    let stdout = String::from_utf8_lossy(&output.stdout);
    let rows = parse_winget_table(&stdout);

    let mut updates = Vec::new();
    for row in rows {
        if row.available.is_empty() || row.id.to_uppercase().starts_with("ARP\\") {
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
) -> Result<(), String> {
    if let Ok(catalog_app) = find_app(&app_id) {
        // Check if installed as portable first
        if let Ok(dir) = portable_app_dir(&catalog_app.id) {
            if dir.exists() {
                return uninstall_portable(&catalog_app.id, &catalog_app.name).await;
            }
        }

        if catalog_app.install_method == InstallMethod::PortableZip {
            return uninstall_portable(&catalog_app.id, &catalog_app.name).await;
        }

        let wid = catalog_app
            .winget_id
            .as_deref()
            .ok_or_else(|| format!("Missing wingetId for app {app_id}"))?;

        return run_winget_uninstall(wid, Some(&catalog_app.name)).await;
    }

    let wid = winget_id.unwrap_or_else(|| app_id.clone());
    run_winget_uninstall(&wid, name.as_deref()).await
}

async fn run_winget_uninstall(winget_id: &str, fallback_name: Option<&str>) -> Result<(), String> {
    let output = timed_output(
        no_window_tokio_cmd("winget").args([
            "uninstall",
            "--id",
            winget_id,
            "--exact",
            "--silent",
            "--accept-source-agreements",
            "--disable-interactivity",
        ]),
        120,
        "winget uninstall",
    )
    .await?;

    if output.status.success() {
        return Ok(());
    }

    if let Some(name) = fallback_name {
        let fallback = timed_output(
            no_window_tokio_cmd("winget").args([
                "uninstall",
                "--name",
                name,
                "--exact",
                "--silent",
                "--accept-source-agreements",
                "--disable-interactivity",
            ]),
            120,
            "winget uninstall fallback",
        )
        .await?;

        if fallback.status.success() {
            return Ok(());
        }
        let stderr = String::from_utf8_lossy(&fallback.stderr);
        let stdout = String::from_utf8_lossy(&fallback.stdout);
        return Err(format!(
            "Uninstall failed for {}: {}",
            name,
            if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            }
        ));
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    Err(format!(
        "Uninstall failed for {}: {}",
        winget_id,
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
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<(), String> {
    let subcmd = if is_upgrade { "upgrade" } else { "install" };
    let action_label = if is_upgrade { "Upgrading" } else { "Installing" };

    emit_progress(
        app,
        app_id,
        "downloading",
        5,
        format!("{action_label} {app_name}..."),
    );

    let mut child = no_window_tokio_cmd("winget")
        .args([
            subcmd,
            "--id",
            winget_id,
            "--exact",
            "--silent",
            "--accept-package-agreements",
            "--accept-source-agreements",
            "--disable-interactivity",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn winget {subcmd}: {e}"))?;

    if let Some(pid) = child.id() {
        state.set_pid(app_id, pid).await;
    }

    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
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
        if let Some(mut err_stream) = stderr.take() {
            let _ = err_stream.read_to_end(&mut err_buf).await;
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
                "homepage" | "publisher url" => {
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
    let lower = readme.to_lowercase();
    let mut img_idx = 0;
    while let Some(rel) = lower[img_idx..].find("<img") {
        let tag_start = img_idx + rel;
        let Some(tag_end_rel) = lower[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + tag_end_rel;
        let tag = &readme[tag_start..=tag_end];
        let tag_lower = &lower[tag_start..=tag_end];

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
    let lower = html.to_lowercase();
    let mut img_idx = 0;

    while let Some(rel) = lower[img_idx..].find("<img") {
        let tag_start = img_idx + rel;
        let Some(tag_end_rel) = lower[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + tag_end_rel;
        let tag = &html[tag_start..=tag_end];
        let tag_lower = &lower[tag_start..=tag_end];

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
            continue;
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
            rows.push(WingetRow {
                name,
                id,
                version,
                available,
                source,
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
