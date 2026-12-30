//! In-memory token-bucket rate limiting for sensitive endpoints.
//!
//! Render's free tier runs a single backend instance, so an in-process limiter
//! is authoritative. Buckets are keyed by `scope:client` (e.g. `login:1.2.3.4`)
//! and refill continuously; a full bucket allows `capacity` immediate hits
//! (burst) and then refills at `per_sec` tokens per second.
//!
//! Used by auth/login/unlock handlers to stop credential stuffing and
//! Telegram flood abuse without any paid infrastructure.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use actix_web::HttpRequest;

/// Hard cap on tracked keys so a spoofed-header flood cannot grow memory
/// without bound. Oldest entries are evicted when exceeded.
const MAX_KEYS: usize = 20_000;
/// Idle buckets are swept after this long.
const IDLE_EVICT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone)]
struct Bucket {
    tokens: f64,
    last: Instant,
    capacity: f64,
    refill_per_sec: f64,
}

impl Bucket {
    fn new(capacity: f64, refill_per_sec: f64, now: Instant) -> Self {
        Self {
            tokens: capacity,
            last: now,
            capacity,
            refill_per_sec,
        }
    }

    /// Consume one token if available. Returns true when the request is allowed.
    fn take(&mut self, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.last).as_secs_f64();
        self.last = now;
        self.tokens = (self.tokens + elapsed * self.refill_per_sec).min(self.capacity);
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

#[derive(Default)]
struct Limiter {
    buckets: HashMap<String, Bucket>,
    last_sweep: Option<Instant>,
}

impl Limiter {
    fn check(&mut self, key: &str, capacity: f64, refill_per_sec: f64, now: Instant) -> bool {
        // Sweep idle buckets occasionally.
        let due = match self.last_sweep {
            None => true,
            Some(t) => now.saturating_duration_since(t) > Duration::from_secs(60),
        };
        if due {
            self.buckets
                .retain(|_, b| now.saturating_duration_since(b.last) < IDLE_EVICT);
            self.last_sweep = Some(now);
        }
        if self.buckets.len() >= MAX_KEYS && !self.buckets.contains_key(key) {
            // Evict the least-recently-used-ish entry (oldest `last`).
            if let Some(oldest) = self
                .buckets
                .iter()
                .min_by_key(|(_, b)| b.last)
                .map(|(k, _)| k.clone())
            {
                self.buckets.remove(&oldest);
            }
        }
        let bucket = self
            .buckets
            .entry(key.to_string())
            .or_insert_with(|| Bucket::new(capacity, refill_per_sec, now));
        // If limits changed for the same key (different caller), refresh them.
        bucket.capacity = capacity;
        bucket.refill_per_sec = refill_per_sec;
        bucket.take(now)
    }
}

static GLOBAL: OnceLock<Mutex<Limiter>> = OnceLock::new();

fn global() -> &'static Mutex<Limiter> {
    GLOBAL.get_or_init(|| Mutex::new(Limiter::default()))
}

/// Returns true when the request is allowed. `scope` separates independent
/// budgets (e.g. `login`, `unlock`, `upload`), `client` identifies the caller
/// (IP or `ip:account`).
pub fn allow(scope: &str, client: &str, capacity: f64, refill_per_sec: f64) -> bool {
    let key = format!("{}:{}", scope, client);
    match global().lock() {
        Ok(mut g) => g.check(&key, capacity, refill_per_sec, Instant::now()),
        Err(poisoned) => {
            // Recover the guard; never fail closed on a poisoned mutex.
            let mut g = poisoned.into_inner();
            g.check(&key, capacity, refill_per_sec, Instant::now())
        }
    }
}

/// Best-effort client IP: first hop of `X-Forwarded-For` when present (Render
/// sits behind a proxy), otherwise the socket peer address.
pub fn client_ip(req: &HttpRequest) -> String {
    if let Some(xff) = req
        .headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
    {
        if let Some(first) = xff.split(',').next() {
            let ip = first.trim();
            if !ip.is_empty() {
                return ip.to_string();
            }
        }
    }
    req.peer_addr()
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|| "unknown".into())
}

/// Best-effort platform label sent by clients (`X-Device-Platform`), clamped
/// to a small known set so it is safe to store in the database.
pub fn device_platform(req: &HttpRequest) -> String {
    let raw = req
        .headers()
        .get("x-device-platform")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    match raw.as_str() {
        "web" | "desktop" | "mobile" => raw,
        _ => "web".into(),
    }
}

/// Best-effort human-friendly device label from `X-Device-Name` or the
/// User-Agent, clamped to 64 chars.
pub fn device_name(req: &HttpRequest) -> String {
    let explicit = req
        .headers()
        .get("x-device-name")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let name = explicit.unwrap_or_else(|| {
        let ua = req
            .headers()
            .get(actix_web::http::header::USER_AGENT)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("Unknown device");
        ua.chars().take(64).collect()
    });
    name.chars().take(64).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bucket_allows_burst_then_blocks() {
        let t0 = Instant::now();
        let mut b = Bucket::new(3.0, 0.5, t0);
        assert!(b.take(t0));
        assert!(b.take(t0));
        assert!(b.take(t0));
        assert!(!b.take(t0), "4th immediate request must be limited");
    }

    #[test]
    fn bucket_refills_over_time() {
        let t0 = Instant::now();
        let mut b = Bucket::new(2.0, 1.0, t0);
        assert!(b.take(t0));
        assert!(b.take(t0));
        assert!(!b.take(t0));
        // One second later one token has refilled.
        assert!(b.take(t0 + Duration::from_secs(1)));
        assert!(!b.take(t0 + Duration::from_secs(1)));
        // Long wait is capped at capacity.
        let later = t0 + Duration::from_secs(3600);
        assert!(b.take(later));
        assert!(b.take(later));
        assert!(!b.take(later));
    }

    #[test]
    fn limiter_keeps_scopes_independent() {
        let now = Instant::now();
        let mut l = Limiter::default();
        assert!(l.check("login:a", 1.0, 0.0, now));
        assert!(!l.check("login:a", 1.0, 0.0, now));
        assert!(l.check("login:b", 1.0, 0.0, now));
        assert!(l.check("unlock:a", 1.0, 0.0, now));
    }

    #[test]
    fn client_ip_prefers_first_forwarded_hop() {
        let req = actix_web::test::TestRequest::default()
            .insert_header(("X-Forwarded-For", "203.0.113.9, 10.0.0.1"))
            .to_http_request();
        assert_eq!(client_ip(&req), "203.0.113.9");
    }

    #[test]
    fn platform_is_clamped() {
        let ok = actix_web::test::TestRequest::default()
            .insert_header(("X-Device-Platform", "mobile"))
            .to_http_request();
        assert_eq!(device_platform(&ok), "mobile");
        let bad = actix_web::test::TestRequest::default()
            .insert_header(("X-Device-Platform", "<script>"))
            .to_http_request();
        assert_eq!(device_platform(&bad), "web");
    }

    #[test]
    fn device_name_is_clamped() {
        let req = actix_web::test::TestRequest::default()
            .insert_header(("X-Device-Name", "x".repeat(200)))
            .to_http_request();
        assert_eq!(device_name(&req).len(), 64);
    }
}
