#![allow(unused_variables, unused_imports)]
use actix_web::{web, HttpRequest, HttpResponse, Responder};
use crate::AppState;

fn webdav_enabled() -> bool {
    std::env::var("WEBDAV_ENABLED").ok().map(|s| s == "true" || s == "1").unwrap_or(false)
}

fn auth_ok(req: &HttpRequest) -> bool {
    let expected = std::env::var("WEBDAV_PASSWORD").ok();
    match expected {
        None => true,
        Some(pw) => {
            // Basic auth: password must match (username ignored).
            if let Some(h) = req.headers().get("Authorization") {
                if let Ok(s) = h.to_str() {
                    if let Some(b64) = s.strip_prefix("Basic ") {
                        use base64::Engine;
                        if let Ok(dec) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) {
                            if let Ok(creds) = String::from_utf8(dec) {
                                let pass = creds.split_once(':').map(|(_, p)| p).unwrap_or(&creds);
                                return pass == pw;
                            }
                        }
                    }
                    // Bearer token accepted as-is.
                    if let Some(tok) = s.strip_prefix("Bearer ") {
                        return tok.trim() == pw;
                    }
                }
            }
            false
        }
    }
}

fn not_enabled() -> HttpResponse {
    HttpResponse::ServiceUnavailable().body("WebDAV disabled (set WEBDAV_ENABLED=true)")
}

fn unauthorized() -> HttpResponse {
    HttpResponse::Unauthorized()
        .insert_header(("WWW-Authenticate", "Basic realm=\"telegram-drive\""))
        .body("Unauthorized")
}

/// Resolve a WebDAV path to (folder_id, optional message_id, is_collection).
/// Path segments are matched by name against the current folder's contents.
async fn resolve_path(
    state: &web::Data<AppState>,
    client: &grammers_client::Client,
    path: &str,
) -> Option<(Option<i64>, Option<i32>, bool)> {
    // Empty/root -> Saved Messages (main channel), collection.
    let segments: Vec<&str> = path.trim_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    let mut folder_id: Option<i64> = None; // None => main channel
    if segments.is_empty() {
        return Some((folder_id, None, true));
    }
    // Walk segments; all but last must be folders.
    for (i, seg) in segments.iter().enumerate() {
        let is_last = i == segments.len() - 1;
        let peer = crate::utils::resolve_peer_ref(client, folder_id.or(crate::storage::main_id(state)), &state.peer_cache)
            .await
            .ok()?;
        let mut msgs = client.iter_messages(peer);
        let mut found_folder: Option<i64> = None;
        let mut found_msg: Option<i32> = None;
        let mut is_collection = false;
        while let Ok(Some(msg)) = msgs.next().await {
            if let Some(media) = msg.media() {
                let name = match &media {
                    grammers_client::media::Media::Document(d) => d.name().unwrap_or("").to_string(),
                    _ => String::new(),
                };
                if name == *seg {
                    // folders are represented by sub-channels? In this app folders are Telegram channels.
                    // Treat a message whose name matches as a file.
                    found_msg = Some(msg.id());
                    // Heuristic: if name has no extension and we're not last, treat as folder (channel id unknown).
                    break;
                }
            }
        }
        // This minimal implementation cannot resolve sub-folders by name to channel ids
        // (folders are separate channels). So only root-level files are addressable.
        if is_last {
            return Some((folder_id, found_msg, false));
        }
        // For intermediate segments we cannot resolve channel ids in this minimal build.
        return None;
    }
    Some((folder_id, None, true))
}

pub async fn propfind(req: HttpRequest, state: web::Data<AppState>, path: web::Path<String>) -> impl Responder {
    if !webdav_enabled() { return not_enabled(); }
    if !auth_ok(&req) { return unauthorized(); }
    let sub = path.into_inner();
    // Root listing of Saved Messages.
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let folder_id: Option<i64> = None;
    let peer = match crate::utils::resolve_peer_ref(&client, folder_id.or(crate::storage::main_id(&state)), &state.peer_cache).await {
        Ok(p) => p,
        Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let mut body = String::from("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<d:multistatus xmlns:d=\"DAV:\">\n");
    let mut msgs = client.iter_messages(peer);
    let mut count = 0;
    while let Ok(Some(msg)) = msgs.next().await {
        if count >= 200 { break; }
        if let Some(media) = msg.media() {
            let name = match &media {
                grammers_client::media::Media::Document(d) => d.name().unwrap_or("file").to_string(),
                _ => "file".to_string(),
            };
            let size = match &media {
                grammers_client::media::Media::Document(d) => d.size().unwrap_or(0),
                _ => 0,
            };
            body.push_str(&format!(
                "<d:response><d:href>/webdav/{}</d:href><d:propstat><d:prop><d:displayname>{}</d:displayname><d:getcontentlength>{}</d:getcontentlength><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>\n",
                xml_escape(&name), xml_escape(&name), size
            ));
            count += 1;
        }
    }
    body.push_str("</d:multistatus>\n");
    HttpResponse::MultiStatus()
        .content_type("application/xml; charset=utf-8")
        .body(body)
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

pub async fn get(req: HttpRequest, state: web::Data<AppState>, path: web::Path<String>) -> impl Responder {
    if !webdav_enabled() { return not_enabled(); }
    if !auth_ok(&req) { return unauthorized(); }
    let name = path.into_inner();
    let name = name.trim_start_matches('/');
    if name.is_empty() { return HttpResponse::BadRequest().body("Missing file name"); }
    // Find message by name in root.
    let client = match crate::auth::get_client(&state).await {
        Ok(c) => c, Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let peer = match crate::utils::resolve_peer_ref(&client, crate::storage::main_id(&state), &state.peer_cache).await {
        Ok(p) => p, Err(e) => return HttpResponse::InternalServerError().body(e),
    };
    let mut msgs = client.iter_messages(peer);
    while let Ok(Some(msg)) = msgs.next().await {
        if let Some(media) = msg.media() {
            let mname = match &media {
                grammers_client::media::Media::Document(d) => d.name().unwrap_or("").to_string(),
                _ => String::new(),
            };
            if mname == name {
                // Stream via existing serve_media? Simpler: return 501 pointing to download API.
                return HttpResponse::NotImplemented().body("Use /api/files/{fid}/{mid}/download");
            }
        }
    }
    HttpResponse::NotFound().body("Not found")
}

pub async fn put(req: HttpRequest, state: web::Data<AppState>, path: web::Path<String>, body: web::Payload) -> impl Responder {
    if !webdav_enabled() { return not_enabled(); }
    if !auth_ok(&req) { return unauthorized(); }
    let _ = (state, path, body);
    HttpResponse::NotImplemented().body("PUT not yet implemented")
}

pub async fn delete(req: HttpRequest, state: web::Data<AppState>, path: web::Path<String>) -> impl Responder {
    if !webdav_enabled() { return not_enabled(); }
    if !auth_ok(&req) { return unauthorized(); }
    let _ = (state, path);
    HttpResponse::NotImplemented().body("DELETE not yet implemented")
}

pub async fn mkcol(req: HttpRequest, state: web::Data<AppState>, path: web::Path<String>) -> impl Responder {
    if !webdav_enabled() { return not_enabled(); }
    if !auth_ok(&req) { return unauthorized(); }
    let _ = (state, path);
    HttpResponse::NotImplemented().body("MKCOL not yet implemented")
}

pub async fn options(_req: HttpRequest) -> impl Responder {
    HttpResponse::Ok()
        .insert_header(("Allow", "OPTIONS, GET, PUT, DELETE, PROPFIND, MKCOL"))
        .insert_header(("DAV", "1"))
        .finish()
}