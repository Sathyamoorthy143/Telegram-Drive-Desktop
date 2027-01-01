# Multi-Device Architecture

One backend, one database, three clients: **web**, **desktop (Tauri 2)** and
**mobile (Tauri 2 Android / iOS PWA)**. All of them use the same canonical
frontend build (`web/frontend`) and the same API (`web/backend`).

```
        Web (Cloudflare Pages / PWA)      Desktop (Tauri 2)      Mobile (Tauri 2 / PWA)
                     └───────────────────────────┼───────────────────────┘
                                                 │  HTTPS + Authorization: Bearer <device token>
                                                 ▼
                              web/backend  (Render Free, single instance)
                          ┌──────────────────────────┼──────────────────────────┐
                          ▼                          ▼                          ▼
                 Supabase Postgres            Telegram MTProto              SSE /events
              device_sessions, metadata     one shared account client     in-process broadcast
```

## Identity model

| Concept | Stored in | Notes |
|---|---|---|
| Master account | `telegram_sessions` (session blob) | One Telegram login for the whole server; restored after restarts by `auth.rs`/`supabase.rs` |
| Login flow (OTP) | `tg_login_flows` keyed by `flow_id` | Lets several devices start OTP login at the same time without overwriting each other |
| Device session | `device_sessions` | `token_hash = sha256(opaque token)`, `scope` = `master` or org id, `subject_id` = member id, `role`, device metadata, sliding `expires_at`, `revoked_at` |
| Legacy org session | in-memory `org_sessions` (fallback when Supabase is not configured) | Still honoured; DB sessions take precedence |

### Token lifecycle

1. **Master:** `POST /api/admin/master-unlock` (password) → `{ ok, token, device_id }`.
2. **Org member:** `POST /api/org/{id}/login` → `{ token, device_id, ... }`.
3. Client stores the token:
   - web: `localStorage` (key `td_device_token`), sent as
     `Authorization: Bearer <token>` and `X-Device-Platform: web|desktop|mobile`.
   - desktop/mobile: OS secure storage via the platform adapter
     (`web/frontend/src/lib/platform.ts`), same header.
4. The backend hashes the token, loads the session, checks `revoked_at`,
   `expires_at`, and (org) re-checks the member's role at most every 5 minutes.
   Device metadata (`last_seen_at`) is refreshed lazily.
5. `POST /api/auth/logout` revokes this device; `POST /api/auth/logout-all`
   revokes every device of the same subject; `DELETE /api/auth/devices/{id}`
   revokes one device (from any other signed-in device).
6. A revoked/expired token receives `401` with `{"error":"device session revoked"}`
   so clients immediately return to sign-in.

### Backward compatibility

- `STRICT_DEVICE_AUTH=false` (default): requests without a bearer token still
  work the old way (master is considered connected when the Telegram client is
  live). This keeps older shells working.
- `STRICT_DEVICE_AUTH=true`: every non-public `/api/*` route requires a valid
  device token. Recommended once all clients are updated.
- A supplied but invalid/revoked token is always rejected (`401`), even in
  non-strict mode.

## Scope & tenant isolation

Every metadata row belongs to a **scope**: `master` for the master drive, or
the org UUID for an organization. Tables with a `scope` column:
`file_favorites`, `file_recents`, `file_tags`, `file_versions`, `activity_logs`,
`shared_links`, `user_settings` (via `scope` in requests). The backend derives
the scope from the device session — never from client-supplied data.

Org permissions are enforced in the backend:

| Action | viewer | editor | admin | owner | Folder grant |
|---|---|---|---|---|---|
| list / preview / thumbnail | ✅ | ✅ | ✅ | ✅ | `view` |
| download / stream | ✅ | ✅ | ✅ | ✅ | `read` |
| upload / delete / mkdir / trash / move / copy / rename | ❌ | ✅ | ✅ | ✅ | `write` |
| members / settings / grants / audit | ❌ | ❌ | ✅ | ✅ | — |

A row in `org_folder_grants` **replaces** the member's org role for that
subfolder only.

## Realtime

`GET /api/events` is an SSE stream. The backend broadcasts in-process events:
`file.uploaded`, `file.deleted`, `file.restored`, `file.moved`, `folder.updated`,
`session.revoked`, `org.alert`. Clients invalidate the relevant TanStack Query
keys. The trash purge watchers and the SSE relay only work on the single Render
instance (by design).

## Offline

- `web/frontend/public/sw.js` caches the app shell and API GETs (network-first,
  cached fallback when offline).
- Upload sessions persist resumable state in `src/lib/uploadSession.ts`.
- Thumbnails are cached client-side in `src/lib/thumbnailCache.ts`.
- Folder listings snapshot to IndexedDB (`src/lib/offline/db.ts`, tier-2
  fallback behind the localStorage cache) with a 24 h TTL.

## Platform shells

| Shell | Path | Notes |
|---|---|---|
| Web / PWA | `web/frontend` | Cloudflare Pages, manifest + service worker, installable on Android/iOS |
| Android | `web/frontend/android` (Capacitor) | Wraps the same web build; built in CI and attached to GitHub Releases as `Telegram-Drive-Android-<ver>.apk` |
| Windows / Linux / macOS | `app/` (Tauri 2) | Separate local shell that talks to Telegram directly through its own Rust backend. It does not use `web/backend` or Supabase, so cloud-only features (org mode, share links, versions) are not in it yet. |
