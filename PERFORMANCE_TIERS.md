# 📍 LIVE STATUS

> **Current focus:** cross-platform gaps — Android shell polish and Windows desktop parity
> **Tier 1:** ✅ COMPLETE
> **Tier 2:** ✅ COMPLETE
> **Tier 3:** ✅ mostly complete — E2E smoke test still a skipped skeleton
> **Tier 4:** ✅ core features built (Storage Insights, Duplicate Finder with deep scan, trash auto-purge, share upgrades, folder grants, Telegram bot, WebDAV gateway)
> **Tests:** `web/backend` cargo tests, `web/frontend` vitest + tsc run in CI; Windows app has no test runner yet

---

# Tier 2 — Experience ✅

- [x] #1 Bundle diet — heavy export/editor libs are lazy-loaded; vendor chunks split in `web/frontend/vite.config.ts`
- [x] #2 Thumbnails — frontend LRU cache + lazy images; backend sets cache headers
- [x] #3 Backend compression — actix `Compression` (gzip/brotli) skips media and 206 responses
- [x] #4 HTTP Range for previews — backend supports Range/206; text preview fetches the first 256 KB
- [x] #5 React Query tuning — 30 s staleTime, `keepPreviousData`, optimistic star toggle
- [x] #6 Grid virtualization — one `useVirtualizer` over grouped rows
- [x] #7 Fast transfer — `fast_transfer.rs` (`forward_and_delete`, worker count)
- [x] #8 Command palette — shared `shared/ui/CommandPalette.tsx` (Ctrl/⌘+K)
- [x] #9 Upload manager — resume after reload, conflict dialog, folder structure, retry (`uploadQueue.ts`, `useUploadEngine.ts`)
- [x] #10 Download experience — folder ZIP, resume, batch
- [x] #11 Selection and bulk actions — marquee, shift-range, status bar
- [x] #12 Preview polish — PDF dark mode toggle
- [x] #13 Accessibility — dialogs have roles/aria labels; mobile sidebar drawer; long-press menus on cards
- [x] #14 Per-folder view memory — `td_view:` keys
- [x] #15 Offline-first shell — `web/frontend/public/sw.js` caches the app shell and API GETs

# Tier 3 — Reliability & Operations ✅

- [x] #16 Schema self-check — `GET /api/schema/check` + shared `SchemaBanner`
- [x] #17 Rate limiting + `/metrics` + JSON logs — `ratelimit.rs`, `metrics.rs`
- [x] #18 CI test gate — `.github/workflows/ci-test-gate.yml` (web backend, web frontend)
- [ ] #19 E2E smoke test — skipped skeleton in `e2e/tests/smoke.spec.ts`; needs a live backend and Telegram session to run
- [x] #20 Error monitoring — backend Sentry is env-gated (`SENTRY_DSN`); keep-alive pings cover uptime

# Tier 4 — Differentiating Features ✅

- [x] Storage Insights — shared `shared/ui/StorageInsights`
- [x] Duplicate Finder — shared `shared/ui/DuplicateFinder` with "Deep scan" content hash (`/api/files/{fid}/{mid}/hash`)
- [x] Auto-purge trash + retention — `web/backend/src/trash.rs` watch loops, `trash_retention_days` setting
- [x] Share upgrades — QR code, custom slug, max views, password, expiry, role (`share.rs`, `ShareResultModal.tsx`)
- [x] Folder shares with role grants — `org_folder_grants` routes under `/api/org/{id}/grants`
- [x] Telegram bot commands — `web/backend/src/bot.rs`
- [x] WebDAV gateway — `web/backend/src/webdav.rs`, routes under `/webdav/{path}`

---

# 🔜 Remaining work

## Platform gaps

- [ ] **Windows app parity** — the desktop app (`app/`) still lacks trash, stars, tags, share links and versions. Add local trash/stars/tags first, or point the desktop shell at the shared backend.
- [ ] **Android shell** — hardware Back button handling, share target, touch target sizes, background upload keep-awake (`web/frontend/android`, `MainActivity.java`).
- [ ] **Windows tests** — add a vitest setup for `app/`.
- [ ] **E2E smoke test** — fill in `e2e/tests/smoke.spec.ts` and run it manually before releases.
- [ ] **Legacy `web-server/`** — old all-in-one copy. It is no longer in CI; archive or delete when safe.
- [ ] **Frontend Sentry** — backend has optional Sentry; frontend wiring is still pending.
