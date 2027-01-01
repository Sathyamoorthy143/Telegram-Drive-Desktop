use actix_web::{web, HttpRequest, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use crate::AppState;

/// Recent-files list size (doubled organizer limit: was 30).
pub const RECENT_FILES_LIMIT: u32 = 60;
/// Activity-log list size (doubled organizer limit: was 100).
pub const ACTIVITY_LOG_LIMIT: u32 = 200;

async fn sb(method: &str, path: &str, body: Option<serde_json::Value>) -> Result<reqwest::Response, String> {
    let url = std::env::var("SUPABASE_URL").map_err(|_| "no supabase".to_string())?;
    let key = std::env::var("SUPABASE_SERVICE_KEY")
        .or_else(|_| std::env::var("SUPABASE_SERVICE_ROLE_KEY"))
        .or_else(|_| std::env::var("SUPABASE_ANON_KEY"))
        .map_err(|_| "no key".to_string())?;
    let client = crate::supabase_org::http_client();
    let full = format!("{}/rest/v1/{}", url.trim_end_matches('/'), path.trim_start_matches('/'));
    let mut req = match method {
        "GET" => client.get(&full),
        "POST" => client.post(&full),
        "DELETE" => client.delete(&full),
        "PATCH" => client.patch(&full),
        _ => client.get(&full),
    };
    req = req.header("apikey", &key).header("Authorization", format!("Bearer {}", key));
    if method == "POST" || method == "PATCH" {
        req = req.header("Prefer", "return=representation").header("Content-Type", "application/json");
    }
    if let Some(b) = body { req = req.json(&b); }
    req.send().await.map_err(|e| e.to_string())
}

fn need_auth(state: &web::Data<AppState>) -> bool {
    // best-effort: allow even without live client so localStorage-backed UI still works;
    // actual file ops verify auth themselves. We just check env presence.
    let _ = state;
    true
}

/// Root folder (None) is stored as 0 in tables whose PRIMARY KEY includes
/// folder_id: Postgres PKs reject NULL, so upserts for root-folder files
/// would fail with not-null violations. 0 is never a real Telegram id
/// (files.rs maps fid 0 back to None on read paths too).
fn db_folder(folder_id: Option<i64>) -> i64 {
    folder_id.unwrap_or(0)
}

/// Map a DB row back to API shape (0 → null folder).
fn api_row(mut v: serde_json::Value) -> serde_json::Value {
    if v.get("folder_id").and_then(|x| x.as_i64()) == Some(0) {
        v["folder_id"] = serde_json::Value::Null;
    }
    v
}

fn api_rows(v: serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::Array(rows) => {
            serde_json::Value::Array(rows.into_iter().map(api_row).collect())
        }
        other => other,
    }
}

// ───────────────────────────── scoping ─────────────────────────────

/// Scope for master-drive routes: the presenting device session's scope when
/// the auth middleware resolved a valid token (org uuid for org members,
/// `master` for master devices), otherwise `master` (legacy/compat clients
/// without a device token). Scopes are always `master` or a validated org
/// uuid, so they are safe to interpolate into PostgREST query strings.
pub fn scope_of(req: &HttpRequest) -> String {
    crate::sessions::session_from_extensions(req)
        .map(|s| s.scope)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "master".to_string())
}

/// Guard for master-only Telegram operations (versions drive the master
/// channel). Org members are refused instead of silently writing master data.
fn master_only_scope(req: &HttpRequest) -> Result<String, HttpResponse> {
    if let Some(sess) = crate::sessions::session_from_extensions(req) {
        if !sess.is_master() {
            return Err(HttpResponse::Forbidden()
                .body("Not available in organization context (org versions are not wired yet)"));
        }
    }
    Ok(scope_of(req))
}

/// GET rows filtered by `scope`. Falls back to the legacy unscoped query when
/// the schema has not run migration `007_scope_metadata.sql` yet (PostgREST
/// answers 400 for the unknown `scope` column) so pre-migration deployments
/// keep the behaviour they had before scoping existed.
async fn sb_get_scoped(scoped_path: &str, legacy_path: &str) -> Option<serde_json::Value> {
    match sb("GET", scoped_path, None).await {
        Ok(r) if r.status().is_success() => {
            Some(r.json::<serde_json::Value>().await.unwrap_or_else(|_| serde_json::json!([])))
        }
        Ok(r) if r.status().as_u16() == 400 => {
            match sb("GET", legacy_path, None).await {
                Ok(r2) if r2.status().is_success() => {
                    Some(r2.json::<serde_json::Value>().await.unwrap_or_else(|_| serde_json::json!([])))
                }
                _ => None,
            }
        }
        _ => None,
    }
}

/// POST a row with merge-duplicates upsert. Returns true on success.
async fn upsert_post(table: &str, on_conflict: &str, row: &serde_json::Value) -> bool {
    let url = match std::env::var("SUPABASE_URL") { Ok(u) => u, Err(_) => return false };
    let key = match std::env::var("SUPABASE_SERVICE_KEY")
        .or_else(|_| std::env::var("SUPABASE_SERVICE_ROLE_KEY"))
        .or_else(|_| std::env::var("SUPABASE_ANON_KEY")) { Ok(k) => k, Err(_) => return false };
    let client = crate::supabase_org::http_client();
    let base = format!("{}/rest/v1/{}", url.trim_end_matches('/'), table);
    client.post(&base)
        .header("apikey", &key)
        .header("Authorization", format!("Bearer {}", key))
        .header("Prefer", "resolution=merge-duplicates")
        .header("Content-Type", "application/json")
        .query(&[("on_conflict", on_conflict)])
        .json(row)
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

/// POST a scoped row; retries once without `scope` when the column does not
/// exist yet (migration 007 pending). Never fatal — matches the previous
/// "best effort, UI keeps working" behaviour.
async fn sb_upsert_scoped(table: &str, on_conflict: &str, mut row: serde_json::Value) {
    if upsert_post(table, on_conflict, &row).await {
        return;
    }
    // Pre-007 schema: drop the scope field and retry with the legacy key.
    if let Some(obj) = row.as_object_mut() {
        obj.remove("scope");
    }
    let legacy_conflict = on_conflict
        .split(',')
        .filter(|c| c.trim() != "scope")
        .collect::<Vec<_>>()
        .join(",");
    let _ = upsert_post(table, &legacy_conflict, &row).await;
}

// ---- Favorites ----
#[derive(Deserialize)]
pub struct StarRequest { pub message_id: i64, pub folder_id: Option<i64>, pub name: Option<String>, pub starred: Option<bool> }

async fn list_favorites_scoped(state: web::Data<AppState>, scope: &str, query: web::Query<crate::models::LimitQuery>) -> HttpResponse {
    let _ = need_auth(&state);
    let limit = crate::models::clamp_limit(query.limit, 500);
    let legacy = format!("file_favorites?select=*&order=starred_at.desc&limit={}", limit);
    let scoped = format!("file_favorites?select=*&scope=eq.{}&order=starred_at.desc&limit={}", scope, limit);
    match sb_get_scoped(&scoped, &legacy).await {
        Some(rows) => HttpResponse::Ok().json(api_rows(rows)),
        None => HttpResponse::Ok().json(serde_json::json!([])),
    }
}

pub async fn list_favorites(state: web::Data<AppState>, req: HttpRequest, query: web::Query<crate::models::LimitQuery>) -> impl Responder {
    list_favorites_scoped(state, &scope_of(&req), query).await
}

/// `GET /api/org/{id}/meta/favorites` — org-scoped favorites (parity with the
/// master drive instead of the old "not available in organization" toast).
pub async fn org_list_favorites(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    query: web::Query<crate::models::LimitQuery>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => list_favorites_scoped(state, &sess.org_id, query).await,
    }
}

async fn star_scoped(state: web::Data<AppState>, scope: &str, req: web::Json<StarRequest>) -> HttpResponse {
    let _ = need_auth(&state);
    let starred = req.starred.unwrap_or(true);
    let fid = db_folder(req.folder_id);
    if !starred {
        let scoped = format!("file_favorites?scope=eq.{}&message_id=eq.{}&folder_id=eq.{}", scope, req.message_id, fid);
        let legacy = format!("file_favorites?message_id=eq.{}&folder_id=eq.{}", req.message_id, fid);
        let scoped_ok = sb("DELETE", &scoped, None).await.map(|r| r.status().is_success()).unwrap_or(false);
        if !scoped_ok {
            // Pre-007 schema (no scope column): legacy delete.
            let _ = sb("DELETE", &legacy, None).await;
        }
        return HttpResponse::Ok().json(true);
    }
    let row = serde_json::json!({
        "scope": scope,
        "message_id": req.message_id,
        "folder_id": fid,
        "name": req.name.clone().unwrap_or_default(),
    });
    sb_upsert_scoped("file_favorites", "scope,message_id,folder_id", row).await;
    HttpResponse::Ok().json(true)
}

pub async fn star(state: web::Data<AppState>, req: HttpRequest, body: web::Json<StarRequest>) -> impl Responder {
    star_scoped(state, &scope_of(&req), body).await
}

pub async fn org_star(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    body: web::Json<StarRequest>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "editor").await {
        Err(e) => e,
        Ok(sess) => star_scoped(state, &sess.org_id, body).await,
    }
}

// ---- Recent ----
#[derive(Deserialize)]
pub struct TouchRequest { pub message_id: i64, pub folder_id: Option<i64>, pub name: Option<String>, pub size: Option<i64> }

async fn list_recent_scoped(state: web::Data<AppState>, scope: &str) -> HttpResponse {
    let _ = need_auth(&state);
    let legacy = format!("file_recents?select=*&order=opened_at.desc&limit={}", RECENT_FILES_LIMIT);
    let scoped = format!("file_recents?select=*&scope=eq.{}&order=opened_at.desc&limit={}", scope, RECENT_FILES_LIMIT);
    match sb_get_scoped(&scoped, &legacy).await {
        Some(rows) => HttpResponse::Ok().json(api_rows(rows)),
        None => HttpResponse::Ok().json(serde_json::json!([])),
    }
}

pub async fn list_recent(state: web::Data<AppState>, req: HttpRequest) -> impl Responder {
    list_recent_scoped(state, &scope_of(&req)).await
}

pub async fn org_list_recent(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => list_recent_scoped(state, &sess.org_id).await,
    }
}

async fn touch_scoped(state: web::Data<AppState>, scope: &str, req: web::Json<TouchRequest>) -> HttpResponse {
    let _ = need_auth(&state);
    let row = serde_json::json!({
        "scope": scope,
        "message_id": req.message_id,
        "folder_id": db_folder(req.folder_id),
        "name": req.name.clone().unwrap_or_default(),
        "size": req.size.unwrap_or(0),
        "opened_at": chrono::Utc::now().to_rfc3339(),
    });
    sb_upsert_scoped("file_recents", "scope,message_id,folder_id", row).await;
    HttpResponse::Ok().json(true)
}

pub async fn touch(state: web::Data<AppState>, req: HttpRequest, body: web::Json<TouchRequest>) -> impl Responder {
    touch_scoped(state, &scope_of(&req), body).await
}

pub async fn org_touch(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    body: web::Json<TouchRequest>,
) -> impl Responder {
    // Viewers open files too, so touching "recent" only needs view access.
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => touch_scoped(state, &sess.org_id, body).await,
    }
}

// ---- Tags ----
#[derive(Deserialize)]
pub struct TagsQuery { pub message_id: i64, pub folder_id: Option<i64> }
#[derive(Deserialize, Serialize)]
pub struct TagsBody { pub message_id: i64, pub folder_id: Option<i64>, pub tags: Vec<String> }

async fn get_tags_scoped(scope: &str, q: &TagsQuery) -> HttpResponse {
    let legacy = format!("file_tags?message_id=eq.{}&folder_id=eq.{}&select=*&limit=1",
        q.message_id, db_folder(q.folder_id));
    let scoped = format!("file_tags?scope=eq.{}&message_id=eq.{}&folder_id=eq.{}&select=*&limit=1",
        scope, q.message_id, db_folder(q.folder_id));
    match sb_get_scoped(&scoped, &legacy).await {
        Some(rows) => {
            let tags = rows.get(0).and_then(|x| x.get("tags")).cloned().unwrap_or(serde_json::json!([]));
            HttpResponse::Ok().json(serde_json::json!({ "tags": tags }))
        }
        None => HttpResponse::Ok().json(serde_json::json!({ "tags": [] })),
    }
}

pub async fn get_tags(state: web::Data<AppState>, req: HttpRequest, q: web::Query<TagsQuery>) -> impl Responder {
    let _ = need_auth(&state);
    get_tags_scoped(&scope_of(&req), &q).await
}

pub async fn org_get_tags(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    q: web::Query<TagsQuery>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => get_tags_scoped(&sess.org_id, &q).await,
    }
}

async fn set_tags_scoped(scope: &str, req: web::Json<TagsBody>) -> HttpResponse {
    let row = serde_json::json!({
        "scope": scope,
        "message_id": req.message_id,
        "folder_id": db_folder(req.folder_id),
        "tags": req.tags,
    });
    sb_upsert_scoped("file_tags", "scope,message_id,folder_id", row).await;
    HttpResponse::Ok().json(true)
}

pub async fn set_tags(state: web::Data<AppState>, req: HttpRequest, body: web::Json<TagsBody>) -> impl Responder {
    let _ = need_auth(&state);
    set_tags_scoped(&scope_of(&req), body).await
}

pub async fn org_set_tags(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    body: web::Json<TagsBody>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "editor").await {
        Err(e) => e,
        Ok(sess) => set_tags_scoped(&sess.org_id, body).await,
    }
}

#[derive(Deserialize)]
pub struct ByTagQuery { pub tag: String }

async fn list_by_tag_scoped(scope: &str, q: &ByTagQuery) -> HttpResponse {
    // cs = contains; tags is text[]
    let legacy = format!("file_tags?tags=cs.%7B{}%7D&select=message_id,folder_id", q.tag);
    let scoped = format!("file_tags?scope=eq.{}&tags=cs.%7B{}%7D&select=message_id,folder_id", scope, q.tag);
    match sb_get_scoped(&scoped, &legacy).await {
        Some(rows) => HttpResponse::Ok().json(api_rows(rows)),
        None => HttpResponse::Ok().json(serde_json::json!([])),
    }
}

pub async fn list_by_tag(state: web::Data<AppState>, req: HttpRequest, q: web::Query<ByTagQuery>) -> impl Responder {
    let _ = need_auth(&state);
    list_by_tag_scoped(&scope_of(&req), &q).await
}

pub async fn org_list_by_tag(
    state: web::Data<AppState>,
    req: HttpRequest,
    path: web::Path<String>,
    q: web::Query<ByTagQuery>,
) -> impl Responder {
    match crate::auth_org::require_org_role(&state, &req, &path, "viewer").await {
        Err(e) => e,
        Ok(sess) => list_by_tag_scoped(&sess.org_id, &q).await,
    }
}

// ---- Activity ----
// Orgs have their own audit trail (`GET/POST /api/org/{id}/activity` →
// org_audit_logs); these handlers stay master-scope aware for the drive-wide
// activity feed.
#[derive(Deserialize)]
pub struct ActivityBody { pub action: String, pub detail: Option<String>, pub name: Option<String> }

pub async fn list_activity(state: web::Data<AppState>, req: HttpRequest) -> impl Responder {
    let _ = need_auth(&state);
    let scope = scope_of(&req);
    let legacy = format!("activity_logs?select=*&order=created_at.desc&limit={}", ACTIVITY_LOG_LIMIT);
    let scoped = format!("activity_logs?select=*&scope=eq.{}&order=created_at.desc&limit={}", scope, ACTIVITY_LOG_LIMIT);
    match sb_get_scoped(&scoped, &legacy).await {
        Some(rows) => HttpResponse::Ok().json(rows),
        None => HttpResponse::Ok().json(serde_json::json!([])),
    }
}

pub async fn log_activity(state: web::Data<AppState>, req: HttpRequest, body: web::Json<ActivityBody>) -> impl Responder {
    let _ = need_auth(&state);
    let row = serde_json::json!({ "scope": scope_of(&req), "action": body.action, "detail": body.detail, "name": body.name });
    let logged = sb("POST", "activity_logs", Some(row)).await.map(|r| r.status().is_success()).unwrap_or(false);
    if !logged {
        // Pre-007: retry without the scope column so logging never regresses.
        let row = serde_json::json!({ "action": body.action, "detail": body.detail, "name": body.name });
        let _ = sb("POST", "activity_logs", Some(row)).await;
    }
    HttpResponse::Ok().json(true)
}

pub async fn clear_activity(state: web::Data<AppState>, req: HttpRequest) -> impl Responder {
    let _ = need_auth(&state);
    let scope = scope_of(&req);
    let scoped = format!("activity_logs?scope=eq.{}", scope);
    let cleared = sb("DELETE", &scoped, None).await.map(|r| r.status().is_success()).unwrap_or(false);
    if !cleared && scope == "master" {
        // Pre-007 schema: keep the legacy "clear everything" behaviour for the
        // master drive only (org scopes must never fall back to a global wipe).
        let _ = sb("DELETE", "activity_logs?id=gt.0", None).await;
    }
    HttpResponse::Ok().json(true)
}

// ---- Versions ----
// A version row points at a trashed Telegram message holding an older saved
// state of (folder_id, name). Editors record the previous message before
// replacing it, so any past state can be downloaded or restored.
// Versions always operate on the MASTER Telegram channel, so these handlers
// refuse org sessions (see `master_only_scope`).
fn folder_filter(folder_id: Option<i64>) -> String {
    folder_id
        .map(|f| format!("folder_id=eq.{}", f))
        .unwrap_or_else(|| "folder_id=is.null".to_string())
}

async fn version_rows(scope: &str, folder_id: Option<i64>) -> Vec<serde_json::Value> {
    let legacy = format!(
        "file_versions?select=*&{}&order=version_no.desc&limit=200",
        folder_filter(folder_id)
    );
    let scoped = format!(
        "file_versions?select=*&scope=eq.{}&{}&order=version_no.desc&limit=200",
        scope, folder_filter(folder_id)
    );
    sb_get_scoped(&scoped, &legacy)
        .await
        .and_then(|v| match v {
            serde_json::Value::Array(rows) => Some(rows),
            _ => None,
        })
        .unwrap_or_default()
}

async fn next_version_no(scope: &str, folder_id: Option<i64>, name: &str) -> i64 {
    version_rows(scope, folder_id).await
        .iter()
        .filter(|r| r.get("name").and_then(|v| v.as_str()) == Some(name))
        .filter_map(|r| r.get("version_no").and_then(|v| v.as_i64()))
        .max()
        .unwrap_or(0)
        + 1
}

#[derive(Deserialize)]
pub struct VersionRecordRequest {
    pub folder_id: Option<i64>,
    pub name: String,
    pub message_id: i64,
    pub size: Option<i64>,
}

pub async fn record_version(
    state: web::Data<AppState>,
    req: HttpRequest,
    body: web::Json<VersionRecordRequest>,
) -> impl Responder {
    let scope = match master_only_scope(&req) {
        Ok(s) => s,
        Err(e) => return e,
    };
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    let next_no = next_version_no(&scope, body.folder_id, &body.name).await;
    let row = serde_json::json!({
        "scope": scope,
        "folder_id": body.folder_id,
        "name": body.name,
        "message_id": body.message_id,
        "size": body.size.unwrap_or(0),
        "version_no": next_no,
    });
    match sb("POST", "file_versions", Some(row)).await {
        Ok(resp) if resp.status().is_success() => {
            HttpResponse::Ok().json(serde_json::json!({ "version_no": next_no }))
        }
        Ok(resp) if resp.status().as_u16() == 400 => {
            // Pre-007 schema: retry without the scope column.
            let row = serde_json::json!({
                "folder_id": body.folder_id,
                "name": body.name,
                "message_id": body.message_id,
                "size": body.size.unwrap_or(0),
                "version_no": next_no,
            });
            match sb("POST", "file_versions", Some(row)).await {
                Ok(r) if r.status().is_success() => {
                    HttpResponse::Ok().json(serde_json::json!({ "version_no": next_no }))
                }
                Ok(resp) => {
                    let txt = resp.text().await.unwrap_or_default();
                    HttpResponse::InternalServerError()
                        .body(format!("version history unavailable (create file_versions table): {}", txt.chars().take(120).collect::<String>()))
                }
                Err(e) => HttpResponse::InternalServerError().body(format!("version history unavailable: {}", e)),
            }
        }
        Ok(resp) => {
            let txt = resp.text().await.unwrap_or_default();
            HttpResponse::InternalServerError()
                .body(format!("version history unavailable (create file_versions table): {}", txt.chars().take(120).collect::<String>()))
        }
        Err(e) => HttpResponse::InternalServerError().body(format!("version history unavailable: {}", e)),
    }
}

#[derive(Deserialize)]
pub struct VersionListQuery {
    pub folder_id: Option<i64>,
    pub name: Option<String>,
}

pub async fn list_versions(
    state: web::Data<AppState>,
    req: HttpRequest,
    q: web::Query<VersionListQuery>,
) -> impl Responder {
    let scope = match master_only_scope(&req) {
        Ok(s) => s,
        Err(e) => return e,
    };
    let _ = need_auth(&state);
    let rows: Vec<serde_json::Value> = version_rows(&scope, q.folder_id)
        .await
        .into_iter()
        .filter(|r| match &q.name {
            Some(n) => r.get("name").and_then(|v| v.as_str()) == Some(n.as_str()),
            None => true,
        })
        .collect();
    HttpResponse::Ok().json(rows)
}

#[derive(Deserialize)]
pub struct VersionRestoreRequest {
    pub folder_id: Option<i64>,
    pub name: String,
    pub version_message_id: i64,
    pub current_message_id: i64,
}

async fn message_file_info(
    client: &grammers_client::Client,
    peer: grammers_session::types::PeerRef,
    mid: i32,
) -> Option<(String, u64)> {
    let msgs = client.get_messages_by_id(peer, &[mid]).await.ok()?;
    let msg = msgs.into_iter().flatten().next()?;
    match msg.media() {
        Some(grammers_client::media::Media::Document(d)) => Some((
            d.name().unwrap_or("file").to_string(),
            d.size().unwrap_or(0) as u64,
        )),
        _ => None,
    }
}

pub async fn restore_version(
    state: web::Data<AppState>,
    req: HttpRequest,
    body: web::Json<VersionRestoreRequest>,
) -> impl Responder {
    let scope = match master_only_scope(&req) {
        Ok(s) => s,
        Err(e) => return e,
    };
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::Unauthorized().body(e),
    };
    if body.version_message_id == body.current_message_id {
        return HttpResponse::Ok().json(true);
    }
    let peer = match crate::utils::resolve_peer_ref(&client, body.folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    // The versioned message must still exist (trash not emptied).
    let (v_name, v_size) = match message_file_info(&client, peer, body.version_message_id as i32).await {
        Some(v) => v,
        None => return HttpResponse::Gone().body("That version was permanently deleted (trash emptied)"),
    };
    let _ = (v_name, v_size);
    // Trash the current message so only one live copy remains.
    let (c_name, c_size) = message_file_info(&client, peer, body.current_message_id as i32)
        .await
        .unwrap_or((body.name.clone(), 0));
    let trashed_current = match sb(
        "POST",
        "trash_items",
        Some(serde_json::json!({
            "message_id": body.current_message_id,
            "folder_id": body.folder_id,
            "name": c_name,
            "size": c_size as i64,
            "deleted_at": chrono::Utc::now().to_rfc3339(),
        })),
    )
    .await
    {
        Ok(resp) if resp.status().is_success() => true,
        _ => {
            // No trash table: hard-delete current so restore doesn't duplicate.
            if client
                .delete_messages(peer, &[body.current_message_id as i32])
                .await
                .is_err()
            {
                return HttpResponse::InternalServerError().body("Could not remove current version");
            }
            false
        }
    };
    // Un-trash the selected version (make it visible again).
    let _ = sb(
        "DELETE",
        &format!(
            "trash_items?message_id=eq.{}&{}",
            body.version_message_id,
            folder_filter(body.folder_id)
        ),
        None,
    )
    .await;
    // Keep history going: record the trashed current as a new version.
    if trashed_current {
        let next_no = next_version_no(&scope, body.folder_id, &body.name).await;
        let row = serde_json::json!({
            "scope": scope,
            "folder_id": body.folder_id,
            "name": body.name,
            "message_id": body.current_message_id,
            "size": c_size as i64,
            "version_no": next_no,
        });
        let recorded = sb("POST", "file_versions", Some(row)).await.map(|r| r.status().is_success()).unwrap_or(false);
        if !recorded {
            let row = serde_json::json!({
                "folder_id": body.folder_id,
                "name": body.name,
                "message_id": body.current_message_id,
                "size": c_size as i64,
                "version_no": next_no,
            });
            let _ = sb("POST", "file_versions", Some(row)).await;
        }
    }
    HttpResponse::Ok().json(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use actix_web::HttpMessage;

    #[test]
    fn recent_files_limit_is_doubled() {
        assert_eq!(RECENT_FILES_LIMIT, 30 * 2);
    }

    #[test]
    fn activity_log_limit_is_doubled() {
        assert_eq!(ACTIVITY_LOG_LIMIT, 100 * 2);
    }

    #[test]
    fn scope_of_defaults_to_master_without_session() {
        let req = actix_web::test::TestRequest::default().to_http_request();
        assert_eq!(scope_of(&req), "master");
    }

    #[test]
    fn master_only_scope_refuses_org_sessions() {
        let mut sess = crate::sessions::DeviceSession {
            id: "d1".into(),
            scope: "org-1".into(),
            subject_type: crate::sessions::ORG_SUBJECT.into(),
            subject_id: Some("m1".into()),
            role: Some("editor".into()),
            username: Some("u".into()),
            device_name: Some("dev".into()),
            platform: Some("web".into()),
            created_at: None,
            last_seen_at: None,
            expires_at: None,
            revoked_at: None,
            token_hash: None,
        };
        let req = actix_web::test::TestRequest::default().to_http_request();
        // No session attached → master is allowed.
        assert!(master_only_scope(&req).is_ok());
        // Simulate middleware insertion of an org session.
        req.extensions_mut().insert(sess.clone());
        assert!(master_only_scope(&req).is_err(), "org session must be refused");
        // Master device session is allowed.
        sess.scope = "master".into();
        sess.subject_type = crate::sessions::MASTER_SUBJECT.into();
        let req2 = actix_web::test::TestRequest::default().to_http_request();
        req2.extensions_mut().insert(sess);
        assert!(master_only_scope(&req2).is_ok());
    }

    #[test]
    fn api_row_maps_zero_folder_to_null() {
        let row = serde_json::json!({ "message_id": 1, "folder_id": 0, "scope": "master" });
        let out = api_row(row);
        assert!(out["folder_id"].is_null());
        assert_eq!(out["scope"], "master");
    }
}
