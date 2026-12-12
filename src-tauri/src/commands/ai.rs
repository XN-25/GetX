use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub provider: String,
    pub api_key: String,
    pub model: String,
    pub base_url: String,
    pub enable_web_grounding: bool,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: "gemini".to_string(),
            api_key: String::new(),
            model: "gemini-3.5-flash-lite".to_string(),
            base_url: String::new(),
            enable_web_grounding: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAlternative {
    pub name: String,
    pub winget_id: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiComparisonRow {
    pub criterion: String,
    pub current_app: String,
    pub alternative_app: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAppAnalysis {
    pub verdict: String,
    pub pros: Vec<String>,
    pub cons: Vec<String>,
    pub alternative: AiAlternative,
    pub comparison: Vec<AiComparisonRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRecommendation {
    pub name: String,
    pub winget_id: String,
    pub tagline: String,
    pub license_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSearchResponse {
    pub recommendations: Vec<AiRecommendation>,
}

fn ai_config_path() -> Result<PathBuf, String> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or_else(|| "LOCALAPPDATA environment variable is not set".to_string())?;
    Ok(PathBuf::from(local_app_data).join("GetX").join("ai_config.json"))
}

pub fn load_config_from_disk() -> AiConfig {
    let Ok(path) = ai_config_path() else {
        println!("[GetX AI] ai_config_path unavailable; using default AiConfig");
        return AiConfig::default();
    };
    let Ok(raw) = std::fs::read_to_string(&path) else {
        println!("[GetX AI] No persisted config at {}; using default AiConfig", path.display());
        return AiConfig::default();
    };
    match serde_json::from_str::<AiConfig>(&raw) {
        Ok(cfg) => {
            println!(
                "[GetX AI] Loaded config from {}: provider={}, model={}, has_key={}, grounding={}",
                path.display(),
                cfg.provider,
                cfg.model,
                !cfg.api_key.trim().is_empty(),
                cfg.enable_web_grounding
            );
            cfg
        }
        Err(e) => {
            println!("[GetX AI] Failed to parse {}: {e}; using default AiConfig", path.display());
            AiConfig::default()
        }
    }
}

fn save_config_to_disk(config: &AiConfig) -> Result<(), String> {
    let path = ai_config_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create GetX config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize ai_config.json: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("Failed to write ai_config.json: {e}"))
}

/// Validates the persisted AI config file on startup without crashing.
#[tauri::command]
pub async fn check_ai_config_health(state: State<'_, AppState>) -> Result<Option<String>, String> {
    if let Ok(path) = ai_config_path() {
        if path.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&path) {
                if let Err(e) = serde_json::from_str::<AiConfig>(&raw) {
                    return Ok(Some(format!("Saved AI config file is malformed: {e}")));
                }
            }
        }
    }

    let cfg = state.ai_config.lock().await.clone();
    let provider = cfg.provider.trim().to_lowercase();
    if !cfg.api_key.trim().is_empty() || provider == "ollama" {
        if cfg.model.trim().is_empty() {
            return Ok(Some("AI model ID is missing in Settings.".to_string()));
        }
        if provider == "custom" && cfg.base_url.trim().is_empty() {
            return Ok(Some("Custom AI provider requires a Base URL.".to_string()));
        }
    }
    Ok(None)
}

#[tauri::command]
pub async fn get_ai_config(state: State<'_, AppState>) -> Result<AiConfig, String> {
    let cfg = state.ai_config.lock().await.clone();
    println!(
        "[GetX AI] get_ai_config -> provider={}, model={}, has_key={}",
        cfg.provider,
        cfg.model,
        !cfg.api_key.trim().is_empty()
    );
    Ok(cfg)
}

#[tauri::command]
pub async fn save_ai_config(
    state: State<'_, AppState>,
    config: AiConfig,
) -> Result<AiConfig, String> {
    save_config_to_disk(&config)?;
    {
        let mut guard = state.ai_config.lock().await;
        *guard = config.clone();
    }
    println!(
        "[GetX AI] save_ai_config -> updated disk + active state: provider={}, model={}, has_key={}, grounding={}",
        config.provider,
        config.model,
        !config.api_key.trim().is_empty(),
        config.enable_web_grounding
    );
    Ok(config)
}

#[tauri::command]
pub async fn test_ai_connection(config: AiConfig) -> Result<String, String> {
    validate_config(&config)?;
    let reply = call_llm(
        &config,
        "You are a concise assistant. Reply with OK.",
        "Reply with OK.",
    )
    .await?;
    if reply.trim().is_empty() {
        Err("Received an empty response from the AI provider.".to_string())
    } else {
        Ok(format!("Connected to {} ({})", config.provider, config.model))
    }
}

#[tauri::command]
pub async fn ai_analyze_app(
    state: State<'_, AppState>,
    app_name: String,
    winget_id: Option<String>,
    publisher: Option<String>,
    homepage: Option<String>,
    description: Option<String>,
) -> Result<AiAppAnalysis, String> {
    let config = state.ai_config.lock().await.clone();
    println!(
        "[GetX AI] ai_analyze_app({}) -> provider={}, model={}, has_key={}",
        app_name,
        config.provider,
        config.model,
        !config.api_key.trim().is_empty()
    );
    if let Err(e) = validate_config(&config) {
        println!("[GetX AI] ai_analyze_app config validation failed: {e}");
        return Err(e);
    }

    let system_prompt = "You are a technical Windows software analyst. Return ONLY valid JSON with no markdown fences or commentary.";
    let user_prompt = format!(
        "Analyze the Windows desktop app below and compare it against its closest real Windows competitor.\n\
         App Name: {app_name}\n\
         WinGet ID: {}\n\
         Publisher: {}\n\
         Homepage: {}\n\
         Description: {}\n\n\
         Return strict JSON matching this exact schema:\n\
         {{\n\
           \"verdict\": \"1-2 sentence objective summary of who this app is best for\",\n\
           \"pros\": [\"strength 1\", \"strength 2\", \"strength 3\"],\n\
           \"cons\": [\"drawback 1\", \"drawback 2\"],\n\
           \"alternative\": {{\n\
             \"name\": \"Closest Windows Competitor Name\",\n\
             \"wingetId\": \"Exact.WingetId\",\n\
             \"summary\": \"1 sentence explaining why it is the main alternative\"\n\
           }},\n\
           \"comparison\": [\n\
             {{ \"criterion\": \"License / Pricing\", \"currentApp\": \"...\", \"alternativeApp\": \"...\" }},\n\
             {{ \"criterion\": \"Performance / Footprint\", \"currentApp\": \"...\", \"alternativeApp\": \"...\" }},\n\
             {{ \"criterion\": \"Key Advantage\", \"currentApp\": \"...\", \"alternativeApp\": \"...\" }},\n\
             {{ \"criterion\": \"Best Use Case\", \"currentApp\": \"...\", \"alternativeApp\": \"...\" }}\n\
           ]\n\
         }}",
        winget_id.as_deref().unwrap_or("Unknown"),
        publisher.as_deref().unwrap_or("Unknown"),
        homepage.as_deref().unwrap_or("Unknown"),
        description.as_deref().unwrap_or("N/A"),
    );

    let raw = call_llm(&config, system_prompt, &user_prompt).await?;
    let cleaned = strip_json_fences(&raw);
    serde_json::from_str::<AiAppAnalysis>(cleaned)
        .map_err(|e| format!("Failed to parse AI analysis JSON: {e}"))
}

#[tauri::command]
pub async fn ai_search_apps(
    state: State<'_, AppState>,
    user_intent: String,
) -> Result<AiSearchResponse, String> {
    let trimmed = user_intent.trim();
    if trimmed.is_empty() {
        return Err("Enter a search query first.".to_string());
    }

    let config = state.ai_config.lock().await.clone();
    println!(
        "[GetX AI] ai_search_apps -> provider={}, model={}, has_key={}",
        config.provider,
        config.model,
        !config.api_key.trim().is_empty()
    );
    if let Err(e) = validate_config(&config) {
        println!("[GetX AI] ai_search_apps config validation failed: {e}");
        return Err(e);
    }

    let system_prompt = "You are a Windows software recommendation engine. Return ONLY valid JSON with no markdown fences or commentary.";
    let user_prompt = format!(
        "A Windows user is looking for desktop software matching this request:\n\
         \"{trimmed}\"\n\n\
         Recommend up to 5 real, well-known Windows desktop applications that exist in WinGet.\n\
         Return strict JSON matching this exact schema:\n\
         {{\n\
           \"recommendations\": [\n\
             {{\n\
               \"name\": \"App Name\",\n\
               \"wingetId\": \"Publisher.AppId\",\n\
               \"tagline\": \"1 concise sentence explaining why it fits the request\",\n\
               \"licenseType\": \"Open Source | Free | Freemium | Paid\"\n\
             }}\n\
           ]\n\
         }}"
    );

    let raw = call_llm(&config, system_prompt, &user_prompt).await?;
    let cleaned = strip_json_fences(&raw);
    let mut parsed = serde_json::from_str::<AiSearchResponse>(cleaned)
        .map_err(|e| format!("Failed to parse AI search JSON: {e}"))?;
    parsed.recommendations.truncate(5);
    Ok(parsed)
}

fn validate_config(config: &AiConfig) -> Result<(), String> {
    let provider = config.provider.trim().to_lowercase();
    if provider != "ollama" && config.api_key.trim().is_empty() {
        return Err("No API key configured. Open Settings and add your key.".to_string());
    }
    if config.model.trim().is_empty() {
        return Err("AI model ID cannot be empty.".to_string());
    }
    if provider == "custom" && config.base_url.trim().is_empty() {
        return Err("Custom provider requires a Base URL.".to_string());
    }
    Ok(())
}

async fn call_llm(config: &AiConfig, system_prompt: &str, user_prompt: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("GetX/0.1.0")
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let provider = config.provider.trim().to_lowercase();
    let model = config.model.trim();
    let api_key = config.api_key.trim();

    match provider.as_str() {
        "gemini" => {
            let url = format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            );
            let combined_prompt = format!("{system_prompt}\n\n{user_prompt}");
            let mut body = json!({
                "contents": [{ "parts": [{ "text": combined_prompt }] }],
                "generationConfig": { "temperature": 0.2 }
            });
            if config.enable_web_grounding {
                body["tools"] = json!([{ "google_search": {} }]);
            }

            let resp = client
                .post(&url)
                .header("Content-Type", "application/json")
                .header("x-goog-api-key", api_key)
                .body(body.to_string())
                .send()
                .await
                .map_err(|e| format!("Gemini request failed: {}", e.without_url()))?;

            let status = resp.status();
            let text = resp
                .text()
                .await
                .map_err(|e| format!("Failed to read response: {}", e.without_url()))?;
            if !status.is_success() {
                return Err(format!("Gemini API error ({status}): {}", truncate_err(&text)));
            }

            let val: Value = serde_json::from_str(&text)
                .map_err(|e| format!("Invalid Gemini JSON response: {e}"))?;
            let parts = val["candidates"][0]["content"]["parts"]
                .as_array()
                .ok_or_else(|| "Gemini returned no text candidates.".to_string())?;
            let out: String = parts
                .iter()
                .filter_map(|p| p["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            Ok(out)
        }
        "anthropic" => {
            let body = json!({
                "model": model,
                "max_tokens": 1400,
                "system": system_prompt,
                "messages": [{ "role": "user", "content": user_prompt }]
            });
            let resp = client
                .post("https://api.anthropic.com/v1/messages")
                .header("Content-Type", "application/json")
                .header("x-api-key", api_key)
                .header("anthropic-version", "2026-10-21")
                .body(body.to_string())
                .send()
                .await
                .map_err(|e| format!("Anthropic request failed: {}", e.without_url()))?;

            let status = resp.status();
            let text = resp
                .text()
                .await
                .map_err(|e| format!("Failed to read response: {}", e.without_url()))?;
            if !status.is_success() {
                return Err(format!("Anthropic API error ({status}): {}", truncate_err(&text)));
            }

            let val: Value = serde_json::from_str(&text)
                .map_err(|e| format!("Invalid Anthropic JSON response: {e}"))?;
            val["content"][0]["text"]
                .as_str()
                .map(|s| s.to_string())
                .ok_or_else(|| "Anthropic returned no text content.".to_string())
        }
        "openai" | "ollama" | "custom" => {
            let url = if provider == "openai" {
                "https://api.openai.com/v1/chat/completions".to_string()
            } else if provider == "ollama" {
                let base = if config.base_url.trim().is_empty() {
                    "http://localhost:11434/v1"
                } else {
                    config.base_url.trim()
                };
                format!("{}/chat/completions", base.trim_end_matches('/'))
            } else {
                let base = config.base_url.trim().trim_end_matches('/');
                if base.ends_with("/chat/completions") {
                    base.to_string()
                } else {
                    format!("{base}/chat/completions")
                }
            };

            let body = json!({
                "model": model,
                "temperature": 0.2,
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": user_prompt }
                ]
            });

            let mut req = client
                .post(&url)
                .header("Content-Type", "application/json")
                .body(body.to_string());
            if !api_key.is_empty() {
                req = req.header("Authorization", format!("Bearer {api_key}"));
            }

            let resp = req
                .send()
                .await
                .map_err(|e| format!("{provider} request failed: {}", e.without_url()))?;

            let status = resp.status();
            let text = resp
                .text()
                .await
                .map_err(|e| format!("Failed to read response: {}", e.without_url()))?;
            if !status.is_success() {
                return Err(format!("{provider} API error ({status}): {}", truncate_err(&text)));
            }

            let val: Value = serde_json::from_str(&text)
                .map_err(|e| format!("Invalid {provider} JSON response: {e}"))?;
            val["choices"][0]["message"]["content"]
                .as_str()
                .map(|s| s.to_string())
                .ok_or_else(|| format!("{provider} returned no message content."))
        }
        other => Err(format!("Unsupported AI provider: {other}")),
    }
}

fn truncate_err(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() > 220 {
        format!("{}...", trimmed.chars().take(220).collect::<String>())
    } else {
        trimmed.to_string()
    }
}

fn strip_json_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    let without_fence = if let Some(rest) = trimmed.strip_prefix("```json") {
        rest.trim().strip_suffix("```").unwrap_or(rest).trim()
    } else if let Some(rest) = trimmed.strip_prefix("```") {
        rest.trim().strip_suffix("```").unwrap_or(rest).trim()
    } else {
        trimmed
    };

    if let (Some(start), Some(end)) = (without_fence.find('{'), without_fence.rfind('}')) {
        if start <= end {
            return &without_fence[start..=end];
        }
    }
    without_fence
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_markdown_json_fences() {
        let raw = "```json\n{\"verdict\":\"Great\",\"pros\":[\"Fast\"],\"cons\":[\"RAM\"],\"alternative\":{\"name\":\"Alt\",\"wingetId\":\"A.B\",\"summary\":\"Good\"},\"comparison\":[]}\n```";
        let cleaned = strip_json_fences(raw);
        let parsed: AiAppAnalysis = serde_json::from_str(cleaned).unwrap();
        assert_eq!(parsed.verdict, "Great");
        assert_eq!(parsed.alternative.winget_id, "A.B");
    }
}
