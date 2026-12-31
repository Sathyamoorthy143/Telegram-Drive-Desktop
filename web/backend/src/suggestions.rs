//! User suggestions: public write-only endpoint that stores feedback rows in
//! Supabase (`public.suggestions`). Used by the web app, the Android app and
//! the Windows app so all three share one inbox.

use actix_web::{web, HttpRequest, HttpResponse, Responder};
use serde::Deserialize;

const MAX_MESSAGE_CHARS: usize = 4000;
const MAX_CONTACT_CHARS: usize = 200;
const MAX_CONTEXT_CHARS: usize = 200;
const MAX_VERSION_CHARS: usize = 40;
const MAX_PLATFORM_CHARS: usize = 32;
const MAX_UA_CHARS: usize = 300;

#[derive(Deserialize)]
pub struct SuggestionBody {
    pub message: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default)]
    pub platform: String,
    #[serde(default)]
    pub app_version: String,
    #[serde(default)]
    pub context: String,
}

fn clean(raw: &str, max: usize) -> String {
    raw.trim().chars().take(max).collect()
}

/// `POST /api/suggestions` — public. Saves one suggestion row and returns
/// `{ "ok": true }`. Errors are JSON `{ "ok": false, "error": "..." }`.
pub async fn submit_suggestion(
    req: HttpRequest,
    body: web::Json<SuggestionBody>,
) -> impl Responder {
    let ip = crate::ratelimit::client_ip(&req);
    if !crate::ratelimit::allow("suggestion", &ip, 5.0, 0.05) {
        return HttpResponse::TooManyRequests().json(serde_json::json!({
            "ok": false,
            "error": "Too many suggestions sent. Please try again later."
        }));
    }

    let message = clean(&body.message, MAX_MESSAGE_CHARS);
    if message.chars().count() < 3 {
        return HttpResponse::BadRequest().json(serde_json::json!({
            "ok": false,
            "error": "Please write your suggestion first."
        }));
    }

    if !crate::supabase_org::is_configured() {
        return HttpResponse::ServiceUnavailable().json(serde_json::json!({
            "ok": false,
            "error": "Suggestions are not configured on the server."
        }));
    }

    let platform = {
        let raw = clean(&body.platform, MAX_PLATFORM_CHARS).to_lowercase();
        match raw.as_str() {
            "windows" | "linux" | "macos" | "android" | "ios" | "web" | "mobile" | "desktop" => {
                raw
            }
            _ => crate::ratelimit::device_platform(&req),
        }
    };

    let user_agent = req
        .headers()
        .get(actix_web::http::header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|s| clean(s, MAX_UA_CHARS))
        .unwrap_or_default();

    let row = serde_json::json!({
        "message": message,
        "contact": clean(&body.contact, MAX_CONTACT_CHARS),
        "platform": platform,
        "app_version": clean(&body.app_version, MAX_VERSION_CHARS),
        "page_context": clean(&body.context, MAX_CONTEXT_CHARS),
        "user_agent": user_agent,
    });

    match crate::supabase_org::sb_req("POST", "suggestions", Some(row)).await {
        Ok(resp) if resp.status().is_success() => {
            log::info!("Suggestion saved from {}", platform);
            HttpResponse::Ok().json(serde_json::json!({ "ok": true }))
        }
        Ok(resp) => {
            let status = resp.status();
            let txt = resp.text().await.unwrap_or_default();
            log::warn!("suggestion insert failed ({}): {}", status, txt);
            HttpResponse::BadGateway().json(serde_json::json!({
                "ok": false,
                "error": "Could not save your suggestion. Please try again."
            }))
        }
        Err(e) => {
            log::warn!("suggestion insert request failed: {}", e);
            HttpResponse::BadGateway().json(serde_json::json!({
                "ok": false,
                "error": "Could not save your suggestion. Please try again."
            }))
        }
    }
}
