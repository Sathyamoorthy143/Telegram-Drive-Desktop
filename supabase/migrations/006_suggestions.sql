-- User suggestions / feedback from the web app, Android app and Windows app.
-- Run in the Supabase SQL editor. Idempotent.

create table if not exists public.suggestions (
  id uuid primary key default gen_random_uuid(),
  message text not null,
  contact text not null default '',
  platform text not null default 'web',
  app_version text not null default '',
  page_context text not null default '',
  user_agent text not null default '',
  status text not null default 'new',
  created_at timestamptz not null default now()
);
create index if not exists idx_suggestions_created on public.suggestions(created_at desc);

alter table public.suggestions enable row level security;

-- The backend writes with the service-role key and bypasses RLS. Anonymous
-- keys get no direct access to the suggestion inbox.
drop policy if exists "suggestions_no_anon" on public.suggestions;
create policy "suggestions_no_anon" on public.suggestions
  for all using (false) with check (false);
