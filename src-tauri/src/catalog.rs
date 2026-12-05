use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstallMethod {
    Winget,
    PortableZip,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogApp {
    pub id: String,
    pub name: String,
    pub version: String,
    pub sha256: String,
    pub install_method: InstallMethod,
    pub winget_id: Option<String>,
    pub download_url: Option<String>,
    pub executable_name: Option<String>,
    pub launch_exe: String,
}

static CATALOG: OnceLock<Vec<CatalogApp>> = OnceLock::new();

/// Returns all catalog apps parsed from the embedded `src/data/catalog.json`.
pub fn all_apps() -> &'static [CatalogApp] {
    CATALOG.get_or_init(|| {
        let raw = include_str!("../../src/data/catalog.json");
        serde_json::from_str(raw).expect("failed to parse embedded src/data/catalog.json")
    })
}

/// Finds a catalog app by its `id`.
pub fn find_app(app_id: &str) -> Result<&'static CatalogApp, String> {
    all_apps()
        .iter()
        .find(|app| app.id == app_id)
        .ok_or_else(|| format!("Unknown app id: {app_id}"))
}

/// Returns true if `hash` is a valid 64-character hexadecimal SHA-256 digest.
pub fn is_valid_sha256_hex(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_catalog_parses_all_16_apps() {
        let apps = all_apps();
        assert_eq!(apps.len(), 16);
        assert_eq!(
            find_app("everything").unwrap().install_method,
            InstallMethod::PortableZip
        );
        assert_eq!(
            find_app("localsend").unwrap().install_method,
            InstallMethod::PortableZip
        );
        assert_eq!(
            find_app("googlechrome").unwrap().winget_id.as_deref(),
            Some("Google.Chrome")
        );
        assert_eq!(
            find_app("metrolist").unwrap().winget_id.as_deref(),
            Some("MetrolistGroup.Metrolist")
        );
    }
}
