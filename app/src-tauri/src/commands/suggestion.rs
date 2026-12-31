use serde::Deserialize;

/// Default web backend that stores suggestions in Supabase, shared with the
/// web and Android apps. Override with the `TD_API_URL` environment variable.
const DEFAULT_SUGGESTION_API: &str = "https://telegram-drive-web-1dvn.onrender.com";

const MAX_MESSAGE_CHARS: usize = 4000;
const MAX_CONTACT_CHARS: usize = 200;

#[derive(Debug, Deserialize)]
pub struct SuggestionPayload {
    pub message: String,
    #[serde(default)]
    pub contact: String,
}

/// Send a user suggestion from the Windows app to the shared suggestion inbox.
#[tauri::command]
pub async fn cmd_submit_suggestion(payload: SuggestionPayload) -> Result<(), String> {
    let message: String = payload.message.trim().chars().take(MAX_MESSAGE_CHARS).collect();
    if message.chars().count() < 3 {
        return Err("Please write your suggestion first.".into());
    }
    let contact: String = payload.contact.trim().chars().take(MAX_CONTACT_CHARS).collect();

    let base = std::env::var("TD_API_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_SUGGESTION_API.to_string());
    let url = format!("{}/api/suggestions", base);

    let body = serde_json::json!({
        "message": message,
        "contact": contact,
        "platform": std::env::consts::OS,
        "app_version": env!("CARGO_PKG_VERSION"),
        "context": "desktop",
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Could not reach the suggestion server. Check your internet connection. ({})", e))?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(|s| s.to_string()))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Could not send your suggestion. Please try again.".to_string());
        return Err(msg);
    }

    Ok(())
}
