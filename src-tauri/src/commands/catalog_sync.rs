use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;

/// Cached copy of one remote generated catalog (default or custom). The
/// `apps` value is the validated JSON array as received; Rust treats it as
/// opaque — parsing, validation and merging happen in the webview store, so
/// a bad payload can never break the native side.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCatalogCache {
    pub url: String,
    /// Unix epoch milliseconds of the successful fetch (written by the webview store).
    pub fetched_at: i64,
    pub apps: serde_json::Value,
}

/// One cache file per remote source so a failure or refresh in one never
/// touches the other.
fn cache_path(source: &str) -> Result<PathBuf, String> {
    let file = match source {
        "default" => "catalog_cache_default.json",
        "custom" => "catalog_cache_custom.json",
        other => return Err(format!("Unknown catalog source: {other}")),
    };
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data).join("GetX").join(file))
}

/// Downloads a remote catalog file. Returns the raw body; any network,
/// timeout or HTTP-status problem becomes a descriptive error string so the
/// UI can log it and keep the cached/bundled catalog.
///
/// Only https:// is allowed, plus plain http://localhost in debug builds so a
/// locally served catalog can be tested during development.
#[tauri::command]
pub async fn fetch_remote_catalog(url: String) -> Result<String, String> {
    let localhost_debug = url.starts_with("http://localhost") && cfg!(debug_assertions);
    if !url.starts_with("https://") && !localhost_debug {
        return Err(
            "Remote catalog URL must use https:// (http://localhost is allowed in debug builds only)"
                .to_string(),
        );
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .connect_timeout(Duration::from_secs(10))
        .user_agent("GetX/0.1 (+https://github.com)")
        .build()
        .map_err(|e| format!("Could not create HTTP client: {e}"))?;

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Catalog fetch failed for {url}: {e}"))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Catalog fetch failed for {url}: could not read body: {e}"))?;

    if !status.is_success() {
        return Err(format!("Catalog fetch failed for {url}: HTTP {status}"));
    }
    Ok(body)
}

#[tauri::command]
pub async fn read_remote_catalog_cache(source: String) -> Result<Option<RemoteCatalogCache>, String> {
    let path = cache_path(&source)?;
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        // No cache yet is normal, not an error.
        Err(_) => return Ok(None),
    };
    match serde_json::from_str::<RemoteCatalogCache>(&raw) {
        Ok(cache) => Ok(Some(cache)),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub async fn write_remote_catalog_cache(source: String, cache: RemoteCatalogCache) -> Result<(), String> {
    let path = cache_path(&source)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create GetX state dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize remote catalog cache: {e}"))?;
    std::fs::write(&path, json)
        .map_err(|e| format!("Failed to write {}: {e}", path.file_name().unwrap_or_default().to_string_lossy()))
}
