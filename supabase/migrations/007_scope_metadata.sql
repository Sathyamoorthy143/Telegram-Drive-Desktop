-- 007: tenant scoping for file metadata + share-link upgrade columns.
--
-- (006 was taken by the suggestions feature; this is the scope migration
-- planned as "006_scope_metadata" in docs/MULTI_DEVICE_ARCHITECTURE.md.)
--
-- Every metadata row gets a `scope` ('master' or an organization uuid) so
-- favorites/recents/tags/versions/activity/shares are isolated per tenant
-- instead of leaking across everyone sharing the database. Existing rows
-- belong to the master drive and are backfilled with 'master'.
--
-- Also adds the shared_links columns that web/backend/src/share.rs already
-- writes (custom slug, view cap, share role) — without them share creation
-- silently skips the row on older schemas.
--
-- Run in the Supabase SQL editor. Idempotent.

-- ============ 1. scope columns (backfill existing rows with 'master') ============
alter table public.file_favorites add column if not exists scope text not null default 'master';
alter table public.file_recents    add column if not exists scope text not null default 'master';
alter table public.file_tags       add column if not exists scope text not null default 'master';
alter table public.activity_logs   add column if not exists scope text not null default 'master';
alter table public.file_versions   add column if not exists scope text not null default 'master';
alter table public.shared_links    add column if not exists scope text not null default 'master';

-- ============ 2. share-link upgrade columns (share.rs) ============
alter table public.shared_links add column if not exists custom_slug text;
alter table public.shared_links add column if not exists max_views integer;
alter table public.shared_links add column if not exists role text not null default 'download';
-- Custom slugs must be unique; plain unique() would block multiple NULLs on
-- some configurations, so use a partial index.
create unique index if not exists shared_links_custom_slug_idx
  on public.shared_links (custom_slug) where custom_slug is not null;

-- ============ 3. composite PKs include scope ============
-- The same Telegram message can be starred/tagged by the master drive and by
-- any number of orgs independently, so (scope, message_id, folder_id) is the
-- real identity. Postgres PK columns are implicitly NOT NULL; folder_id was
-- already part of the original PKs, so nothing nullable is affected.
alter table public.file_favorites drop constraint if exists file_favorites_pkey;
alter table public.file_favorites
  add constraint file_favorites_pkey primary key (scope, message_id, folder_id);

alter table public.file_recents drop constraint if exists file_recents_pkey;
alter table public.file_recents
  add constraint file_recents_pkey primary key (scope, message_id, folder_id);

alter table public.file_tags drop constraint if exists file_tags_pkey;
alter table public.file_tags
  add constraint file_tags_pkey primary key (scope, message_id, folder_id);

-- activity_logs / file_versions keep surrogate PKs; scope is just a column.

-- ============ 4. list indexes ============
create index if not exists file_favorites_scope_idx
  on public.file_favorites (scope, starred_at desc);
create index if not exists file_recents_scope_idx
  on public.file_recents (scope, opened_at desc);
create index if not exists file_tags_scope_idx
  on public.file_tags (scope);
create index if not exists activity_logs_scope_idx
  on public.activity_logs (scope, created_at desc);
create index if not exists file_versions_scope_idx
  on public.file_versions (scope, created_at desc);
create index if not exists shared_links_scope_idx
  on public.shared_links (scope, created_at desc);

-- ============ 5. RLS: service-role only ============
-- The backend is the sole client (frontend never talks to Supabase), so anon
-- and authenticated keys get nothing — matches migrations 001/006.
alter table public.file_favorites enable row level security;
alter table public.file_recents    enable row level security;
alter table public.file_tags       enable row level security;
alter table public.activity_logs   enable row level security;
alter table public.file_versions   enable row level security;
alter table public.shared_links    enable row level security;

drop policy if exists "file_favorites_no_anon" on public.file_favorites;
create policy "file_favorites_no_anon" on public.file_favorites
  for all using (false) with check (false);
drop policy if exists "file_recents_no_anon" on public.file_recents;
create policy "file_recents_no_anon" on public.file_recents
  for all using (false) with check (false);
drop policy if exists "file_tags_no_anon" on public.file_tags;
create policy "file_tags_no_anon" on public.file_tags
  for all using (false) with check (false);
drop policy if exists "activity_logs_no_anon" on public.activity_logs;
create policy "activity_logs_no_anon" on public.activity_logs
  for all using (false) with check (false);
drop policy if exists "file_versions_no_anon" on public.file_versions;
create policy "file_versions_no_anon" on public.file_versions
  for all using (false) with check (false);
drop policy if exists "shared_links_no_anon" on public.shared_links;
create policy "shared_links_no_anon" on public.shared_links
  for all using (false) with check (false);
