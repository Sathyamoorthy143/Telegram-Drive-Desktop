# Free-Tier Budget & Guardrails

This project is designed to run **web + desktop + mobile concurrently** on a
single backend and a single database **without paying for hosting**. Every
component below has a hard free-tier envelope; the backend is responsible for
staying inside it.

> Limits change over time — verify against each provider's pricing page before
> relying on a number. The *guardrails* in the right-hand column are what the
> code enforces regardless.

## Service matrix

| Service | Free allowance (typical) | What we store / run there | Guardrail in code |
|---|---|---|---|
| **Supabase** (Postgres + REST) | 500 MB database, ~2–5 GB egress/mo, project pauses after ~7 days without activity | Metadata only: device sessions, org data, file metadata, favorites, recents, tags, versions, audit/activity logs, share links, session blobs | **No file bytes, ever.** Prune jobs keep small tables bounded. Keep-alive touches the DB so the project does not pause. Frontend never talks to Supabase directly. |
| **Render Free** (Web Service, Docker) | 512 MB RAM / 0.1 CPU, single instance, sleeps after 15 min idle (~30–60 s cold start), 750 instance-hours/mo, ~100 GB egress/mo | The one Rust Actix API. All Telegram media is proxied through it. | One instance (in-process SSE/rate-limit are valid). `keep_alive.rs` + GitHub Action ping. Client retries cold starts up to 90 s. Thumbnails cached in browser LRU + IndexedDB. `gzip`/`brotli` on JSON. Download semaphore = 3. |
| **Cloudflare Pages** | Unlimited static requests/bandwidth, 500 builds/mo | Canonical frontend build + PWA | Heavy vendors split into cache-stable chunks (`vite.config.ts`). Hashed assets get immutable cache headers. |
| **Telegram MTProto** | Free storage; 2 GB per file (4 GB with Premium); flood limits apply | **All file bytes** (channels). | Chunked/resumable upload, `FLOOD_WAIT` handling, per-device upload concurrency limits, backup-channel replication (`replicate.rs`). |
| **GitHub Actions + Releases** | Unlimited minutes for public repos; Releases bandwidth free | CI gates, desktop installers, Android APK, `latest.json` updater manifest | Release artifacts uploaded as workflow assets. |
| **Sentry** (optional) | ~5K events/mo | Frontend + backend error events | DSN env-gated; errors sampled; disabled by default. |
| **Web Push (VAPID)** | Free, self-hosted | Optional notifications | No third-party push service. |
| **AI (optional)** | Cloudflare Workers AI free daily quota, or user-supplied key | Summaries / OCR later | `AI_PROXY_URL` env-gated, off by default. |
| **Custom domain** | Not free (~$10/yr) | Optional branding | Default hosts are `*.pages.dev` / `*.onrender.com`. |
| **iOS native** | **Not free** (Apple Developer $99/yr) | — | Free path is the **installable PWA** on iOS. Native iOS build deferred. |
| **Android native** | APK sideload from GitHub Releases is free (Play Store is a $25 one-time fee) | Tauri 2 mobile shell | APK attached to GitHub Releases. |
| **Fallback always-on host** | Oracle Cloud Always Free VM (ARM, generous RAM/disk) | Same Docker image as Render | Documented in `docs/OPERATIONS.md`; no code change needed. |

## Database budget rules (500 MB Supabase)

All tables store **text/JSON metadata only**. The biggest rows are
`telegram_sessions.session_blob` (~10–50 KB base64 per master account) and
`device_sessions` (~0.3 KB per signed-in device).

The retention worker (`web/backend/src/retention.rs`) enforces:

| Table | Rule (env override) |
|---|---|
| `trash_items` / `org_trash` | Purged after `TRASH_RETENTION_DAYS` (default 30) |
| `file_recents` | Keep newest `RECENTS_MAX_PER_SCOPE` per scope (default 50) |
| `activity_logs` | Keep newest `ACTIVITY_MAX_PER_SCOPE` per scope (default 1000) |
| `org_audit_logs` | Delete rows older than `AUDIT_RETENTION_DAYS` (default 90) |
| `tg_login_flows` | Delete flows older than 15 minutes |
| `device_sessions` | Delete rows expired/revoked for > 30 days |
| Upload sessions | Delete stale sessions older than 7 days |

Disable the worker with `RETENTION_WORKER_ENABLED=false` (e.g. in tests).

## Bandwidth budget rules (Render ~100 GB/mo)

1. **JSON is compressed** (gzip/brotli) and paginated (`limit`/`offset`).
2. **Thumbnails**: browser LRU + `Cache-Control: immutable`; never re-fetched on
   every page visit; at most a handful of concurrent Telegram downloads.
3. **Media/streaming is the only large consumer** — a few hours of video can
   exhaust a monthly allowance. For heavy personal media use, run the same
   Docker image on the Oracle Always Free VM (no egress cap).
4. **SSE over polling**: one open stream per device instead of 5-second polls;
   TanStack Query `staleTime` 30 s + invalidation on SSE events.
5. **Offline cache** serves listings/thumbnails without hitting the API.

## Cold-start strategy (Render Free)

- `keep_alive.rs` self-pings every 4 minutes when `RENDER_EXTERNAL_URL` is set
  (and `.github/workflows/render-keep-alive.yml` pings from CI as a backup).
- Frontend boot uses `withTimeout` and retries idempotent GETs on
  `502/503/504`/network error — cold start can take 30–60 s.
- All signed-in state is in Supabase, so a restart never logs devices out.

## Free-tier feature decisions

| Feature | Free-tier approach |
|---|---|
| Concurrent devices | Device sessions in Supabase; one shared Telegram client |
| Realtime updates | Server-Sent Events (in-process broadcast, single instance) |
| Offline access | Service worker + IndexedDB (client-side, no cost) |
| Push notifications | Web Push (VAPID) — desktop/PWA/Android |
| Mobile app | PWA for everyone + Android APK (Tauri 2) |
| Desktop app | Tauri 2 shell (signed auto-update via GitHub Releases, minisign keys are free) |
| Error monitoring | Sentry free tier (env-gated) |
| Uptime | GitHub Actions schedule + keep-alive |
| Backups of metadata | Supabase free tier + periodic `pg_dump` via a GitHub Action artifact (optional) |
