-- 005: multi-device sessions.
--
-- Backs web/backend/src/sessions.rs: every signed-in device (web, desktop,
-- mobile) gets its own opaque token; only sha256(token) is stored here, so
-- sessions survive Render restarts/sleep and can be revoked individually
-- ("Devices" panel, /api/auth/devices).
--
-- Run in the Supabase SQL editor. Idempotent.
-- Referenced by docs/MULTI_DEVICE_ARCHITECTURE.md and docs/FREE_TIER_BUDGET.md.

create extension if not exists "pgcrypto";

create table if not exists public.device_sessions (
  id uuid primary key default gen_random_uuid(),
  -- sha256 hex of the opaque 256-bit token; the raw token is never stored.
  token_hash text not null unique,
  -- 'master' or the organization uuid (text) — what the row is scoped to.
  scope text not null,
  subject_type text not null check (subject_type in ('master', 'org_member')),
  -- org_members.id; NULL for master sessions (Postgres rejects '' for uuid).
  subject_id uuid,
  -- 'viewer' | 'editor' | 'admin' | 'owner' (org members; refreshed lazily).
  role text,
  username text not null default '',
  device_name text not null default '',
  platform text not null default 'web', -- 'web' | 'desktop' | 'mobile'
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  -- Sliding expiry (DEVICE_SESSION_TTL_SECS, default 30 days).
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists device_sessions_token_hash_idx
  on public.device_sessions (token_hash);
create index if not exists device_sessions_subject_idx
  on public.device_sessions (scope, subject_type, subject_id);
create index if not exists device_sessions_expires_idx
  on public.device_sessions (expires_at);

-- Service-role only: the frontend never talks to Supabase directly, and the
-- token hash is a credential equivalent.
alter table public.device_sessions enable row level security;

drop policy if exists "device_sessions_no_anon" on public.device_sessions;
create policy "device_sessions_no_anon" on public.device_sessions
  for all using (false) with check (false);
