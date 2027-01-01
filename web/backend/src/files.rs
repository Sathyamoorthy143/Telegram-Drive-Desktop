use actix_web::{web, HttpResponse, Responder};
use grammers_client::media::Media;
use sha2::{Sha256, Digest};
use crate::auth::get_client;
use crate::models::*;
use crate::utils::resolve_peer_ref;
use crate::AppState;

/// List files in a folder (Telegram channel) as metadata. Shared by the
/// file listing endpoint and public folder shares.

/// Global search page size (doubled organizer limit: was 50).
pub const GLOBAL_SEARCH_PAGE_SIZE: i32 = 100;

pub async fn get_files(
    state: web::Data<AppState>,
    query: web::Query<GetFilesRequest>,
) -> impl Responder {
    let client = match get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let peer = match resolve_peer_ref(&client, query.folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let trashed: std::collections::HashSet<i64> = {
        let url = std::env::var("SUPABASE_URL").unwrap_or_default();
        let key = std::env::var("SUPABASE_SERVICE_KEY").or_else(|_| std::env::var("SUPABASE_SERVICE_ROLE_KEY")).unwrap_or_default();
        if url.is_empty() || key.is_empty() {
            std::collections::HashSet::new()
        } else {
            let client = crate::supabase_org::http_client();
            let resp = client.get(format!("{}/rest/v1/trash_items?select=message_id,folder_id", url.trim_end_matches('/')))
                .header("apikey", &key).header("Authorization", format!("Bearer {}", key))
                .query(&[("folder_id", query.folder_id.map(|v| format!("eq.{}", v)).unwrap_or("is.null".into()))])
                .send().await;
            if let Ok(r) = resp { if r.status().is_success() { if let Ok(v) = r.json::<Vec<serde_json::Value>>().await { v.into_iter().filter_map(|x| x.get("message_id").and_then(|m| m.as_i64())).collect() } else { std::collections::HashSet::new() } } else { std::collections::HashSet::new() } } else { std::collections::HashSet::new() }
        }
    };
    let mut files = Vec::new();
    // Bounded channel walk: `?limit=` caps walked messages (newest-first),
    // `?offset=` skips first. Absent params = legacy unbounded full scan.
    let page_limit = crate::models::files_page_limit(query.limit);
    let page_offset = crate::models::files_page_offset(query.offset);
    let mut walked: usize = 0;
    let mut msgs = client.iter_messages(peer);
    while let Ok(Some(msg)) = msgs.next().await {
        if walked < page_offset {
            walked += 1;
            continue;
        }
        if let Some(n) = page_limit {
            if walked >= page_offset + n {
                break;
            }
        }
        walked += 1;
        if trashed.contains(&(msg.id() as i64)) { continue; }
        if let Some(doc) = msg.media() {
            let (name, size, mime, ext) = match doc {
                Media::Document(d) => {
                    let n = d.name().unwrap_or("Unknown").to_string();
                    let s = d.size().unwrap_or(0);
                    let m = d.mime_type().map(|s| s.to_string());
                    let e = std::path::Path::new(&n)
                        .extension()
                        .and_then(|o| o.to_str())
                        .map(|s| s.to_string());
                    (n, s, m, e)
                }
                Media::Photo(_) => (
                    "Photo.jpg".into(),
                    0,
                    Some("image/jpeg".into()),
                    Some("jpg".into()),
                ),
                _ => ("Unknown".into(), 0, None, None),
            };
            files.push(FileMetadata {
                id: msg.id() as i64,
                folder_id: query.folder_id,
                name,
                size: size as u64,
                mime_type: mime,
                file_ext: ext,
                created_at: msg.date().to_string(),
                icon_type: "file".into(),
            });
        }
    }
    HttpResponse::Ok().json(files)
}

pub async fn delete_file(
    state: web::Data<AppState>,
    req: web::Json<DeleteFileRequest>,
) -> impl Responder {
    let client = match get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let peer = match resolve_peer_ref(&client, req.folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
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
        Err(e) => HttpResponse::InternalServerError().body(e.to_string()),
    }
}

pub async fn download_file(
    req: actix_web::HttpRequest,
    state: web::Data<AppState>,
    path: web::Path<(i64, i32)>,
) -> impl Responder {
    let (fid, mid) = path.into_inner();
    let fid_opt = if fid == 0 { None } else { Some(fid) };
    let workers = crate::fast_transfer::worker_count_for(crate::tier::premium_cached(&state).await);
    crate::serve_media::serve_media(
        &state,
        &req,
        fid_opt,
        crate::storage::main_id(&state),
        mid,
        workers,
        None,
        "public, max-age=31536000, immutable",
    )
    .await
}

pub(crate) async fn forward_and_delete(
    client: &grammers_client::Client,
    src: grammers_session::types::PeerRef,
    tgt: grammers_session::types::PeerRef,
    message_ids: &[i32],
) -> Result<(), String> {
    // Verify-then-delete: only remove the source messages once every
    // requested message has verifiably landed in the target. A partial
    // forward must never delete, or files end up in neither folder.
    let forwarded = client
        .forward_messages(tgt, message_ids, src)
        .await
        .map_err(|e| format!("Forward failed: {}", e))?;
    if forwarded.len() != message_ids.len() {
        return Err(format!(
            "Partial forward: {} of {} messages landed — source untouched",
            forwarded.len(),
            message_ids.len()
        ));
    }
    client
        .delete_messages(src, message_ids)
        .await
        .map_err(|e| format!("Delete failed: {}", e))?;
    Ok(())
}

pub async fn move_files(
    state: web::Data<AppState>,
    req: web::Json<MoveFilesRequest>,
) -> impl Responder {
    let client = match get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    if !req.message_ids.is_empty() && req.source_folder_id != req.target_folder_id {
        let src = match resolve_peer_ref(&client, req.source_folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
            Ok(p) => p,
            Err(e) => return HttpResponse::InternalServerError().body(e),
        };
        let tgt = match resolve_peer_ref(&client, req.target_folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
            Ok(p) => p,
            Err(e) => return HttpResponse::InternalServerError().body(e),
        };
        if let Err(e) = forward_and_delete(&client, src, tgt, &req.message_ids).await {
            return HttpResponse::InternalServerError().body(e);
        }
    }
    HttpResponse::Ok().json(true)
}

pub async fn copy_files(
    state: web::Data<AppState>,
    req: web::Json<CopyFilesRequest>,
) -> impl Responder {
    let client = match get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    if !req.message_ids.is_empty() && req.source_folder_id != req.target_folder_id {
        let src = match resolve_peer_ref(&client, req.source_folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
            Ok(p) => p,
            Err(e) => return HttpResponse::InternalServerError().body(e),
        };
        let tgt = match resolve_peer_ref(&client, req.target_folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
            Ok(p) => p,
            Err(e) => return HttpResponse::InternalServerError().body(e),
        };
        if let Err(e) = client
            .forward_messages(tgt, &req.message_ids, src)
            .await
        {
            return HttpResponse::InternalServerError().body(format!("Copy failed: {}", e));
        }
    }
    HttpResponse::Ok().json(true)
}

pub(crate) fn extract_search_result(msg: grammers_tl_types::enums::Message) -> Option<FileMetadata> {
    let m = match msg {
        grammers_tl_types::enums::Message::Message(m) => m,
        _ => return None,
    };
    let media = m.media?;
    let doc = match media {
        grammers_tl_types::enums::MessageMedia::Document(d) => d.document?,
        _ => return None,
    };
    let doc = match doc {
        grammers_tl_types::enums::Document::Document(d) => d,
        _ => return None,
    };
    let name = doc
        .attributes
        .iter()
        .find_map(|a| match a {
            grammers_tl_types::enums::DocumentAttribute::Filename(f) => {
                Some(f.file_name.clone())
            }
            _ => None,
        })
        .unwrap_or_else(|| "Unknown".into());
    let ext = std::path::Path::new(&name)
        .extension()
        .and_then(|o| o.to_str())
        .map(|s| s.to_string());
    let fid = match m.peer_id {
        grammers_tl_types::enums::Peer::Channel(c) => Some(c.channel_id as i64),
        _ => None,
    };
    Some(FileMetadata {
        id: m.id as i64,
        folder_id: fid,
        name,
        size: doc.size as u64,
        mime_type: Some(doc.mime_type.clone()),
        file_ext: ext,
        created_at: m.date.to_string(),
        icon_type: "file".into(),
    })
}

pub async fn search_files(
    state: web::Data<AppState>,
    query: web::Query<SearchRequest>,
) -> impl Responder {
    let client = match get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    use grammers_tl_types as tl;
    let result = client
        .invoke(&tl::functions::messages::SearchGlobal {
            q: query.query.clone(),
            filter: tl::enums::MessagesFilter::InputMessagesFilterDocument,
            min_date: 0,
            max_date: 0,
            offset_rate: 0,
            offset_peer: tl::enums::InputPeer::Empty,
            offset_id: 0,
            limit: GLOBAL_SEARCH_PAGE_SIZE,
            folder_id: None,
            broadcasts_only: false,
            groups_only: false,
            users_only: false,
        })
        .await;
    let messages: Vec<tl::enums::Message> = match result {
        Ok(tl::enums::messages::Messages::Messages(msgs)) => msgs.messages,
        Ok(tl::enums::messages::Messages::Slice(msgs)) => msgs.messages,
        _ => Vec::new(),
    };
    let mut files: Vec<FileMetadata> = messages
        .into_iter()
        .filter_map(extract_search_result)
        .collect();
    apply_search_filters(&mut files, &query);
    HttpResponse::Ok().json(files)
}

/// Post-filters shared by the master and org search endpoints (type, size,
/// date). Extracted so both scopes stay behavior-identical; pure, unit-tested
/// in `tests`.
pub(crate) fn apply_search_filters(files: &mut Vec<FileMetadata>, query: &SearchRequest) {
    if let Some(t) = query.file_type.clone() {
        let t = t.to_lowercase();
        files.retain(|f| {
            let name = f.name.to_lowercase();
            let ext = f.file_ext.clone().unwrap_or_default().to_lowercase();
            let mime = f.mime_type.clone().unwrap_or_default().to_lowercase();
            match t.as_str() {
                "pdf" => ext == "pdf" || mime.contains("pdf"),
                "image" | "images" | "photo" => mime.starts_with("image/") || ["jpg","jpeg","png","gif","webp","svg"].contains(&ext.as_str()),
                "video" => mime.starts_with("video/") || ["mp4","mkv","mov","avi","webm"].contains(&ext.as_str()),
                "audio" => mime.starts_with("audio/") || ["mp3","wav","ogg","flac","m4a"].contains(&ext.as_str()),
                "doc" => ["doc","docx","txt","md","rtf","odt"].contains(&ext.as_str()),
                "archive" => ["zip","rar","7z","tar","gz"].contains(&ext.as_str()),
                _ => name.contains(&t) || ext == t || mime.contains(&t),
            }
        });
    }
    if let Some(min) = query.min_size { files.retain(|f| f.size >= min); }
    if let Some(max) = query.max_size { files.retain(|f| f.size <= max); }
    if let Some(after) = query.after.clone() {
        files.retain(|f| f.created_at >= after);
    }
    if let Some(before) = query.before.clone() {
        files.retain(|f| f.created_at <= before);
    }
}

pub async fn file_hash(
    state: web::Data<AppState>,
    path: web::Path<(i64, i32)>,
) -> impl Responder {
    let (fid, mid) = path.into_inner();
    let fid_opt = if fid == 0 { None } else { Some(fid) };
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::Unauthorized().body(e),
    };
    let peer = match crate::utils::resolve_peer_ref(&client, fid_opt.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let msgs = match client.get_messages_by_id(peer, &[mid]).await {
        Ok(m) => m,
        Err(e) => return HttpResponse::InternalServerError().body(e.to_string()),
    };
    let msg = match msgs.into_iter().flatten().next() {
        Some(m) => m,
        None => return HttpResponse::NotFound().body("Not found"),
    };
    let media = match msg.media() {
        Some(m) => m,
        None => return HttpResponse::NotFound().body("No media"),
    };
    let workers = crate::fast_transfer::worker_count_for(crate::tier::premium_cached(&state).await);
    let stream = crate::fast_transfer::download_stream(&client, media, workers);
    let mut stream = std::pin::pin!(stream);
    use futures::StreamExt;
    let mut hasher = Sha256::new();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(b) => hasher.update(&b),
            Err(e) => return HttpResponse::InternalServerError().body(e.to_string()),
        }
    }
    let hex = hex::encode(hasher.finalize());
    HttpResponse::Ok().json(serde_json::json!({ "hash": hex }))
}

pub async fn get_bandwidth() -> impl Responder {
    HttpResponse::Ok().json(BandwidthStats {
        up_bytes: 0,
        down_bytes: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn global_search_page_size_is_doubled() {
        assert_eq!(GLOBAL_SEARCH_PAGE_SIZE, 50 * 2);
    }

    #[test]
    fn bandwidth_returns_zeroes() {
        let stats = BandwidthStats { up_bytes: 0, down_bytes: 0 };
        let json = serde_json::to_string(&stats).unwrap();
        assert!(json.contains("up_bytes"));
        assert!(json.contains("down_bytes"));
    }

    fn sample(name: &str, size: u64, ext: &str) -> FileMetadata {
        FileMetadata {
            id: 1,
            folder_id: None,
            name: name.into(),
            size,
            mime_type: Some("application/octet-stream".into()),
            file_ext: Some(ext.into()),
            created_at: "2026-01-01T00:00:00".into(),
            icon_type: "file".into(),
        }
    }

    #[test]
    fn search_filters_apply_type_size_and_date() {
        let mut files = vec![
            sample("a.pdf", 100, "pdf"),
            sample("b.zip", 500, "zip"),
            sample("c.pdf", 5000, "pdf"),
        ];
        // Type filter keeps both PDFs.
        let q = SearchRequest { query: String::new(), file_type: Some("PDF".into()), min_size: None, max_size: None, after: None, before: None };
        apply_search_filters(&mut files, &q);
        assert_eq!(files.len(), 2);
        assert!(files.iter().all(|f| f.name.ends_with(".pdf")));

        // Size filter then trims to the small PDF.
        let q = SearchRequest { query: String::new(), file_type: None, min_size: None, max_size: Some(1000), after: None, before: None };
        apply_search_filters(&mut files, &q);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].name, "a.pdf");

        // Date window excludes everything outside it.
        let q = SearchRequest { query: String::new(), file_type: None, min_size: None, max_size: None, after: Some("2027-01-01".into()), before: None };
        apply_search_filters(&mut files, &q);
        assert!(files.is_empty());
    }

    #[test]
    fn search_filters_pass_everything_when_no_filters() {
        let mut files = vec![sample("a.pdf", 1, "pdf"), sample("b.mp4", 2, "mp4")];
        let q = SearchRequest { query: "anything".into(), file_type: None, min_size: None, max_size: None, after: None, before: None };
        apply_search_filters(&mut files, &q);
        assert_eq!(files.len(), 2);
    }
}
