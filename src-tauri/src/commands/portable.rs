use crate::catalog::{is_valid_sha256_hex, CatalogApp};
use crate::state::{
    apphub_start_menu_dir, emit_progress, no_window_tokio_cmd, portable_app_dir, temp_download_dir,
};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;

/// Recursively searches up to `max_depth` for `exe_name` (case-insensitive) inside `dir`.
pub fn find_exe_in_dir(dir: &Path, exe_name: &str, max_depth: usize) -> Option<PathBuf> {
    if !dir.is_dir()
        || (!exe_name.is_empty()
            && (exe_name.chars().any(|c| matches!(c, '/' | '\\' | ':'))
                || exe_name.contains("..")
                || Path::new(exe_name).file_name() != Some(OsStr::new(exe_name))))
    {
        return None;
    }
    let direct = dir.join(exe_name);
    if direct.is_file() {
        return Some(direct);
    }
    if max_depth == 0 {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                if name.eq_ignore_ascii_case(exe_name) {
                    return Some(path);
                }
            }
        } else if path.is_dir() {
            if let Some(found) = find_exe_in_dir(&path, exe_name, max_depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

/// Downloads, verifies, extracts, and creates a Start Menu shortcut for a `portable_zip` app.
pub async fn install_portable(
    app: &AppHandle,
    catalog_app: &CatalogApp,
    mut cancel_rx: watch::Receiver<bool>,
) -> Result<(), String> {
    let app_id = &catalog_app.id;
    let url = catalog_app
        .download_url
        .as_deref()
        .filter(|u| !u.is_empty())
        .ok_or_else(|| format!("Missing downloadUrl for portable app {app_id}"))?;

    let exe_name = catalog_app
        .executable_name
        .as_deref()
        .unwrap_or(&catalog_app.launch_exe);

    let temp_dir = temp_download_dir()?;
    tokio::fs::create_dir_all(&temp_dir)
        .await
        .map_err(|e| format!("Failed to create temp directory: {e}"))?;
    let zip_path = temp_dir.join(format!("{app_id}.zip"));

    emit_progress(app, app_id, "downloading", 0, format!("Downloading {}...", catalog_app.name));

    let client = reqwest::Client::builder()
        .user_agent("GetX/0.1.0")
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Download failed with HTTP status {}",
            response.status()
        ));
    }

    let total_size = response.content_length();
    let mut downloaded: u64 = 0;
    let mut last_reported_pct: u8 = 0;

    let mut file = tokio::fs::File::create(&zip_path)
        .await
        .map_err(|e| format!("Failed to create temp zip file: {e}"))?;

    let mut stream = response.bytes_stream();

    loop {
        tokio::select! {
            changed = cancel_rx.changed() => {
                if changed.is_ok() && *cancel_rx.borrow() {
                    drop(file);
                    let _ = tokio::fs::remove_file(&zip_path).await;
                    emit_progress(app, app_id, "cancelled", 0, "Download cancelled");
                    return Err("Installation cancelled".to_string());
                }
            }
            // Inactivity guard: a healthy download delivers chunks continuously;
            // 2 minutes without a single chunk means the connection is stalled.
            _ = tokio::time::sleep(std::time::Duration::from_secs(120)) => {
                drop(file);
                let _ = tokio::fs::remove_file(&zip_path).await;
                emit_progress(app, app_id, "error", 0, "Operation timed out during download");
                return Err(
                    "Operation timed out: download stalled for over 2 minutes. Please retry."
                        .to_string(),
                );
            }
            next_chunk = stream.next() => {
                match next_chunk {
                    Some(Ok(chunk)) => {
                        file.write_all(&chunk)
                            .await
                            .map_err(|e| format!("Failed to write download chunk: {e}"))?;
                        downloaded += chunk.len() as u64;

                        let pct = match total_size {
                            Some(total) if total > 0 => {
                                ((downloaded as f64 / total as f64) * 80.0).min(80.0) as u8
                            }
                            _ => (last_reported_pct + 2).min(78),
                        };
                        if pct > last_reported_pct {
                            last_reported_pct = pct;
                            emit_progress(
                                app,
                                app_id,
                                "downloading",
                                pct,
                                format!("Downloading {}... {}%", catalog_app.name, pct),
                            );
                        }
                    }
                    Some(Err(e)) => {
                        drop(file);
                        let _ = tokio::fs::remove_file(&zip_path).await;
                        return Err(format!("Download stream error: {e}"));
                    }
                    None => break,
                }
            }
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed to flush downloaded zip: {e}"))?;
    drop(file);

    // Stage 2: SHA-256 verification (80-90%)
    emit_progress(app, app_id, "verifying", 82, "Verifying package checksum...");
    let expected_sha = catalog_app.sha256.trim().to_string();
    // Hard requirement: a portable install without a valid published checksum
    // is refused — never silently installed unverified.
    if !is_valid_sha256_hex(&expected_sha) {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(format!(
            "No valid SHA-256 checksum is published for {} — download refused for safety.",
            catalog_app.name
        ));
    }

    let zip_for_hash = zip_path.clone();
    let actual_sha = tokio::task::spawn_blocking(move || compute_sha256(&zip_for_hash))
        .await
        .map_err(|e| format!("SHA-256 task failed: {e}"))??;

    if !actual_sha.eq_ignore_ascii_case(&expected_sha) {
        let _ = tokio::fs::remove_file(&zip_path).await;
        return Err(format!(
            "SHA-256 mismatch for {}: expected {}, got {}",
            catalog_app.name, expected_sha, actual_sha
        ));
    }
    emit_progress(app, app_id, "verifying", 90, "Checksum verified");

    // Stage 3: Extract ZIP (90-98%)
    emit_progress(
        app,
        app_id,
        "installing",
        92,
        format!("Extracting {}...", catalog_app.name),
    );
    let install_dir = portable_app_dir(app_id)?;
    let zip_for_extract = zip_path.clone();
    let dir_for_extract = install_dir.clone();

    tokio::task::spawn_blocking(move || extract_zip(&zip_for_extract, &dir_for_extract))
        .await
        .map_err(|e| format!("Extraction task failed: {e}"))??;

    let _ = tokio::fs::remove_file(&zip_path).await;
    emit_progress(app, app_id, "installing", 98, "Creating Start Menu shortcut...");

    // Stage 4: Create Start Menu .lnk shortcut (98-100%)
    let exe_path = find_exe_in_dir(&install_dir, exe_name, 2).ok_or_else(|| {
        format!(
            "Extracted {} but could not locate {}",
            catalog_app.name, exe_name
        )
    })?;

    if let Err(err) = create_start_menu_shortcut(&catalog_app.name, &exe_path).await {
        eprintln!("[GetX] Warning: failed to create Start Menu shortcut: {err}");
    }

    emit_progress(
        app,
        app_id,
        "done",
        100,
        format!("{} installed", catalog_app.name),
    );
    Ok(())
}

/// Removes a portable app's installation directory and Start Menu shortcut.
pub async fn uninstall_portable(app_id: &str, app_name: &str) -> Result<(), String> {
    let install_dir = portable_app_dir(app_id)?;
    if install_dir.exists() {
        tokio::fs::remove_dir_all(&install_dir)
            .await
            .map_err(|e| format!("Failed to remove {}: {e}", install_dir.display()))?;
    }

    if let Ok(menu_dir) = apphub_start_menu_dir() {
        let lnk_path = menu_dir.join(format!("{app_name}.lnk"));
        if lnk_path.exists() {
            let _ = tokio::fs::remove_file(&lnk_path).await;
        }
    }

    Ok(())
}

fn compute_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Failed to open zip for hashing: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    loop {
        let n = file
            .read(&mut buffer)
            .map_err(|e| format!("Failed to read zip for hashing: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn extract_zip(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    if dest_dir.exists() {
        fs::remove_dir_all(dest_dir)
            .map_err(|e| format!("Failed to clean existing directory: {e}"))?;
    }
    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Failed to create install directory: {e}"))?;

    let file = File::open(zip_path).map_err(|e| format!("Failed to open zip archive: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry {i}: {e}"))?;

        let enclosed = match entry.enclosed_name() {
            Some(path) => path.to_owned(),
            None => continue,
        };
        let out_path = dest_dir.join(enclosed);

        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Failed to create directory {}: {e}", out_path.display()))?;
        } else {
            if let Some(parent) = out_path.parent() {
                if !parent.exists() {
                    fs::create_dir_all(parent)
                        .map_err(|e| format!("Failed to create parent dir: {e}"))?;
                }
            }
            let mut outfile = File::create(&out_path)
                .map_err(|e| format!("Failed to create file {}: {e}", out_path.display()))?;
            io::copy(&mut entry, &mut outfile)
                .map_err(|e| format!("Failed to extract {}: {e}", out_path.display()))?;
        }
    }

    Ok(())
}

async fn create_start_menu_shortcut(app_name: &str, target_exe: &Path) -> Result<(), String> {
    let menu_dir = apphub_start_menu_dir()?;
    tokio::fs::create_dir_all(&menu_dir)
        .await
        .map_err(|e| format!("Failed to create Start Menu folder: {e}"))?;

    let lnk_path = menu_dir.join(format!("{app_name}.lnk"));
    let working_dir = target_exe
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    let escape_ps = |s: &str| s.replace('\'', "''");
    let script = format!(
        "$ws = New-Object -ComObject WScript.Shell; \
         $sc = $ws.CreateShortcut('{}'); \
         $sc.TargetPath = '{}'; \
         $sc.WorkingDirectory = '{}'; \
         $sc.Save()",
        escape_ps(&lnk_path.to_string_lossy()),
        escape_ps(&target_exe.to_string_lossy()),
        escape_ps(&working_dir)
    );

    let output = crate::state::timed_output(
        no_window_tokio_cmd("powershell").args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &script,
        ]),
        30,
        "Start Menu shortcut creation",
    )
    .await?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Shortcut creation failed: {stderr}"));
    }

    Ok(())
}
