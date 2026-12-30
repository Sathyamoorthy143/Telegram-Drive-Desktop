//! Master-admin dashboard API: cross-org overview.
//!
//! All endpoints require Telegram auth (master admin). Org members use the
//! `/api/org/{id}/...` routes in [`crate::orgs`] instead.

use actix_web::{web, HttpRequest, HttpResponse, Responder};

use crate::auth_org::{current_telegram_user_id, require_master};
use crate::entry_unlock::{evaluate_master_unlock, EntryUnlockError};
use crate::models::PasswordBody;
use crate::supabase;
use crate::supabase_org;
use crate::AppState;

/// `GET /api/admin/overview` — per-org member/trash/audit counts + totals.
pub async fn overview(state: web::Data<AppState>) -> impl Responder {
    if require_master(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Master admin authentication required");
    }
    if !supabase_org::is_configured() {
        return HttpResponse::ServiceUnavailable().body("Supabase not configured");
    }
    let orgs = match supabase_org::list_organizations().await {
        Ok(o) => o,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    // Fan out per-org lookups concurrently: sequential awaits would cost
    // O(orgs × 4 round trips); join_all makes it ~1 round-trip latency.
    let rows: Vec<serde_json::Value> = futures::future::join_all(orgs.iter().map(|org| async move {
        let (members, trash, audit, settings) = futures::future::join4(
            supabase_org::list_org_members(&org.id),
            supabase_org::list_org_trash(&org.id, None),
            supabase_org::list_org_audit(&org.id, 1),
            supabase_org::get_org_settings(&org.id),
        )
        .await;
        // Surface lookup failures explicitly: zeros must mean "empty",
        // never "the query failed".
        let mut errors: Vec<&str> = Vec::new();
        let members = members.map(|m| m.len()).unwrap_or_else(|_| { errors.push("members"); 0 });
        let trash = trash.map(|t| t.len()).unwrap_or_else(|_| { errors.push("trash"); 0 });
        let has_audit = audit.map(|a| !a.is_empty()).unwrap_or_else(|_| { errors.push("audit"); false });
        let settings = settings.map_err(|_| errors.push("settings")).ok().flatten();
        let mut row = serde_json::json!({
            "id": org.id,
            "name": org.name,
            "subdomain": org.subdomain,
            "active": org.active,
            "created_at": org.created_at,
            "member_count": members,
            "trash_count": trash,
            "has_audit": has_audit,
            "provisioned": settings.as_ref().and_then(|s| s.channel_id).is_some(),
            "channel_id": settings.as_ref().and_then(|s| s.channel_id),
            "backup_channel_id": settings.as_ref().and_then(|s| s.backup_channel_id),
        });
        if !errors.is_empty() {
            row["partial"] = serde_json::json!(true);
            row["errors"] = serde_json::json!(errors);
        }
        row
    }))
    .await;
    let partial = rows.iter().any(|r| r.get("partial").and_then(|v| v.as_bool()).unwrap_or(false));
    HttpResponse::Ok().json(serde_json::json!({
        "org_count": rows.len(),
        "orgs": rows,
        "partial": partial,
    }))
}

fn unlock_status_response(err: EntryUnlockError) -> HttpResponse {
    match err {
        EntryUnlockError::MissingHash => HttpResponse::Conflict().body("Master Admin password is not set"),
        EntryUnlockError::WrongPassword => HttpResponse::Unauthorized().body("Wrong password"),
        EntryUnlockError::Inactive => HttpResponse::Forbidden().body("Inactive"),
        EntryUnlockError::NotOwner => HttpResponse::Forbidden().body("Not owner"),
    }
}

pub async fn master_unlock_status(state: web::Data<AppState>) -> impl Responder {
    let uid = match current_telegram_user_id(&state).await {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    let row = supabase::get_user_settings(uid).await;
    let has = row
        .and_then(|r| r.master_password_hash)
        .map(|h| !h.is_empty())
        .unwrap_or(false);
    HttpResponse::Ok().json(serde_json::json!({ "has_master_password": has }))
}

pub async fn set_master_password(
    state: web::Data<AppState>,
    body: web::Json<PasswordBody>,
) -> impl Responder {
    let uid = match current_telegram_user_id(&state).await {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    let password = body.password.trim();
    if password.len() < 4 {
        return HttpResponse::BadRequest().body("password must be at least 4 characters");
    }
    let hash = supabase::hash_master_password(password, &uid.to_string());
    match supabase::set_master_password_hash(uid, hash).await {
        Ok(()) => HttpResponse::Ok().json(serde_json::json!({ "ok": true })),
        Err(e) => HttpResponse::InternalServerError().body(e),
    }
}

pub async fn master_unlock(
    state: web::Data<AppState>,
    req: HttpRequest,
    body: web::Json<PasswordBody>,
) -> impl Responder {
    let ip = crate::ratelimit::client_ip(&req);
    // Coarse IP budget in front of the per-account lockout (credential stuffing
    // across usernames): 10 attempts burst, one refill per 6 seconds.
    if !crate::ratelimit::allow("master-unlock", &ip, 10.0, 10.0 / 60.0) {
        return HttpResponse::TooManyRequests()
            .insert_header(("Retry-After", "60"))
            .body("Too many attempts — try again shortly");
    }
    let key = format!("{}:master", ip);
    {
        let mut tracker = state.unlock_attempts.lock().await;
        if let Err(retry) = tracker.check(&key) {
            return HttpResponse::TooManyRequests()
                .insert_header(("Retry-After", retry.to_string()))
                .body("Too many attempts — try again shortly");
        }
    }
    let uid = match current_telegram_user_id(&state).await {
        Ok(id) => id,
        Err(resp) => return resp,
    };
    let stored = supabase::get_user_settings(uid)
        .await
        .and_then(|r| r.master_password_hash);
    match evaluate_master_unlock(stored.as_deref(), &body.password, &uid.to_string()) {
        Ok(()) => {
            state.unlock_attempts.lock().await.record(&key, true);
            // Issue a per-device session so web, desktop and mobile can stay
            // signed in concurrently and be revoked independently.
            let platform = crate::ratelimit::device_platform(&req);
            let device_name = crate::ratelimit::device_name(&req);
            match crate::sessions::issue_session(
                crate::sessions::MASTER_SCOPE,
                crate::sessions::MASTER_SUBJECT,
                "",
                "owner",
                "master",
                &device_name,
                &platform,
            )
            .await
            {
                Ok((token, sess)) => HttpResponse::Ok().json(serde_json::json!({
                    "ok": true,
                    "token": token,
                    "device_id": sess.id,
                })),
                Err(e) => {
                    // Legacy deployments without Supabase cannot persist device
                    // tokens; keep the unlock working through the implicit
                    // Telegram session.
                    log::warn!("master device session not issued: {}", e);
                    HttpResponse::Ok().json(serde_json::json!({
                        "ok": true,
                        "token": serde_json::Value::Null,
                        "device_id": serde_json::Value::Null,
                    }))
                }
            }
        }
        Err(e) => {
            state.unlock_attempts.lock().await.record(&key, false);
            unlock_status_response(e)
        }
    }
}
