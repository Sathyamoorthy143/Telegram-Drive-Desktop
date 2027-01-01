//! Device sessions: multiple concurrent, individually revocable logins.
//!
//! Each signed-in device (web, desktop, mobile) receives its own opaque token.
//! Only `sha256(token)` is stored, in the Supabase `device_sessions` table
//! (migration `005_device_sessions.sql`). The table is tiny (a few hundred
//! bytes per device) and survives Render restarts/sleep, so every device stays
//! logged in and "sign out this device" works from anywhere.
//!
//! - Master devices: `Authorization: Bearer <token>`, scope `master`.
//! - Org members:    `X-Org-Token: <token>` (existing header), scope = org id.
//!
//! When Supabase is not configured or unreachable the legacy behaviour is
//! preserved (in-memory org sessions + implicit Telegram master session).

use actix_web::body::MessageBody;
use actix_web::dev::{ServiceRequest, ServiceResponse};
use actix_web::middleware::Next;
use actix_web::{web, HttpMessage, HttpRequest, HttpResponse, Responder};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::AppState;

pub const MASTER_SCOPE: &str = "master";
pub const MASTER_SUBJECT: &str = "master";
pub const ORG_SUBJECT: &str = "org_member";
pub const DEFAULT_SESSION_TTL_SECS: i64 = 30 * 24 * 3600;
/// Org member roles are re-read from the DB at most this often per session.
pub const ROLE_RECHECK_SECS: i64 = 5 * 60;
/// `last_seen_at` is written at most this often per session.
pub const TOUCH_EVERY_SECS: i64 = 5 * 60;

// ───────────────────────────── config / http ─────────────────────────────

/// Supabase REST credentials (service role). `None` when not configured.
pub fn supabase() -> Option<(String, String)> {
    let url = std::env::var("SUPABASE_URL").ok()?;
    let key = std::env::var("SUPABASE_SERVICE_KEY")
        .or_else(|_| std::env::var("SUPABASE_SERVICE_ROLE_KEY"))
        .or_else(|_| std::env::var("SUPABASE_ANON_KEY"))
        .ok()?;
    if url.trim().is_empty() || key.trim().is_empty() {
        return None;
    }
    Some((url.trim_end_matches('/').to_string(), key))
}

pub fn is_configured() -> bool {
    supabase().is_some()
}

async fn rest(
    method: &str,
    path: &str,
    body: Option<serde_json::Value>,
    prefer: Option<&str>,
) -> Result<reqwest::Response, String> {
    let (url, key) = supabase().ok_or_else(|| "supabase not configured".to_string())?;
    let client = crate::supabase_org::http_client();
    let full = format!("{}/rest/v1/{}", url, path.trim_start_matches('/'));
    let mut req = match method {
        "POST" => client.post(&full),
        "PATCH" => client.patch(&full),
        "DELETE" => client.delete(&full),
        _ => client.get(&full),
    };
    req = req
        .header("apikey", &key)
        .header("Authorization", format!("Bearer {}", key));
    if method == "POST" || method == "PATCH" {
        req = req.header("Content-Type", "application/json");
        if let Some(p) = prefer {
            req = req.header("Prefer", p);
        }
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    req.send().await.map_err(|e| e.to_string())
}

// ───────────────────────────── time helpers ─────────────────────────────

pub fn ts_to_unix(s: &str) -> i64 {
    DateTime::parse_from_rfc3339(s).map(|d| d.timestamp()).unwrap_or(0)
}

pub fn unix_to_ts(t: i64) -> String {
    DateTime::<Utc>::from_timestamp(t, 0)
        .unwrap_or_else(Utc::now)
        .to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub fn now_unix() -> i64 {
    Utc::now().timestamp()
}

pub fn session_ttl_secs() -> i64 {
    std::env::var("DEVICE_SESSION_TTL_SECS")
        .ok()
        .and_then(|s| s.trim().parse::<i64>().ok())
        .filter(|n| *n >= 3600)
        .unwrap_or(DEFAULT_SESSION_TTL_SECS)
}

// ───────────────────────────── tokens / hashing ─────────────────────────────

/// sha256 hex of a raw token. Only this hash is ever stored.
pub fn hash_token(token: &str) -> String {
    let mut h = Sha256::new();
    h.update(token.as_bytes());
    format!("{:x}", h.finalize())
}

/// Opaque 256-bit random token as 64 lowercase hex chars.
pub fn generate_token() -> String {
    use rand::RngCore;
    let mut buf = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

// ───────────────────────────── session model ─────────────────────────────

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DeviceSession {
    pub id: String,
    /// `master` or the organization UUID.
    pub scope: String,
    /// `master` | `org_member`
    pub subject_type: String,
    pub subject_id: Option<String>,
    pub role: Option<String>,
    pub username: Option<String>,
    pub device_name: Option<String>,
    pub platform: Option<String>,
    pub created_at: Option<String>,
    pub last_seen_at: Option<String>,
    pub expires_at: Option<String>,
    pub revoked_at: Option<String>,
    #[serde(default, skip_serializing)]
    pub token_hash: Option<String>,
}

impl DeviceSession {
    pub fn subject(&self) -> String {
        self.subject_id.clone().unwrap_or_default()
    }
    pub fn role_or(&self, fallback: &str) -> String {
        self.role.clone().filter(|r| !r.is_empty()).unwrap_or_else(|| fallback.to_string())
    }
    pub fn is_master(&self) -> bool {
        self.subject_type == MASTER_SUBJECT
    }
    /// A session is live when it is not revoked and not expired.
    pub fn is_live(&self) -> bool {
        if self.revoked_at.is_some() {
            return false;
        }
        match &self.expires_at {
            Some(e) => ts_to_unix(e) > now_unix(),
            None => false,
        }
    }
    pub fn last_seen_unix(&self) -> i64 {
        self.last_seen_at.as_deref().map(ts_to_unix).unwrap_or(0)
    }
}

/// Sanitized view returned by `/api/auth/devices` (never includes hashes).
#[derive(Serialize, Clone, Debug)]
pub struct DeviceView {
    pub id: String,
    pub scope: String,
    pub subject_type: String,
    pub subject_id: String,
    pub role: String,
    pub username: String,
    pub device_name: String,
    pub platform: String,
    pub created_at: Option<String>,
    pub last_seen_at: Option<String>,
    pub expires_at: Option<String>,
    pub revoked: bool,
    pub current: bool,
}

impl DeviceView {
    fn from_session(s: &DeviceSession, current_id: &str) -> Self {
        Self {
            id: s.id.clone(),
            scope: s.scope.clone(),
            subject_type: s.subject_type.clone(),
            subject_id: s.subject(),
            role: s.role.clone().unwrap_or_default(),
            username: s.username.clone().unwrap_or_default(),
            device_name: s.device_name.clone().filter(|d| !d.is_empty()).unwrap_or_else(|| "Unknown device".into()),
            platform: s.platform.clone().filter(|p| !p.is_empty()).unwrap_or_else(|| "web".into()),
            created_at: s.created_at.clone(),
            last_seen_at: s.last_seen_at.clone(),
            expires_at: s.expires_at.clone(),
            revoked: s.revoked_at.is_some(),
            current: s.id == current_id,
        }
    }
}

// ───────────────────────────── DB operations ─────────────────────────────

/// Issue and persist a new device session. Returns `(raw_token, session)`.
/// `Err` when Supabase is not configured or the insert failed.
#[allow(clippy::too_many_arguments)]
pub async fn issue_session(
    scope: &str,
    subject_type: &str,
    subject_id: &str,
    role: &str,
    username: &str,
    device_name: &str,
    platform: &str,
) -> Result<(String, DeviceSession), String> {
    if !is_configured() {
        return Err("supabase not configured".into());
    }
    let token = generate_token();
    let token_hash = hash_token(&token);
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_unix();
    let expires = now + session_ttl_secs();
    let now_s = unix_to_ts(now);
    let exp_s = unix_to_ts(expires);

    let subject_id_val = if subject_id.trim().is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::Value::String(subject_id.to_string())
    };
    let role_val = if role.trim().is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::Value::String(role.to_string())
    };

    let row = serde_json::json!({
        "id": id,
        "token_hash": token_hash,
        "scope": scope,
        "subject_type": subject_type,
        "subject_id": subject_id_val,
        "role": role_val,
        "username": username,
        "device_name": device_name,
        "platform": platform,
        "created_at": now_s,
        "last_seen_at": now_s,
        "expires_at": exp_s,
        "revoked_at": serde_json::Value::Null,
    });

    let resp = rest("POST", "device_sessions", Some(row), None).await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("device_sessions insert failed ({}): {}", status, txt.chars().take(200).collect::<String>()));
    }

    Ok((
        token,
        DeviceSession {
            id,
            scope: scope.to_string(),
            subject_type: subject_type.to_string(),
            subject_id: Some(subject_id.to_string()).filter(|s| !s.is_empty()),
            role: Some(role.to_string()).filter(|s| !s.is_empty()),
            username: Some(username.to_string()),
            device_name: Some(device_name.to_string()),
            platform: Some(platform.to_string()),
            created_at: Some(now_s.clone()),
            last_seen_at: Some(now_s),
            expires_at: Some(exp_s),
            revoked_at: None,
            token_hash: None,
        },
    ))
}

async fn find_by_token_hash(hash: &str) -> Result<Option<DeviceSession>, String> {
    let path = format!("device_sessions?token_hash=eq.{}&select=*&limit=1", hash);
    let resp = rest("GET", &path, None, None).await?;
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("device_sessions lookup failed: {}", txt.chars().take(200).collect::<String>()));
    }
    let rows: Vec<DeviceSession> = resp.json().await.map_err(|e| e.to_string())?;
    Ok(rows.into_iter().next())
}

async fn find_by_id(id: &str) -> Result<Option<DeviceSession>, String> {
    let path = format!("device_sessions?id=eq.{}&select=*&limit=1", id);
    let resp = rest("GET", &path, None, None).await?;
    if !resp.status().is_success() {
        return Ok(None);
    }
    let rows: Vec<DeviceSession> = resp.json().await.unwrap_or_default();
    Ok(rows.into_iter().next())
}

async fn list_rows(
    scope: &str,
    subject_type: &str,
    subject_id: &str,
) -> Result<Vec<DeviceSession>, String> {
    // Master sessions are stored with `subject_id = NULL` (Postgres rejects
    // empty strings for uuid columns), so match NULL explicitly.
    let subject_filter = if subject_id.trim().is_empty() {
        "subject_id=is.null".to_string()
    } else {
        format!("subject_id=eq.{}", subject_id)
    };
    let path = format!(
        "device_sessions?scope=eq.{}&subject_type=eq.{}&{}&select=*&order=created_at.desc&limit=100",
        scope, subject_type, subject_filter
    );
    let resp = rest("GET", &path, None, None).await?;
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("device_sessions list failed: {}", txt.chars().take(200).collect::<String>()));
    }
    Ok(resp.json().await.unwrap_or_default())
}

async fn touch(id: &str, now: i64) -> Result<(), String> {
    let body = serde_json::json!({ "last_seen_at": unix_to_ts(now) });
    let path = format!("device_sessions?id=eq.{}", id);
    let resp = rest("PATCH", &path, Some(body), None).await?;
    if !resp.status().is_success() {
        return Err("touch failed".into());
    }
    Ok(())
}

async fn set_role(id: &str, role: &str) -> Result<(), String> {
    let body = serde_json::json!({ "role": role });
    let path = format!("device_sessions?id=eq.{}", id);
    let resp = rest("PATCH", &path, Some(body), None).await?;
    if !resp.status().is_success() {
        return Err("role update failed".into());
    }
    Ok(())
}

/// Revoke one session by primary key. Returns true when the PATCH succeeded.
pub async fn revoke_by_id(id: &str) -> Result<bool, String> {
    let body = serde_json::json!({ "revoked_at": unix_to_ts(now_unix()) });
    let path = format!("device_sessions?id=eq.{}&revoked_at=is.null", id);
    let resp = rest("PATCH", &path, Some(body), Some("return=representation")).await?;
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("revoke failed: {}", txt.chars().take(200).collect::<String>()));
    }
    let rows: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    Ok(!rows.is_empty())
}

/// Revoke the session that owns `token` (if any). Used by org logout.
pub async fn revoke_by_token(token: &str) -> Result<bool, String> {
    if !is_configured() {
        return Ok(false);
    }
    match lookup_token(token).await? {
        Some(sess) => revoke_by_id(&sess.id).await,
        None => Ok(false),
    }
}

/// Revoke every live session for a subject. When `except_id` is set that
/// device is kept signed in (used by "sign out other devices").
pub async fn revoke_all_for_subject(
    scope: &str,
    subject_type: &str,
    subject_id: &str,
    except_id: Option<&str>,
) -> Result<usize, String> {
    let subject_filter = if subject_id.trim().is_empty() {
        "subject_id=is.null".to_string()
    } else {
        format!("subject_id=eq.{}", subject_id)
    };
    let mut path = format!(
        "device_sessions?scope=eq.{}&subject_type=eq.{}&{}&revoked_at=is.null",
        scope, subject_type, subject_filter
    );
    if let Some(keep) = except_id {
        path.push_str(&format!("&id=neq.{}", keep));
    }
    let body = serde_json::json!({ "revoked_at": unix_to_ts(now_unix()) });
    let resp = rest("PATCH", &path, Some(body), Some("return=representation")).await?;
    if !resp.status().is_success() {
        let txt = resp.text().await.unwrap_or_default();
        return Err(format!("revoke-all failed: {}", txt.chars().take(200).collect::<String>()));
    }
    let rows: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    Ok(rows.len())
}

/// Delete sessions that expired or were revoked more than 30 days ago, and
/// return how many rows were removed. Called by the retention worker.
pub async fn prune_old() -> Result<(), String> {
    if !is_configured() {
        return Ok(());
    }
    let cutoff = unix_to_ts(now_unix() - 30 * 24 * 3600);
    let _ = rest(
        "DELETE",
        &format!("device_sessions?expires_at=lt.{}", cutoff),
        None,
        None,
    )
    .await?;
    let _ = rest(
        "DELETE",
        &format!("device_sessions?revoked_at=lt.{}", cutoff),
        None,
        None,
    )
    .await?;
    Ok(())
}

/// Daily retention loop for `device_sessions` (free-tier row budget, see
/// docs/FREE_TIER_BUDGET.md): prune expired/revoked rows older than 30 days.
/// Runs once immediately at startup, then every 24h. Self-healing — a failed
/// pass is logged and retried on the next tick.
pub async fn retention_worker() {
    let mut ticker = tokio::time::interval(std::time::Duration::from_secs(24 * 3600));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        ticker.tick().await;
        if !is_configured() {
            continue;
        }
        match prune_old().await {
            Ok(()) => log::debug!("device_sessions retention pass complete"),
            Err(e) => log::warn!("device_sessions retention pass failed: {}", e),
        }
    }
}

// ───────────────────────────── request resolution ─────────────────────────────

/// Raw token presented by a client: `X-Org-Token` first, then
/// `Authorization: Bearer <token>`.
pub fn presented_token(req: &HttpRequest) -> Option<String> {
    if let Some(v) = req.headers().get("x-org-token") {
        if let Ok(s) = v.to_str() {
            let t = s.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    if let Some(v) = req.headers().get(actix_web::http::header::AUTHORIZATION) {
        if let Ok(s) = v.to_str() {
            let s = s.trim();
            let candidate = s
                .strip_prefix("Bearer ")
                .or_else(|| s.strip_prefix("bearer "))
                .map(|t| t.trim())
                .unwrap_or("");
            if !candidate.is_empty() {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

/// True for tokens shaped like DB device tokens: 64 hex chars (optionally
/// prefixed with `org_` for legacy Bearer callers).
pub fn looks_like_device_token(token: &str) -> bool {
    let t = token.strip_prefix("org_").unwrap_or(token);
    t.len() == 64 && t.chars().all(|c| c.is_ascii_hexdigit())
}

/// Outcome of authenticating a request's presented token.
pub enum TokenState {
    /// No token was presented.
    None,
    /// A live device session was found.
    Valid(DeviceSession),
    /// A token was presented but is revoked/expired/unknown (or DB error).
    Invalid,
}

/// Look up a raw token in `device_sessions`. Tries the token as-is and, for
/// legacy `Bearer org_<token>` callers, also the stripped variant.
async fn lookup_token(token: &str) -> Result<Option<DeviceSession>, String> {
    if let Some(sess) = find_by_token_hash(&hash_token(token)).await? {
        return Ok(Some(sess));
    }
    if let Some(stripped) = token.strip_prefix("org_") {
        if !stripped.is_empty() {
            if let Some(sess) = find_by_token_hash(&hash_token(stripped)).await? {
                return Ok(Some(sess));
            }
        }
    }
    Ok(None)
}

/// Resolve the device session for a request and lazily maintain it (touch
/// `last_seen_at`, refresh org role, reject removed members).
pub async fn identity_from_request(req: &HttpRequest) -> TokenState {
    let Some(raw) = presented_token(req) else {
        return TokenState::None;
    };
    if !is_configured() {
        // No DB → this may be a legacy in-memory org token; let the legacy
        // path handle it.
        return TokenState::None;
    }
    let mut sess = match lookup_token(&raw).await {
        Ok(Some(s)) => s,
        // Only tokens in the device-token format (64 hex chars, optionally
        // `org_`-prefixed legacy bearer) can be "unknown device sessions".
        // Other shapes (UUID legacy in-memory org tokens) fall through to the
        // legacy resolver instead of being rejected here.
        Ok(None) => {
            return if looks_like_device_token(&raw) {
                TokenState::Invalid
            } else {
                TokenState::None
            }
        }
        Err(e) => {
            // Fail open to legacy auth on transient DB errors so a Supabase
            // blip does not sign every device out.
            log::warn!("device session lookup failed (falling back): {}", e);
            return TokenState::None;
        }
    };
    if !sess.is_live() {
        return TokenState::Invalid;
    }
    let now = now_unix();

    // Refresh org member role/revocation at most every ROLE_RECHECK_SECS.
    if sess.subject_type == ORG_SUBJECT {
        let last_checked = sess.last_seen_unix(); // updated below only when stale
        let _ = last_checked; // role recheck is time-boxed by `last_seen` touch
        if let Err(e) = refresh_member_session(&mut sess, now).await {
            log::warn!("role refresh failed (fail-open): {}", e);
        }
        // A removed member's sessions are revoked inside the refresh; reject
        // the current request immediately.
        if !sess.is_live() {
            return TokenState::Invalid;
        }
    }

    // Touch last_seen_at lazily.
    if now - sess.last_seen_unix() >= TOUCH_EVERY_SECS {
        if touch(&sess.id, now).await.is_ok() {
            sess.last_seen_at = Some(unix_to_ts(now));
        }
    }
    TokenState::Valid(sess)
}

/// Re-read an org member's role. A vanished member session is revoked; a
/// changed role is persisted on the session. Errors are returned for logging
/// and otherwise leave the session untouched (fail-open on DB blips).
///
/// Role checks are naturally amortized: they piggyback on the lazy touch
/// window, so a token is re-validated at most once every ROLE_RECHECK_SECS.
async fn refresh_member_session(sess: &mut DeviceSession, now: i64) -> Result<(), String> {
    if now - sess.last_seen_unix() < ROLE_RECHECK_SECS {
        return Ok(());
    }
    let (url, key) = match supabase() {
        Some(c) => c,
        None => return Ok(()),
    };
    let subject = sess.subject();
    if subject.trim().is_empty() {
        return Ok(());
    }
    let client = crate::supabase_org::http_client();
    let full = format!(
        "{}/rest/v1/org_members?id=eq.{}&select=id,role&limit=1",
        url, subject
    );
    let resp = client
        .get(&full)
        .header("apikey", &key)
        .header("Authorization", format!("Bearer {}", key))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Ok(());
    }
    let rows: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    let Some(row) = rows.first() else {
        // Member was removed — revoke this device and every sibling session.
        let _ = revoke_by_id(&sess.id).await;
        let _ = revoke_all_for_subject(&sess.scope, ORG_SUBJECT, &subject, None).await;
        sess.revoked_at = Some(unix_to_ts(now));
        return Ok(());
    };
    let live_role = row.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !live_role.is_empty() && sess.role.as_deref() != Some(live_role.as_str()) {
        let _ = set_role(&sess.id, &live_role).await;
        sess.role = Some(live_role);
    }
    Ok(())
}

/// True when `STRICT_DEVICE_AUTH=true`: every non-public `/api/*` route
/// requires a valid device session.
pub fn strict_device_auth() -> bool {
    matches!(
        std::env::var("STRICT_DEVICE_AUTH").ok().as_deref().map(|s| s.trim().to_ascii_lowercase()).as_deref(),
        Some("true") | Some("1") | Some("yes")
    )
}

/// Public routes that never require a device session, even in strict mode.
pub fn is_public_api_path(path: &str) -> bool {
    let p = path.trim_end_matches('/');
    if matches!(
        p,
        "/api/health"
            | "/api/version"
            | "/api/schema/check"
            | "/api/suggestions"
            | "/api/metrics"
            | "/api/connect"
            | "/api/check-connection"
            | "/api/auth/request-code"
            | "/api/auth/sign-in"
            | "/api/auth/check-password"
            | "/api/auth/user-info"
            | "/api/auth/logout"
            | "/api/auth/session"
            | "/api/auth/logout-device"
            | "/api/auth/devices"
            | "/api/auth/logout-all"
            | "/api/events"
            | "/api/settings"
            | "/api/orgs/resolve"
            | "/api/current-org"
            | "/api/debug/upload-probe"
    ) {
        return true;
    }
    // Org login/me/logout self-validate and must work before a session exists.
    if p.starts_with("/api/org/") && (p.ends_with("/login") || p.ends_with("/me") || p.ends_with("/logout")) {
        return true;
    }
    // Public share routes and share-token image endpoints are unauthenticated
    // by design (the signed token is the credential).
    p.starts_with("/s/") || p.starts_with("/share/")
}

/// Actix middleware enforcing device sessions.
///
/// - A valid session is inserted into request extensions and the request
///   proceeds.
/// - A presented-but-invalid/revoked token is always rejected with 401.
/// - No token: allowed in compatibility mode (default) so older clients keep
///   working; rejected with 401 when `STRICT_DEVICE_AUTH=true`.
pub async fn device_auth_middleware(
    req: ServiceRequest,
    next: Next<impl MessageBody>,
) -> Result<ServiceResponse<impl MessageBody>, actix_web::Error> {
    use actix_web::http::Method;

    let path = req.path().to_string();
    if req.method() == Method::OPTIONS
        || !path.starts_with("/api/")
        || is_public_api_path(&path)
    {
        return next.call(req).await;
    }

    // Clone what we need for the DB lookup before consuming the request.
    // Drop the clone before calling next so the request's Rc has a single
    // owner (otherwise match_info_mut panics on the cloned Rc).
    let token_state = {
        let http_req = req.request().clone();
        identity_from_request(&http_req).await
    };
    match token_state {
        TokenState::Valid(sess) => {
            req.extensions_mut().insert(sess);
            next.call(req).await
        }
        TokenState::Invalid => Err(actix_web::error::ErrorUnauthorized(
            "device session revoked or expired",
        )),
        TokenState::None => {
            if strict_device_auth() {
                Err(actix_web::error::ErrorUnauthorized(
                    "device session required (sign in on this device)",
                ))
            } else {
                next.call(req).await
            }
        }
    }
}

/// Read the device session inserted by the middleware, if any.
pub fn session_from_extensions(req: &HttpRequest) -> Option<DeviceSession> {
    req.extensions().get::<DeviceSession>().cloned()
}

// ───────────────────────────── HTTP handlers ─────────────────────────────

fn identity_error(resp: HttpResponse, label: &str) -> HttpResponse {
    let _ = label;
    resp
}

/// `GET /api/auth/session` — who is this device?
pub async fn session_info(req: HttpRequest) -> impl Responder {
    match identity_from_request(&req).await {
        TokenState::Valid(s) => HttpResponse::Ok().json(serde_json::json!({
            "authenticated": true,
            "kind": s.subject_type,
            "scope": s.scope,
            "role": s.role.clone().unwrap_or_default(),
            "username": s.username.clone().unwrap_or_default(),
            "member_id": s.subject(),
            "device_id": s.id,
            "device_name": s.device_name.clone().unwrap_or_default(),
            "platform": s.platform.clone().unwrap_or_default(),
        })),
        TokenState::None => HttpResponse::Ok().json(serde_json::json!({
            "authenticated": false,
        })),
        TokenState::Invalid => HttpResponse::Unauthorized()
            .json(serde_json::json!({ "authenticated": false, "error": "device session revoked or expired" })),
    }
}

/// `GET /api/auth/devices` — list devices signed in as the caller's subject.
pub async fn list_devices(req: HttpRequest) -> impl Responder {
    let me = match resolve_required(&req).await {
        Ok(s) => s,
        Err(e) => return identity_error(e, "list_devices"),
    };
    match list_rows(&me.scope, &me.subject_type, &me.subject()).await {
        Ok(rows) => {
            let views: Vec<DeviceView> = rows.iter().map(|s| DeviceView::from_session(s, &me.id)).collect();
            HttpResponse::Ok().json(views)
        }
        Err(e) => HttpResponse::InternalServerError().body(e),
    }
}

async fn resolve_required(req: &HttpRequest) -> Result<DeviceSession, HttpResponse> {
    match identity_from_request(req).await {
        TokenState::Valid(s) => Ok(s),
        TokenState::None => Err(HttpResponse::Unauthorized().body("Authentication required")),
        TokenState::Invalid => Err(HttpResponse::Unauthorized().body("device session revoked or expired")),
    }
}

fn valid_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn same_subject(a: &DeviceSession, b: &DeviceSession) -> bool {
    a.scope == b.scope && a.subject_type == b.subject_type && a.subject() == b.subject()
}

/// `DELETE /api/auth/devices/{id}` — revoke one of the caller's devices.
pub async fn revoke_device(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
) -> impl Responder {
    let me = match resolve_required(&req).await {
        Ok(s) => s,
        Err(e) => return e,
    };
    let id = path.into_inner();
    if !valid_session_id(&id) {
        return HttpResponse::BadRequest().body("invalid device id");
    }
    let target = match find_by_id(&id).await {
        Ok(Some(t)) => t,
        Ok(None) => return HttpResponse::NotFound().body("device not found"),
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    if !same_subject(&me, &target) {
        return HttpResponse::Forbidden().body("device belongs to another account");
    }
    match revoke_by_id(&id).await {
        Ok(_) => {
            crate::events::publish(
                &state,
                "session.revoked",
                Some(&me.scope),
                serde_json::json!({ "device_id": id }),
            );
            HttpResponse::Ok().json(serde_json::json!({ "ok": true, "device_id": id }))
        }
        Err(e) => HttpResponse::InternalServerError().body(e),
    }
}

/// `POST /api/auth/logout-device` — revoke only the token presented here.
pub async fn logout_device(state: web::Data<AppState>, req: HttpRequest) -> impl Responder {
    let me = match resolve_required(&req).await {
        Ok(s) => s,
        Err(e) => return e,
    };
    match revoke_by_id(&me.id).await {
        Ok(_) => {
            crate::events::publish(
                &state,
                "session.revoked",
                Some(&me.scope),
                serde_json::json!({ "device_id": me.id }),
            );
            HttpResponse::Ok().json(serde_json::json!({ "ok": true }))
        }
        Err(e) => HttpResponse::InternalServerError().body(e),
    }
}

#[derive(Deserialize)]
pub struct LogoutAllQuery {
    /// When true (default) the calling device stays signed in.
    pub keep_current: Option<bool>,
}

/// `POST /api/auth/logout-all` — revoke every other device of this account.
pub async fn logout_all_devices(
    state: web::Data<AppState>,
    req: HttpRequest,
    q: web::Query<LogoutAllQuery>,
) -> impl Responder {
    let me = match resolve_required(&req).await {
        Ok(s) => s,
        Err(e) => return e,
    };
    let keep = q.keep_current.unwrap_or(true);
    let except = if keep { Some(me.id.as_str()) } else { None };
    match revoke_all_for_subject(&me.scope, &me.subject_type, &me.subject(), except).await {
        Ok(n) => {
            crate::events::publish(
                &state,
                "session.revoked",
                Some(&me.scope),
                serde_json::json!({ "all": true, "keep_current": keep }),
            );
            HttpResponse::Ok().json(serde_json::json!({ "ok": true, "revoked": n }))
        }
        Err(e) => HttpResponse::InternalServerError().body(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sess(scope: &str, subject_type: &str, subject_id: &str, role: &str) -> DeviceSession {
        let now = now_unix();
        DeviceSession {
            id: "d1".into(),
            scope: scope.into(),
            subject_type: subject_type.into(),
            subject_id: if subject_id.is_empty() { None } else { Some(subject_id.into()) },
            role: Some(role.into()),
            username: Some("u".into()),
            device_name: Some("dev".into()),
            platform: Some("web".into()),
            created_at: Some(unix_to_ts(now)),
            last_seen_at: Some(unix_to_ts(now)),
            expires_at: Some(unix_to_ts(now + 3600)),
            revoked_at: None,
            token_hash: None,
        }
    }

    #[test]
    fn token_hash_is_stable_hex() {
        let h = hash_token("abc");
        assert_eq!(h.len(), 64);
        assert_eq!(h, hash_token("abc"));
        assert_ne!(h, hash_token("abd"));
        assert!(h.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn generated_tokens_are_64_hex_and_unique() {
        let a = generate_token();
        let b = generate_token();
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn live_session_checks_expiry_and_revocation() {
        let now = now_unix();
        let mut s = sess("master", MASTER_SUBJECT, "", "owner");
        assert!(s.is_live());
        s.expires_at = Some(unix_to_ts(now - 10));
        assert!(!s.is_live(), "expired session must be dead");
        let mut r = sess("master", MASTER_SUBJECT, "", "owner");
        r.revoked_at = Some(unix_to_ts(now));
        assert!(!r.is_live(), "revoked session must be dead");
        let mut none = sess("master", MASTER_SUBJECT, "", "owner");
        none.expires_at = None;
        assert!(!none.is_live());
    }

    #[test]
    fn ttl_defaults_and_floor() {
        std::env::remove_var("DEVICE_SESSION_TTL_SECS");
        assert_eq!(session_ttl_secs(), DEFAULT_SESSION_TTL_SECS);
        std::env::set_var("DEVICE_SESSION_TTL_SECS", "60");
        assert_eq!(session_ttl_secs(), DEFAULT_SESSION_TTL_SECS, "below 1h rejected");
        std::env::set_var("DEVICE_SESSION_TTL_SECS", "7200");
        assert_eq!(session_ttl_secs(), 7200);
        std::env::remove_var("DEVICE_SESSION_TTL_SECS");
    }

    #[test]
    fn timestamp_roundtrip() {
        let t = 1_800_000_000;
        assert_eq!(ts_to_unix(&unix_to_ts(t)), t);
        assert_eq!(ts_to_unix("not-a-date"), 0);
    }

    #[test]
    fn device_view_never_exposes_token_hash() {
        let mut s = sess("master", MASTER_SUBJECT, "", "owner");
        s.token_hash = Some("secret-hash".into());
        let v = DeviceView::from_session(&s, "d1");
        let json = serde_json::to_string(&v).unwrap();
        assert!(!json.contains("secret-hash"));
        assert!(json.contains("\"current\":true"));
    }

    #[test]
    fn same_subject_requires_scope_type_and_id() {
        let a = sess("org-1", ORG_SUBJECT, "m1", "editor");
        let b = sess("org-1", ORG_SUBJECT, "m1", "admin");
        let c = sess("org-2", ORG_SUBJECT, "m1", "editor");
        let d = sess("org-1", ORG_SUBJECT, "m2", "editor");
        assert!(same_subject(&a, &b));
        assert!(!same_subject(&a, &c));
        assert!(!same_subject(&a, &d));
    }

    #[test]
    fn session_ids_are_validated() {
        assert!(valid_session_id("8b4a2b3c-1234-4abc-9def-0123456789ab"));
        assert!(!valid_session_id(""));
        assert!(!valid_session_id("../../etc"));
        assert!(!valid_session_id(&"a".repeat(65)));
    }

    #[test]
    fn public_paths_are_exempt_but_data_routes_are_not() {
        for p in [
            "/api/health",
            "/api/version",
            "/api/auth/request-code",
            "/api/auth/session",
            "/api/events",
            "/api/orgs/resolve",
            "/api/org/abc/login",
            "/api/org/abc/me",
            "/api/settings",
            "/s/token123",
        ] {
            assert!(is_public_api_path(p), "{p} should be public");
        }
        for p in [
            "/api/files",
            "/api/files/upload",
            "/api/trash",
            "/api/org/abc/files",
            "/api/org/abc/members",
            "/api/admin/organizations",
            "/api/share",
            "/api/meta/favorites",
        ] {
            assert!(!is_public_api_path(p), "{p} must require auth");
        }
    }

    #[test]
    fn presented_token_prefers_org_header_then_bearer() {
        let r1 = actix_web::test::TestRequest::default()
            .insert_header(("X-Org-Token", "orgtok"))
            .insert_header(("Authorization", "Bearer mastertok"))
            .to_http_request();
        assert_eq!(presented_token(&r1).as_deref(), Some("orgtok"));

        let r2 = actix_web::test::TestRequest::default()
            .insert_header(("Authorization", "Bearer mastertok"))
            .to_http_request();
        assert_eq!(presented_token(&r2).as_deref(), Some("mastertok"));

        let r3 = actix_web::test::TestRequest::default().to_http_request();
        assert!(presented_token(&r3).is_none());
    }
}
