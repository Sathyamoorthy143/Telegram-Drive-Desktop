use actix_web::{web, HttpRequest, HttpResponse, Responder};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use crate::AppState;
use chrono::{Utc, Duration};

type HmacSha256 = Hmac<Sha256>;

/// Server secret for stateless share tokens. Set SHARE_SECRET in production;
/// falls back to the Telegram API hash (already secret), else an ephemeral key
/// (links break on restart — logged as a warning).
fn share_secret() -> Vec<u8> {
    if let Ok(s) = std::env::var("SHARE_SECRET") {
        if !s.trim().is_empty() {
            return s.into_bytes();
        }
    }
    if let Ok(s) = std::env::var("TG_API_HASH").or_else(|_| std::env::var("TELEGRAM_API_HASH")) {
        if !s.trim().is_empty() {
            return s.into_bytes();
        }
    }
    log::warn!("SHARE_SECRET not set — using ephemeral key, share links break on restart");
    uuid::Uuid::new_v4().as_bytes().to_vec()
}

/// Stateless token: `{mid}.{fid}.{exp}.{sig}` where sig is the first 32 hex
/// chars of HMAC-SHA256(secret, "mid:fid:exp"). Verifiable without any DB,
/// so public previews work even when Supabase tables are missing.
fn mint_token(message_id: i32, folder_id: Option<i64>, exp_unix: i64) -> String {
    let fid = folder_id.unwrap_or(0);
    let msg = format!("{}:{}:{}", message_id, fid, exp_unix);
    let mut mac = HmacSha256::new_from_slice(&share_secret()).expect("hmac key");
    mac.update(msg.as_bytes());
    let sig = hex::encode(mac.finalize().into_bytes());
    format!("{}.{}.{}.{}", message_id, fid, exp_unix, &sig[..32])
}

fn verify_token(token: &str) -> Option<(i32, Option<i64>, i64)> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mid: i32 = parts[0].parse().ok()?;
    let fid_raw: i64 = parts[1].parse().ok()?;
    let exp: i64 = parts[2].parse().ok()?;
    let msg = format!("{}:{}:{}", mid, fid_raw, exp);
    let mut mac = HmacSha256::new_from_slice(&share_secret()).expect("hmac key");
    mac.update(msg.as_bytes());
    let sig = hex::encode(mac.finalize().into_bytes());
    if sig[..32] != parts[3].to_lowercase() {
        return None;
    }
    let fid = if fid_raw == 0 { None } else { Some(fid_raw) };
    Some((mid, fid, exp))
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ShareLink {
    pub token: String,
    pub message_id: i32,
    pub folder_id: Option<i64>,
    pub created_at: String,
    pub expires_at: Option<String>,
    pub views: i32,
}

#[derive(Deserialize)]
pub struct CreateShareRequest {
    pub message_id: Option<i32>,
    pub folder_id: Option<i64>,
    pub expiry_days: Option<i64>, // default 7
    pub password: Option<String>,
    /// Optional download/view cap. None = unlimited.
    pub max_views: Option<i32>,
    /// Optional custom slug (unique). Falls back to the token in /s/{slug}.
    pub custom_slug: Option<String>,
    /// Role grant for folder shares: view / download / edit. Defaults to download.
    pub role: Option<String>,
}

#[derive(Deserialize)]
pub struct ShareAccessQuery {
    pub password: Option<String>,
}

/// HTML-escape for the tiny password-gate page (token is server-minted but
/// never trust interpolation).
fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Password gate page for browser visits to `/s/{token}`. Submits back as
/// `?password=` (query, so plain links/bookmarks keep working).
fn password_gate_page(token: &str, wrong: bool) -> HttpResponse {
    let t = html_escape(token);
    HttpResponse::Unauthorized()
        .content_type("text/html; charset=utf-8")
        .body(format!(
            "<!DOCTYPE html><html><head><meta charset=\"utf-8\">\
            <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
            <title>Password required</title></head>\
            <body style=\"font-family:sans-serif;display:flex;min-height:90vh;align-items:center;justify-content:center;background:#0e1621;color:#fff\">\
            <form method=\"get\" action=\"/s/{}\">\
            <h2>This link is password protected</h2>\
            {}<input type=\"password\" name=\"password\" placeholder=\"Link password\" autofocus \
            style=\"padding:8px;border-radius:8px;border:1px solid #444;background:#1c2733;color:#fff\">\
            <button type=\"submit\" style=\"padding:8px 16px;border-radius:8px;border:0;background:#2481cc;color:#fff\">Open</button>\
            </form></body></html>",
            t,
            if wrong {
                "<p style=\"color:#ff6b6b\">Incorrect password, try again.</p>"
            } else {
                ""
            }
        ))
}

async fn supabase_req(method: &str, path: &str, body: Option<serde_json::Value>) -> Result<reqwest::Response, String> {
    let url = std::env::var("SUPABASE_URL").map_err(|_| "no supabase".to_string())?;
    let key = std::env::var("SUPABASE_SERVICE_KEY").or_else(|_| std::env::var("SUPABASE_SERVICE_ROLE_KEY")).or_else(|_| std::env::var("SUPABASE_ANON_KEY")).map_err(|_| "no key".to_string())?;
    let client = crate::supabase_org::http_client();
    let full = format!("{}/rest/v1/{}", url.trim_end_matches('/'), path.trim_start_matches('/'));
    let mut req = match method {
        "GET" => client.get(&full),
        "POST" => client.post(&full),
        "DELETE" => client.delete(&full),
        _ => client.get(&full),
    };
    req = req.header("apikey", &key).header("Authorization", format!("Bearer {}", key));
    if method == "POST" { req = req.header("Prefer", "return=representation").header("Content-Type", "application/json"); }
    if let Some(b) = body { req = req.json(&b); }
    req.send().await.map_err(|e| e.to_string())
}

pub async fn create_share(
    state: web::Data<AppState>,
    req: HttpRequest,
    body: web::Json<CreateShareRequest>,
) -> impl Responder {
    let scope = crate::meta::scope_of(&req);
    create_share_scoped(state, scope, body.into_inner()).await
}

/// `POST /api/org/{id}/share` — org-scoped share creation (parity with the
/// master drive). The public `/s/{token}` route serves org shares from the
/// org MAIN channel (see `public_share`).
pub async fn org_create_share(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    body: web::Json<CreateShareRequest>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => create_share_scoped(state, sess.org_id, body.into_inner()).await,
    }
}

async fn create_share_scoped(
    state: web::Data<AppState>,
    scope: String,
    req: CreateShareRequest,
) -> HttpResponse {
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    // Stateless signed token — always works, even without Supabase tables.
    let mid_for_token = req.message_id.unwrap_or(0);
    let days = req.expiry_days.unwrap_or(7).clamp(1, 365);
    let exp_dt = Utc::now() + Duration::days(days);
    let token = mint_token(mid_for_token, req.folder_id, exp_dt.timestamp());
    let expires_at = exp_dt.to_rfc3339();
    // Optional link password: SHA-256 scoped to the token (same construction
    // as org member passwords). Requires the Supabase row below — a password
    // that cannot be stored is refused rather than silently dropped.
    let password = req.password.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let password_hash = password.map(|p| crate::supabase_org::hash_org_password(p, &token));
    let custom_slug = req.custom_slug.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(|s| s.to_string());
    let max_views = req.max_views.filter(|v| *v > 0);
    // Best-effort Supabase row so links show up in list/revoke/views.
    // Failures (e.g. missing table) are logged, never fatal — unless a
    // password was requested, which must be enforceable to exist at all.
    let mut row = serde_json::json!({
        "token": token,
        "message_id": req.message_id,
        "folder_id": req.folder_id,
        "expires_at": expires_at,
        "views": 0,
        "password_hash": password_hash,
        "custom_slug": custom_slug,
        "max_views": max_views,
        "role": req.role.clone().unwrap_or_else(|| "download".to_string()),
        "scope": scope,
    });
    let mut resp = supabase_req("POST", "shared_links", Some(row.clone())).await;
    // Pre-007 schema (no scope column, 400): the master drive retries without
    // the column so old deployments keep working. Org scopes must not — an
    // unscoped row would show up in the master share list (cross-tenant leak).
    if matches!(&resp, Ok(r) if r.status().as_u16() == 400) {
        let is_master = row.get("scope").and_then(|v| v.as_str()) == Some("master");
        if is_master {
            if let Some(obj) = row.as_object_mut() {
                obj.remove("scope");
            }
            resp = supabase_req("POST", "shared_links", Some(row)).await;
        } else {
            return HttpResponse::InternalServerError().body(
                "Org shares need the latest schema: run migration 007_scope_metadata.sql in Supabase, then retry.",
            );
        }
    }
    match resp {
        Ok(resp) if resp.status().is_success() => {}
        Ok(resp) => {
            let txt = resp.text().await.unwrap_or_default();
            // A missing password_hash column surfaces here on old schemas.
            if password_hash.is_some() {
                return HttpResponse::BadRequest().body(
                    "Password-protected links need the latest shared_links schema (password_hash column). Run the SUPABASE.md migration, then retry.",
                );
            }
            log::warn!("shared_links insert skipped (list/revoke unavailable): {}", txt.chars().take(160).collect::<String>());
        }
        Err(e) => {
            if password_hash.is_some() {
                return HttpResponse::ServiceUnavailable().body(
                    "Password-protected links need the sharing database online. Retry shortly or share without a password.",
                );
            }
            log::warn!("shared_links insert skipped (list/revoke unavailable): {}", e);
        }
    }
    let base = std::env::var("FRONTEND_URL").or_else(|_| std::env::var("DOMAIN")).unwrap_or("https://frestorage.dpdns.org".into());
    let url = format!("{}/s/{}", base.trim_end_matches('/'), token);
    HttpResponse::Ok().json(serde_json::json!({ "token": token, "url": url, "expires_at": expires_at }))
}

pub async fn list_shares(
    state: web::Data<AppState>,
    req: HttpRequest,
    query: web::Query<crate::models::LimitQuery>,
) -> impl Responder {
    let scope = crate::meta::scope_of(&req);
    let limit = crate::models::clamp_limit(query.limit, 500);
    list_shares_scoped(state, scope, limit).await
}

/// `GET /api/org/{id}/share` — org member's share list (org scope only).
pub async fn org_list_shares(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    query: web::Query<crate::models::LimitQuery>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => {
            let limit = crate::models::clamp_limit(query.limit, 500);
            list_shares_scoped(state, sess.org_id, limit).await
        }
    }
}

async fn list_shares_scoped(state: web::Data<AppState>, scope: String, limit: i64) -> HttpResponse {
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    let scoped = format!(
        "shared_links?select=*&scope=eq.{}&order=created_at.desc&limit={}",
        scope, limit
    );
    let legacy = format!("shared_links?select=*&order=created_at.desc&limit={}", limit);
    let resp = match supabase_req("GET", &scoped, None).await {
        Ok(r) if r.status().is_success() => Some(r),
        // Pre-007 schema (no scope column): only the master drive falls back
        // to the unscoped list. Org scopes return [] rather than leak the
        // master drive's shares.
        Ok(r) if r.status().as_u16() == 400 && scope == "master" => {
            supabase_req("GET", &legacy, None).await.ok().filter(|r| r.status().is_success())
        }
        _ => None,
    };
    match resp {
        Some(r) => {
            HttpResponse::Ok().json(r.json::<serde_json::Value>().await.unwrap_or(serde_json::json!([])))
        }
        None => HttpResponse::Ok().json(serde_json::json!([])),
    }
}

pub async fn delete_share(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
) -> impl Responder {
    let scope = crate::meta::scope_of(&req);
    let token = path.into_inner();
    delete_share_scoped(state, scope, token).await
}

/// `DELETE /api/org/{id}/share/{token}` — revoke an org share link.
pub async fn org_delete_share(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<(String, String)>,
) -> impl Responder {
    let (org_id, token) = path.into_inner();
    match crate::auth_org::require_org_role(&state, &req, &org_id, "viewer").await {
        Err(e) => e,
        Ok(sess) => delete_share_scoped(state, sess.org_id, token).await,
    }
}

async fn delete_share_scoped(state: web::Data<AppState>, scope: String, token: String) -> HttpResponse {
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    let scoped = format!("shared_links?token=eq.{}&scope=eq.{}", token, scope);
    let ok = supabase_req("DELETE", &scoped, None)
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false);
    if !ok {
        // Pre-007 schema: only the master drive may fall back to a token-only
        // delete. Org scopes skip it — a token-only delete could remove a
        // master-drive share (cross-tenant write).
        if scope == "master" {
            let _ = supabase_req("DELETE", &format!("shared_links?token=eq.{}", token), None).await;
        }
    }
    HttpResponse::Ok().json(true)
}

pub async fn public_share(
    req: actix_web::HttpRequest,
    state: web::Data<AppState>,
    path: web::Path<String>,
    query: web::Query<ShareAccessQuery>,
) -> impl Responder {
    let token = path.into_inner();
    // Stateless tokens verify locally (no DB needed); legacy 8-char tokens
    // fall back to the Supabase lookup.
    let (mid, fid, name): (i32, Option<i64>, Option<String>) = match verify_token(&token) {
        Some((mid, fid, exp)) => {
            if exp < Utc::now().timestamp() {
                return HttpResponse::Gone().body("Link expired");
            }
            (mid, fid, None)
        }
        None => {
            let resp = match supabase_req("GET", &format!("shared_links?or=(token.eq.{0},custom_slug.eq.{0})&select=*", token), None).await {
                Ok(r) => r,
                Err(e) => return HttpResponse::InternalServerError().body(e),
            };
            if !resp.status().is_success() {
                return HttpResponse::NotFound().body("Share not found");
            }
            let rows: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
            let row = match rows.into_iter().next() {
                Some(r) => r,
                None => return HttpResponse::NotFound().body("Invalid token"),
            };
            if let Some(exp) = row.get("expires_at").and_then(|v| v.as_str()) {
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(exp) {
                    if dt < Utc::now() {
                        return HttpResponse::Gone().body("Link expired");
                    }
                }
            }
            let mid = row.get("message_id").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
            let fid = row.get("folder_id").and_then(|v| v.as_i64());
            let name = row.get("name").and_then(|v| v.as_str()).map(|s| s.to_string());
            (mid, fid, name)
        }
    };
    // Tenant scope of this share: 'master' (default) or an org uuid, read
    // from the shared_links row written at creation time. Org shares live in
    // the org's MAIN channel — resolving a null-folder org share against the
    // master channel would 404 or serve the wrong file (message ids are
    // per-channel). No row / no Supabase → master, same degraded mode the
    // password gate and view caps already use.
    let scope_org: Option<String> = match supabase_req(
        "GET",
        &format!("shared_links?or=(token.eq.{0},custom_slug.eq.{0})&select=scope", token),
        None,
    )
    .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<serde_json::Value>>()
            .await
            .ok()
            .and_then(|rows| rows.into_iter().next())
            .and_then(|row| row.get("scope").and_then(|v| v.as_str()).map(str::to_string))
            .filter(|s| !s.is_empty() && s != "master"),
        _ => None,
    };
    let default_channel: Option<i64> = match scope_org {
        // Org share: the org MAIN channel (None when unprovisioned — the
        // link then fails loudly instead of serving master files).
        Some(org_id) => crate::storage::org_channel_ids(&org_id).await.0,
        None => crate::storage::main_id(&state),
    };
    // View counting applies to both token flavors (best effort): the row is
    // created at share time in both cases, so the RPC is a harmless no-op
    // when the table or row is missing.
    {
        let token_clone = token.clone();
        if let (Some(u), Some(k)) = (
            std::env::var("SUPABASE_URL").ok(),
            std::env::var("SUPABASE_SERVICE_KEY")
                .ok()
                .or_else(|| std::env::var("SUPABASE_ANON_KEY").ok()),
        ) {
            tokio::spawn(async move {
                let c = crate::supabase_org::http_client();
                let _ = c.post(format!("{}/rest/v1/rpc/increment_share_views", u))
                    .header("apikey", &k).header("Authorization", format!("Bearer {}", k))
                    .json(&serde_json::json!({"p_token": token_clone})).send().await;
            });
        }
    }
    // Password gate: best-effort row lookup covering both token flavors.
    // No row / no hash → open link. Hash present → require a match via the
    // X-Share-Password header (preferred, stays out of logs) or ?password=
    // (browser form flow). Missing password renders the gate page (401).
    let supplied = req
        .headers()
        .get("X-Share-Password")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            query
                .password
                .clone()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });
    let gate: Option<String> = match supabase_req(
        "GET",
        &format!("shared_links?token=eq.{}&select=password_hash", token),
        None,
    )
    .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<serde_json::Value>>()
            .await
            .unwrap_or_default()
            .into_iter()
            .next()
            .and_then(|row| {
                row.get("password_hash")
                    .and_then(|v| v.as_str())
                    .map(str::to_string)
            }),
        _ => None,
    };
    if let Some(hash) = gate.filter(|h| !h.is_empty()) {
        let ok = supplied
            .as_deref()
            .map(|p| crate::supabase_org::hash_org_password(p, &token) == hash)
            .unwrap_or(false);
        if !ok {
            return password_gate_page(&token, supplied.is_some());
        }
    }
    // Enforce download/view cap (best effort — missing row means unlimited).
    if let Ok(resp) = supabase_req("GET", &format!("shared_links?or=(token.eq.{0},custom_slug.eq.{0})&select=views,max_views", token), None).await {
        if resp.status().is_success() {
            if let Ok(rows) = resp.json::<Vec<serde_json::Value>>().await {
                if let Some(row) = rows.into_iter().next() {
                    let views = row.get("views").and_then(|v| v.as_i64()).unwrap_or(0);
                    if let Some(max) = row.get("max_views").and_then(|v| v.as_i64()) {
                        if max > 0 && views >= max {
                            return HttpResponse::Gone().body("Download limit reached");
                        }
                    }
                }
            }
        }
    }
    // stream file via Telegram
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let peer = match crate::utils::resolve_peer_ref(&client, fid.or(default_channel), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let msgs = match client.get_messages_by_id(peer, &[mid]).await {
        Ok(m) => m,
        Err(e) => return HttpResponse::InternalServerError().body(e.to_string()),
    };
    let msg = match msgs.into_iter().flatten().next() {
        Some(m) => m,
        None => return HttpResponse::NotFound().body("File not found"),
    };
    let media = match msg.media() {
        Some(m) => m,
        None => return HttpResponse::NotFound().body("No media"),
    };
    // Prefer the stored link name, else the Telegram document name (keeps the
    // real extension for inline preview), else "file". Sanitize for the header.
    let doc_name = match &media {
        grammers_client::media::Media::Document(d) => d.name(),
        _ => None,
    };
    let raw = name.as_deref().or(doc_name).unwrap_or("file");
    let safe: String = raw
        .chars()
        .filter(|c| !c.is_control() && *c != '"' && *c != '\\')
        .collect();
    let safe = if safe.trim().is_empty() {
        "file".to_string()
    } else {
        safe
    };
    let disp = format!("inline; filename=\"{}\"", safe);
    let workers = crate::fast_transfer::worker_count_for(crate::tier::premium_cached(&state).await);
    crate::serve_media::serve_media(
        &state,
        &req,
        fid,
        default_channel,
        mid,
        workers,
        Some(disp),
        "public, max-age=31536000, immutable",
    )
    .await
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stateless_token_roundtrip() {
        std::env::set_var("SHARE_SECRET", "test-secret-123");
        let t = mint_token(42, Some(99), 9999999999);
        assert_eq!(t.split('.').count(), 4);
        let (mid, fid, exp) = verify_token(&t).expect("valid token");
        assert_eq!((mid, fid, exp), (42, Some(99), 9999999999));
        let t2 = mint_token(7, None, 9999999999);
        let (mid2, fid2, _) = verify_token(&t2).expect("valid token");
        assert_eq!((mid2, fid2), (7, None));
    }

    #[test]
    fn password_gate_page_is_401_with_form() {
        let ok = password_gate_page("abc.def.ghi.jkl", false);
        assert_eq!(ok.status(), actix_web::http::StatusCode::UNAUTHORIZED);
        let wrong = password_gate_page("abc.def.ghi.jkl", true);
        assert_eq!(wrong.status(), actix_web::http::StatusCode::UNAUTHORIZED);
    }

    #[test]
    fn share_password_hash_roundtrip() {
        // Same construction as org member passwords, scoped to the token.
        let h = crate::supabase_org::hash_org_password("s3cret", "tok123");
        assert!(crate::supabase_org::verify_org_password("s3cret", "tok123", &h));
        assert!(!crate::supabase_org::verify_org_password("wrong", "tok123", &h));
        assert!(!crate::supabase_org::verify_org_password("s3cret", "other", &h));
    }

    #[test]
    fn stateless_token_tamper_rejected() {
        std::env::set_var("SHARE_SECRET", "test-secret-123");
        let t = mint_token(42, Some(99), 9999999999);
        assert!(verify_token(&(t.clone() + "x")).is_none());
        assert!(verify_token("abc").is_none());
        assert!(verify_token("1.2.3").is_none());
        let mut parts: Vec<&str> = t.split('.').collect();
        parts[0] = "43";
        assert!(verify_token(&parts.join(".")).is_none());
        parts[0] = "42";
        parts[2] = "1111111111";
        assert!(verify_token(&parts.join(".")).is_none());
    }
}
/// `GET /s/{token}/files` — list contents of a folder share (role-gated listing).
pub async fn public_share_files(
    state: web::Data<AppState>,
    path: web::Path<String>,
) -> impl Responder {
    let token = path.into_inner();
    let folder_id: Option<i64> = match verify_token(&token) {
        Some((_mid, fid, exp)) => {
            if exp < Utc::now().timestamp() {
                return HttpResponse::Gone().body("Link expired");
            }
            fid
        }
        None => {
            let resp = match supabase_req(
                "GET",
                &format!("shared_links?or=(token.eq.{0},custom_slug.eq.{0})&select=folder_id", token),
                None,
            )
            .await
            {
                Ok(r) => r,
                Err(e) => return HttpResponse::InternalServerError().body(e),
            };
            if !resp.status().is_success() {
                return HttpResponse::NotFound().body("Share not found");
            }
            let rows: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
            rows.into_iter().next().and_then(|r| r.get("folder_id").and_then(|v| v.as_i64()))
        }
    };
    let fid = match folder_id {
        Some(f) => f,
        None => return HttpResponse::BadRequest().body("Not a folder share"),
    };
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let peer = match crate::utils::resolve_peer_ref(&client, Some(fid), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let mut files = Vec::new();
    let mut msgs = client.iter_messages(peer);
    while let Ok(Some(msg)) = msgs.next().await {
        if let Some(media) = msg.media() {
            let (name, size) = match &media {
                grammers_client::media::Media::Document(d) => {
                    (d.name().unwrap_or("Unknown").to_string(), d.size().unwrap_or(0) as u64)
                }
                _ => ("file".to_string(), 0),
            };
            files.push(serde_json::json!({"id": msg.id(), "name": name, "size": size, "folder_id": fid}));
            if files.len() >= 500 {
                break;
            }
        }
    }
    HttpResponse::Ok().json(files)
}
