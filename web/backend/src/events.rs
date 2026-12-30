//! In-process event bus + Server-Sent Events endpoint for realtime device sync.
//!
//! Single-instance deployments (Render Free) make an in-process broadcast
//! authoritative. Clients open `GET /api/events` once and receive:
//!   event: file.uploaded   data: {"kind":..,"scope":..,"payload":{..}}
//!   event: session.revoked data: ...
//! A comment heartbeat every 25 s keeps proxies from closing idle streams.

use std::time::Duration;

use actix_web::{web, HttpRequest, HttpResponse};
use serde::Serialize;
use tokio::sync::broadcast;

use crate::AppState;

/// Max concurrent SSE streams per backend instance (bounded for Render Free).
pub const MAX_SSE_CLIENTS: usize = 32;
const HEARTBEAT_SECS: u64 = 25;
const CHANNEL_CAPACITY: usize = 256;

#[derive(Clone, Debug, Serialize)]
pub struct ServerEvent {
    pub kind: String,
    /// When set, only devices signed into this scope receive the event.
    pub scope: Option<String>,
    pub payload: serde_json::Value,
}

pub type EventBus = broadcast::Sender<ServerEvent>;

pub fn channel() -> EventBus {
    broadcast::channel(CHANNEL_CAPACITY).0
}

/// Broadcast an event. Never fails a caller: with no subscribers `send`
/// simply returns `Err`, which is ignored.
pub fn publish(state: &AppState, kind: &str, scope: Option<&str>, payload: serde_json::Value) {
    let _ = state.events.send(ServerEvent {
        kind: kind.to_string(),
        scope: scope.map(|s| s.to_string()),
        payload,
    });
}

/// Decide whether an event scoped to `event_scope` is visible to a subscriber
/// whose session scope is `subscriber_scope`.
///
/// - Unscoped events (`None`) are global and visible to everyone.
/// - A subscriber with a known scope only receives events for that scope.
/// - An unauthenticated subscriber (public share page) receives no scoped
///   events, only global ones.
pub fn event_visible(subscriber_scope: Option<&str>, event_scope: Option<&str>) -> bool {
    match (subscriber_scope, event_scope) {
        (_, None) => true,
        (Some(sub), Some(ev)) => sub == ev,
        (None, Some(_)) => false,
    }
}

/// `GET /api/events` — SSE stream. Optional bearer/org token narrows the
/// stream to the caller's scope.
pub async fn sse(state: web::Data<AppState>, req: HttpRequest) -> HttpResponse {
    let subscriber_scope: Option<String> = match crate::sessions::identity_from_request(&req).await {
        crate::sessions::TokenState::Valid(sess) => Some(sess.scope),
        _ => None,
    };

    let permit = match state.sse_slots.clone().try_acquire_owned() {
        Ok(p) => p,
        Err(_) => {
            return HttpResponse::ServiceUnavailable()
                .insert_header(("Retry-After", "10"))
                .body("too many event streams; retry shortly")
        }
    };

    let mut rx = state.events.subscribe();
    let stream = async_stream::stream! {
        // Holding the owned permit inside the stream releases the slot as
        // soon as the client disconnects and the stream is dropped.
        let _permit: tokio::sync::OwnedSemaphorePermit = permit;
        yield Ok::<_, actix_web::Error>(web::Bytes::from_static(b": connected\n\n"));
        loop {
            tokio::select! {
                msg = rx.recv() => match msg {
                    Ok(ev) => {
                        if !event_visible(subscriber_scope.as_deref(), ev.scope.as_deref()) {
                            continue;
                        }
                        let payload = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".into());
                        let frame = format!("event: {}\ndata: {}\n\n", ev.kind, payload);
                        yield Ok(web::Bytes::from(frame));
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                _ = tokio::time::sleep(Duration::from_secs(HEARTBEAT_SECS)) => {
                    yield Ok(web::Bytes::from_static(b": ping\n\n"));
                }
            }
        }
    };

    HttpResponse::Ok()
        .content_type("text/event-stream; charset=utf-8")
        .insert_header(("Cache-Control", "no-cache, no-transform"))
        .insert_header(("X-Accel-Buffering", "no"))
        .streaming(stream)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scoped_events_only_reach_same_scope() {
        assert!(event_visible(Some("master"), Some("master")));
        assert!(!event_visible(Some("master"), Some("org-1")));
        assert!(!event_visible(Some("org-1"), Some("org-2")));
        assert!(event_visible(Some("org-1"), Some("org-1")));
    }

    #[test]
    fn global_events_reach_everyone_but_scoped_events_need_a_scope() {
        assert!(event_visible(None, None));
        assert!(event_visible(Some("master"), None));
        assert!(!event_visible(None, Some("master")));
    }

    #[test]
    fn publish_without_subscribers_is_a_noop() {
        let (tx, rx) = broadcast::channel::<ServerEvent>(4);
        drop(rx);
        let _ = tx.send(ServerEvent {
            kind: "file.uploaded".into(),
            scope: Some("master".into()),
            payload: serde_json::json!({"name": "a.txt"}),
        });
        // Receiver dropped: publish tolerates it.
        assert!(tx.send(ServerEvent {
            kind: "x".into(),
            scope: None,
            payload: serde_json::Value::Null,
        }).is_err());
    }
}
