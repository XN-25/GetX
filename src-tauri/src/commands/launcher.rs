use crate::catalog::find_app;
use crate::commands::portable::find_exe_in_dir;
use crate::state::{no_window_std_cmd, no_window_tokio_cmd, portable_app_dir};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use winreg::enums::*;
use winreg::RegKey;

/// Launches an installed application by catalog `app_id` or optional WinGet metadata.
/// Searches: 1) Portable AppHub folder, 2) Windows Registry App Paths, 3) Start Menu shortcuts.
#[tauri::command]
pub async fn open_app(
    app_id: String,
    winget_id: Option<String>,
    launch_exe: Option<String>,
    name: Option<String>,
) -> Result<(), String> {
    if let Some(exe) = launch_exe.as_deref().filter(|s| !s.is_empty()) {
        if !is_bare_filename(exe) {
            return Err("Launch executable must be a bare filename.".to_string());
        }
    }
    let catalog_app = find_app(&app_id).ok();

    let resolved_name = catalog_app
        .map(|a| a.name.clone())
        .or(name)
        .or_else(|| {
            winget_id
                .as_deref()
                .and_then(|id| id.split('.').last().map(|s| s.to_string()))
        })
        .unwrap_or_else(|| app_id.clone());

    let resolved_launch_exe = catalog_app
        .map(|a| a.launch_exe.clone())
        .or(launch_exe)
        .unwrap_or_else(|| format!("{resolved_name}.exe"));
    if !is_bare_filename(&resolved_launch_exe) {
        return Err("Launch executable must be a bare filename.".to_string());
    }

    let portable_exe = catalog_app
        .and_then(|a| a.executable_name.as_deref())
        .unwrap_or(&resolved_launch_exe);

    // 1. Check portable installation directory
    if let Ok(portable_dir) = portable_app_dir(&app_id) {
        if let Some(exe_path) = find_exe_in_dir(&portable_dir, portable_exe, 2) {
            return spawn_detached(&exe_path);
        }
    }

    // 2. Check Windows Registry App Paths
    if let Some(reg_path) = find_in_app_paths(&resolved_name, &resolved_launch_exe) {
        return spawn_detached(&reg_path);
    }

    // 3. Check Start Menu shortcuts (.lnk) or executables
    if let Some(menu_item) = find_in_start_menu(&resolved_name, &resolved_launch_exe) {
        return spawn_detached(&menu_item);
    }

    // 3.5. Store "app execution aliases": plain stub .exe files in
    //      %LOCALAPPDATA%\Microsoft\WindowsApps that launch packaged apps.
    if let Some(alias) = find_windowsapps_alias(&resolved_launch_exe) {
        return spawn_detached(&alias);
    }

    // 4. Packaged apps (MS Store / MSIX): they have no plain .exe on disk —
    //    launch through the shell Apps Folder using the app's AUMID.
    if let Some(aumid) = find_packaged_app_aumid(
        &resolved_name,
        winget_id.as_deref(),
        Some(app_id.as_str()),
    )
    .await
    {
        no_window_std_cmd("explorer")
            .arg(format!("shell:appsFolder\\{aumid}"))
            .spawn()
            .map_err(|e| format!("Failed to launch packaged app '{aumid}': {e}"))?;
        return Ok(());
    }

    Err(format!(
        "Could not locate executable '{}' for {}",
        resolved_launch_exe, resolved_name
    ))
}

fn is_bare_filename(value: &str) -> bool {
    !value.is_empty()
        && !value.chars().any(|c| matches!(c, '/' | '\\' | ':'))
        && !value.contains("..")
        && Path::new(value).file_name() == Some(OsStr::new(value))
}

fn strip_trailing_version_arch_suffix(name: &str) -> String {
    fn is_version_suffix(value: &str) -> bool {
        let version = value
            .strip_prefix('v')
            .or_else(|| value.strip_prefix('V'))
            .unwrap_or(value);
        version.chars().any(|c| c.is_ascii_digit())
            && version
                .chars()
                .all(|c| c.is_ascii_digit() || c == '.' || c == '-')
    }

    fn is_arch_suffix(value: &str) -> bool {
        let normalized: String = value
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect();
        matches!(
            normalized.as_str(),
            "x64" | "x86" | "amd64" | "arm64" | "arm32" | "aarch64" | "32bit" | "64bit"
        )
    }

    let mut base = name.trim().to_string();
    loop {
        let trimmed = base.trim_end();
        if trimmed.ends_with(')') {
            if let Some(open) = trimmed.rfind('(') {
                let suffix = trimmed[open + 1..trimmed.len() - 1].trim();
                if is_arch_suffix(suffix) || is_version_suffix(suffix) {
                    base = trimmed[..open].trim_end().to_string();
                    continue;
                }
            }
        }

        let Some((prefix, suffix)) = trimmed.rsplit_once(char::is_whitespace) else {
            break;
        };
        if is_version_suffix(suffix) {
            base = prefix.trim_end().to_string();
            continue;
        }
        break;
    }
    base
}

/// Store app execution aliases live as stub executables in
/// `%LOCALAPPDATA%\Microsoft\WindowsApps` and launch the packaged app when run.
fn find_windowsapps_alias(exe_name: &str) -> Option<PathBuf> {
    if !exe_name.to_ascii_lowercase().ends_with(".exe") {
        return None;
    }
    let local = std::env::var_os("LOCALAPPDATA")?;
    let alias = PathBuf::from(local)
        .join("Microsoft")
        .join("WindowsApps")
        .join(exe_name);
    if alias.is_file() {
        Some(alias)
    } else {
        None
    }
}

/// Looks up the Apps-Folder AUMID of a packaged (MS Store / UWP) app by name
/// via `Get-StartApps`, so it can be launched with `shell:appsFolder\<AUMID>`
/// even though it has no on-disk executable.
async fn find_packaged_app_aumid(
    name: &str,
    winget_id: Option<&str>,
    app_id: Option<&str>,
) -> Option<String> {
    let escaped_name = name.replace(char::from(39), "''");
    let mut package_prefixes = Vec::new();
    if let Some(identifier) = winget_id.filter(|identifier| identifier.contains('.')) {
        let prefix = identifier.split('_').next().unwrap_or(identifier);
        if !prefix.is_empty() {
            package_prefixes.push(prefix.to_string());
        }
    }
    let mut tokens = name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .map(str::to_string)
        .collect::<Vec<_>>();
    tokens.retain(|token| {
        token.len() >= 2 && !token.chars().all(|c| c.is_ascii_digit())
    });
    let _ = app_id;
    let mut seen_prefixes = std::collections::HashSet::new();
    package_prefixes.retain(|prefix| seen_prefixes.insert(prefix.to_lowercase()));
    let escaped_prefixes = package_prefixes
        .iter()
        .map(|prefix| format!("'{}'", prefix.replace(char::from(39), "''")))
        .collect::<Vec<_>>()
        .join(",");
    let mut seen_tokens = std::collections::HashSet::new();
    tokens.retain(|token| seen_tokens.insert(token.to_lowercase()));
    let escaped_tokens = tokens
        .iter()
        .map(|token| format!("'{}'", token.replace(char::from(39), "''")))
        .collect::<Vec<_>>()
        .join(",");
    let script = format!(
        "$n='{escaped_name}'; $prefixes=@({escaped_prefixes}); $tokens=@({escaped_tokens}); \
         $stop=@('google','microsoft','windows','adobe','apple','openai','app','apps','desktop','web','for','the','pro','free'); \
         $apps = @(Get-StartApps | Where-Object {{ $_.AppID -like '*!*' }}); \
         $stripVendor = {{ param([string]$value) $value -replace '^(?i:(google|microsoft|adobe|openai|apple))[ ]+', '' }}; \
         $normalize = {{ param([string]$value) [regex]::Replace($value.ToLowerInvariant(), '[^a-z0-9]', '') }}; \
         $targetName = (& $stripVendor $n).Trim(); $targetNorm = & $normalize $n; \
         $targetStrippedNorm = & $normalize $targetName; \
         $ranked = foreach ($candidate in $apps) {{ \
           $candidateName = [string]$candidate.Name; $candidateAppId = [string]$candidate.AppID; \
           $candidateNorm = & $normalize $candidateName; \
           $candidateStripped = (& $stripVendor $candidateName).Trim(); \
           $candidateStrippedNorm = & $normalize $candidateStripped; \
           $package = ($candidateAppId -split '!')[0]; $packageMatch = $false; \
           foreach ($prefix in $prefixes) {{ if ($package -ieq $prefix -or $package.StartsWith($prefix + '_', [StringComparison]::OrdinalIgnoreCase)) {{ $packageMatch = $true }} }}; \
           $rank = 0; $score = 0; \
           if ($packageMatch) {{ $rank = 4 }} \
           elseif ($candidateName -ieq $n -or ($targetNorm -and $candidateNorm -eq $targetNorm)) {{ $rank = 3 }} \
           elseif ($targetStrippedNorm -and $candidateStrippedNorm -eq $targetStrippedNorm) {{ $rank = 2 }} \
           else {{ \
             $candidatePackage = ($candidateAppId -split '_')[0]; \
             $candidateText = $candidateName + ' ' + $candidatePackage; \
             foreach ($token in $tokens) {{ \
               if ($token.Length -gt 0 -and $stop -notcontains $token.ToLowerInvariant() -and \
                   $candidateText -match ('(?i)(^|[^A-Za-z0-9_])' + [regex]::Escape($token) + '($|[^A-Za-z0-9_])')) {{ $score++ }} \
             }}; \
             if ($score -gt 0) {{ $rank = 1 }} \
           }}; \
           if ($rank -gt 0) {{ [pscustomobject]@{{ App=$candidate; Rank=$rank; Score=$score; \
             Distance=[Math]::Abs($candidateStrippedNorm.Length - $targetStrippedNorm.Length); Length=$candidateStrippedNorm.Length }} }} \
         }}; \
         $best = $ranked | Sort-Object -Property @{{Expression='Rank';Descending=$true}}, @{{Expression='Score';Descending=$true}}, @{{Expression='Distance';Descending=$false}}, @{{Expression='Length';Descending=$false}} | Select-Object -First 1; \
         if ($best) {{ $best.App.AppID }}"
    );
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(15),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let aumid = String::from_utf8_lossy(&output.stdout).trim().to_string();
    // AUMIDs look like `Publisher.App_.publisherhash!App`; GUID/lnk entries
    // are not launchable this way.
    if aumid.contains('!') && !aumid.starts_with('{') {
        Some(aumid)
    } else {
        None
    }
}

/// Extracts and caches the native Windows `.exe` icon for an installed app as a PNG data URI.
#[tauri::command]
pub async fn get_installed_app_icon(
    app_id: String,
    winget_id: Option<String>,
    launch_exe: Option<String>,
) -> Result<Option<String>, String> {
    let icons_dir = icons_cache_dir()?;
    let safe_id: String = app_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let cached_png = icons_dir.join(format!("{safe_id}.png"));

    if cached_png.is_file() {
        if let Ok(bytes) = tokio::fs::read(&cached_png).await {
            if !bytes.is_empty() {
                return Ok(Some(format!("data:image/png;base64,{}", encode_base64(&bytes))));
            }
        }
    }

    let catalog_app = find_app(&app_id).ok();
    let resolved_name = catalog_app
        .map(|a| a.name.clone())
        .or_else(|| {
            winget_id
                .as_deref()
                .and_then(|id| id.split('.').last().map(|s| s.to_string()))
        })
        .unwrap_or_else(|| app_id.clone());

    let resolved_launch_exe = catalog_app
        .map(|a| a.launch_exe.clone())
        .or(launch_exe)
        .unwrap_or_else(|| format!("{resolved_name}.exe"));

    let portable_exe = catalog_app
        .and_then(|a| a.executable_name.as_deref())
        .unwrap_or(&resolved_launch_exe);

    let mut target_exe: Option<PathBuf> = None;

    // 1. Portable folder
    if let Ok(portable_dir) = portable_app_dir(&app_id) {
        target_exe = find_exe_in_dir(&portable_dir, portable_exe, 2);
    }

    // 2. Registry App Paths
    if target_exe.is_none() {
        target_exe = find_in_app_paths(&resolved_name, &resolved_launch_exe);
    }

    // 3. Start Menu (.exe or .lnk resolved via WScript.Shell)
    if target_exe.is_none() {
        if let Some(menu_item) = find_in_start_menu(&resolved_name, &resolved_launch_exe) {
            let is_lnk = menu_item
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("lnk"))
                .unwrap_or(false);
            if is_lnk {
                target_exe = resolve_lnk_target(&menu_item).await;
            } else {
                target_exe = Some(menu_item);
            }
        }
    }

    let Some(exe_path) = target_exe else {
        return Ok(None);
    };

    tokio::fs::create_dir_all(&icons_dir)
        .await
        .map_err(|e| format!("Failed to create icons cache dir: {e}"))?;

    let escape_ps = |s: &str| s.replace(char::from(39), "''");
    let script = format!(
        "Add-Type -AssemblyName System.Drawing; \
         $icon = [System.Drawing.Icon]::ExtractAssociatedIcon('{}'); \
         if ($icon) {{ \
           $bmp = $icon.ToBitmap(); \
           $bmp.Save('{}', [System.Drawing.Imaging.ImageFormat]::Png); \
           $bmp.Dispose(); \
           $icon.Dispose() \
         }}",
        escape_ps(&exe_path.to_string_lossy()),
        escape_ps(&cached_png.to_string_lossy())
    );

    // Icons are decorative: on timeout or failure just fall back to the
    // letter avatar instead of surfacing an error.
    let output = match tokio::time::timeout(
        std::time::Duration::from_secs(30),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    {
        Ok(Ok(output)) => output,
        _ => return Ok(None),
    };

    if !output.status.success() || !cached_png.is_file() {
        return Ok(None);
    }

    let bytes = tokio::fs::read(&cached_png)
        .await
        .map_err(|e| format!("Failed to read cached icon: {e}"))?;
    if bytes.is_empty() {
        return Ok(None);
    }

    Ok(Some(format!(
        "data:image/png;base64,{}",
        encode_base64(&bytes)
    )))
}

fn icons_cache_dir() -> Result<PathBuf, String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data).join("GetX").join("icons"))
}

async fn resolve_lnk_target(lnk_path: &Path) -> Option<PathBuf> {
    let escaped = lnk_path.to_string_lossy().replace(char::from(39), "''");
    let script = format!(
        "$ws = New-Object -ComObject WScript.Shell; \
         $sc = $ws.CreateShortcut('{escaped}'); \
         Write-Output $sc.TargetPath"
    );
    let output = match tokio::time::timeout(
        std::time::Duration::from_secs(15),
        no_window_tokio_cmd("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .kill_on_drop(true)
            .output(),
    )
    .await
    {
        Ok(Ok(output)) if output.status.success() => output,
        _ => return None,
    };
    let target = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if target.is_empty() {
        return None;
    }
    let path = PathBuf::from(target);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[(triple >> 18) & 0x3F] as char);
        out.push(TABLE[(triple >> 12) & 0x3F] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(triple >> 6) & 0x3F] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[triple & 0x3F] as char
        } else {
            '='
        });
    }
    out
}

fn spawn_detached(path: &Path) -> Result<(), String> {
    let is_lnk = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("lnk"))
        .unwrap_or(false);

    if is_lnk {
        no_window_std_cmd("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed to open shortcut {}: {e}", path.display()))?;
        return Ok(());
    }

    let mut cmd = std::process::Command::new(path);
    if let Some(parent) = path.parent() {
        cmd.current_dir(parent);
    }
    cmd.spawn()
        .map_err(|e| format!("Failed to launch {}: {e}", path.display()))?;
    Ok(())
}

fn find_in_app_paths(app_name: &str, launch_exe: &str) -> Option<PathBuf> {
    let base_name = strip_trailing_version_arch_suffix(app_name);
    let base_exe = format!("{base_name}.exe");
    let mut exe_names = vec![launch_exe.to_string()];
    if !base_exe.eq_ignore_ascii_case(launch_exe) {
        exe_names.push(base_exe);
    }

    for exe_name in exe_names {
        let subkey_paths = [
            format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"),
            format!(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"),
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
    }
    None
}

fn find_in_start_menu(app_name: &str, launch_exe: &str) -> Option<PathBuf> {
    let mut roots = Vec::new();
    if let Some(app_data) = std::env::var_os("APPDATA") {
        roots.push(
            PathBuf::from(app_data)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }
    if let Some(program_data) = std::env::var_os("ProgramData") {
        roots.push(
            PathBuf::from(program_data)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }

    let base_name = strip_trailing_version_arch_suffix(app_name);
    let targets = [
        (format!("{app_name}.lnk"), launch_exe.to_string()),
        (format!("{base_name}.lnk"), format!("{base_name}.exe")),
    ];

    for (target_lnk, target_exe) in targets {
        let target_lnk = target_lnk.to_lowercase();
        let target_exe = target_exe.to_lowercase();
        for root in &roots {
            if let Some(found) = search_start_menu_dir(root, &target_lnk, &target_exe, 3) {
                return Some(found);
            }
        }
    }
    None
}

fn search_start_menu_dir(
    dir: &Path,
    target_lnk: &str,
    target_exe: &str,
    depth: usize,
) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_lowercase();
                if lower == target_lnk || lower == target_exe {
                    return Some(path);
                }
            }
        } else if path.is_dir() && depth > 0 {
            if let Some(found) = search_start_menu_dir(&path, target_lnk, target_exe, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}
