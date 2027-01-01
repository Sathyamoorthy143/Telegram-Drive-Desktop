use actix_web::{web, HttpResponse, Responder};
use serde::{Deserialize, Serialize};
use crate::AppState;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrashItem {
    pub id: i64, // message_id
    pub folder_id: Option<i64>,
    pub name: String,
    pub size: u64,
    pub deleted_at: String,
    pub icon_type: String,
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
        "PATCH" => client.patch(&full),
        _ => client.get(&full),
    };
    req = req.header("apikey", &key).header("Authorization", format!("Bearer {}", key));
    if method == "POST" {
        req = req.header("Prefer", "return=representation").header("Content-Type", "application/json");
    }
    if let Some(b) = body {
        req = req.json(&b);
    }
    req.send().await.map_err(|e| e.to_string())
}

pub async fn soft_delete(state: web::Data<AppState>, req: web::Json<crate::models::DeleteFileRequest>) -> impl Responder {
    // fetch file metadata before trash
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::Unauthorized().body(e),
    };
    let peer = match crate::utils::resolve_peer_ref(&client, req.folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    // get file name via get_messages_by_id
    let mut name = format!("file-{}", req.message_id);
    let mut size = 0u64;
    if let Ok(msgs) = client.get_messages_by_id(peer, &[req.message_id]).await {
        if let Some(Some(msg)) = msgs.into_iter().next() {
            if let Some(media) = msg.media() {
                if let grammers_client::media::Media::Document(d) = media {
                    name = d.name().unwrap_or(&name).to_string();
                    size = d.size().unwrap_or(0) as u64;
                }
            }
        }
    }
    let item = serde_json::json!({
        "message_id": req.message_id,
        "folder_id": req.folder_id,
        "name": name,
        "size": size as i64,
        "deleted_at": chrono::Utc::now().to_rfc3339(),
    });
    // insert into trash_items for soft delete (restorable)
    let trashed = match supabase_req("POST", "trash_items", Some(item)).await {
        Ok(resp) if resp.status().is_success() => true,
        Ok(resp) => {
            let txt = resp.text().await.unwrap_or_default();
            log::warn!("trash insert failed (falling back to hard delete): {}", txt.chars().take(160).collect::<String>());
            false
        }
        Err(e) => {
            log::warn!("trash insert failed (falling back to hard delete): {}", e);
            false
        }
    };
    if !trashed {
        // Supabase unavailable (e.g. missing trash_items table): honor the
        // delete intent with a hard delete instead of silently keeping the file.
        match client.delete_messages(peer, &[req.message_id]).await {
            Ok(_) => {
                crate::events::publish(
                    &state,
                    "file.deleted",
                    Some(crate::sessions::MASTER_SCOPE),
                    serde_json::json!({ "message_id": req.message_id, "folder_id": req.folder_id }),
                );
                HttpResponse::Ok().json(true)
            }
            Err(e) => HttpResponse::InternalServerError().body(format!("Delete failed: {}", e)),
        }
    } else {
        // do NOT delete from Telegram yet - soft delete
        crate::events::publish(
            &state,
            "file.deleted",
            Some(crate::sessions::MASTER_SCOPE),
            serde_json::json!({ "message_id": req.message_id, "folder_id": req.folder_id, "trashed": true }),
        );
        HttpResponse::Ok().json(true)
    }
}

pub async fn list_trash(state: web::Data<AppState>, query: web::Query<crate::models::LimitQuery>) -> impl Responder {
    // verify auth
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    let limit = crate::models::clamp_limit(query.limit, 500);
    match supabase_req("GET", &format!("trash_items?select=*&order=deleted_at.desc&limit={}", limit), None).await {
        Ok(resp) => {
            if resp.status().is_success() {
                let v: serde_json::Value = resp.json().await.unwrap_or(serde_json::json!([]));
                HttpResponse::Ok().json(v)
            } else {
                HttpResponse::Ok().json(serde_json::json!([]))
            }
        },
        Err(_) => HttpResponse::Ok().json(serde_json::json!([]))
    }
}

#[derive(Deserialize)]
pub struct RestoreRequest { pub message_id: i32, pub folder_id: Option<i64> }

pub async fn restore(state: web::Data<AppState>, req: web::Json<RestoreRequest>) -> impl Responder {
    if crate::auth::get_client(&state).await.is_err() {
        return HttpResponse::Unauthorized().body("Not authenticated");
    }
    let _ = supabase_req("DELETE", &format!("trash_items?message_id=eq.{}&folder_id={}", req.message_id, req.folder_id.map(|v| format!("eq.{}", v)).unwrap_or("is.null".into())), None).await;
    crate::events::publish(
        &state,
        "file.restored",
        Some(crate::sessions::MASTER_SCOPE),
        serde_json::json!({ "message_id": req.message_id, "folder_id": req.folder_id }),
    );
    HttpResponse::Ok().json(true)
}

/// Permanently delete one trashed item: remove the Telegram message (if it
/// still exists) and drop its trash row.
pub async fn purge(state: web::Data<AppState>, req: web::Json<RestoreRequest>) -> impl Responder {
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::Unauthorized().body(e),
    };
    if let Ok(peer) = crate::utils::resolve_peer_ref(&client, req.folder_id, &state.peer_cache).await {
        let _ = client.delete_messages(peer, &[req.message_id]).await;
    }
    let _ = supabase_req("DELETE", &format!("trash_items?message_id=eq.{}&folder_id={}", req.message_id, req.folder_id.map(|v| format!("eq.{}", v)).unwrap_or("is.null".into())), None).await;
    HttpResponse::Ok().json(true)
}

pub async fn empty_trash(state: web::Data<AppState>) -> impl Responder {
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::Unauthorized().body(e),
    };
    // list trash
    let resp = match supabase_req("GET", "trash_items?select=*", None).await {
        Ok(r) => r,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let items: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    for it in &items {
        if let (Some(mid), Some(fid)) = (it.get("message_id").and_then(|v| v.as_i64()), it.get("folder_id")) {
            let folder_id = fid.as_i64();
            if let Ok(peer) = crate::utils::resolve_peer_ref(&client, folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
                let _ = client.delete_messages(peer, &[mid as i32]).await;
            }
        }
    }
    let _ = supabase_req("DELETE", "trash_items?message_id=gt.0", None).await;
    HttpResponse::Ok().json(true)
}

use std::time::Duration;

/// Purge trash items older than `retention_days`. Returns count purged.
pub async fn purge_expired(state: &actix_web::web::Data<AppState>, retention_days: i64) -> usize {
    if !crate::supabase_org::is_configured() {
        return 0;
    }
    let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days);
    let cutoff_str = cutoff.to_rfc3339();
    let path = format!("trash_items?select=*&deleted_at=lt.{}", cutoff_str);
    let resp = match supabase_req("GET", &path, None).await {
        Ok(r) if r.status().is_success() => r,
        _ => return 0,
    };
    let items: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    let client = crate::auth::get_client(state).await.ok();
    let mut count = 0;
    for it in &items {
        let mid = it.get("message_id").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
        let fid = it.get("folder_id").and_then(|v| v.as_i64());
        if let Some(c) = &client {
            if let Ok(peer) = crate::utils::resolve_peer_ref(c, fid.or(crate::storage::main_id(state)), &state.peer_cache).await {
                let _ = c.delete_messages(peer, &[mid]).await;
            }
        }
        let del_path = format!("trash_items?message_id=eq.{}&folder_id={}", mid, fid.map(|v| format!("eq.{}", v)).unwrap_or("is.null".into()));
        let _ = supabase_req("DELETE", &del_path, None).await;
        count += 1;
    }
    count
}

/// Long-lived watcher: purges expired trash on a daily cadence.
pub async fn watch_trash_purge(state: actix_web::web::Data<AppState>) {
    loop {
        let days: i64 = {
            let s = state.settings.lock().unwrap_or_else(|e| e.into_inner());
            s.trash_retention_days
        }
        .or_else(|| std::env::var("TRASH_RETENTION_DAYS").ok().and_then(|v| v.trim().parse().ok()))
        .unwrap_or(30);
        let n = purge_expired(&state, days).await;
        if n > 0 {
            log::info!("Auto-purged {} expired trash items (retention {}d)", n, days);
        }
        tokio::time::sleep(Duration::from_secs(24 * 3600)).await;
    }
}

/// Purge expired org trash (best effort) for one org.
pub async fn purge_expired_org(state: &actix_web::web::Data<AppState>, org_id: &str, retention_days: i64) -> usize {
    if !crate::supabase_org::is_configured() {
        return 0;
    }
    let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days);
    let cutoff_str = cutoff.to_rfc3339();
    let (url, key) = match crate::supabase_org::config() {
        Ok(v) => v,
        Err(_) => return 0,
    };
    let client = crate::supabase_org::http_client();
    let path = format!("org_trash?org_id=eq.{}&deleted_at=lt.{}", org_id, cutoff_str);
    let resp = match client
        .get(format!("{}/rest/v1/{}", url.trim_end_matches('/'), path))
        .header("apikey", &key)
        .header("Authorization", format!("Bearer {}", key))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        _ => return 0,
    };
    let items: Vec<serde_json::Value> = resp.json().await.unwrap_or_default();
    let tg = crate::auth::get_client(state).await.ok();
    let mut count = 0;
    for it in &items {
        let mid = it.get("message_id").and_then(|v| v.as_i64()).unwrap_or(0);
        let fid = it.get("folder_id").and_then(|v| v.as_i64());
        if let Some(c) = &tg {
            if let Ok(peer) = crate::utils::resolve_peer_ref(c, fid, &state.peer_cache).await {
                let _ = c.delete_messages(peer, &[mid as i32]).await;
            }
        }
        let _ = crate::supabase_org::delete_org_trash_item(org_id, mid, fid);
        count += 1;
    }
    count
}

/// Long-lived watcher: purges expired org trash daily for all orgs.
pub async fn watch_org_trash_purge(state: actix_web::web::Data<AppState>) {
    loop {
        if crate::supabase_org::is_configured() {
            if let Ok(orgs) = crate::supabase_org::list_organizations().await {
                for org in &orgs {
                    let days: i64 = match crate::supabase_org::get_org_settings(&org.id).await {
                        Ok(Some(s)) => s.trash_retention_days.unwrap_or(30),
                        _ => 30,
                    };
                    let _ = purge_expired_org(&state, &org.id, days).await;
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(24 * 3600)).await;
    }
}
