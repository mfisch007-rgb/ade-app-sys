-- ADE isolated recovery project table.
-- Run this in the SECOND Supabase project's SQL Editor, not production.
create table if not exists public.ade_recovery_kv (
  k text primary key,
  v jsonb not null
);
alter table public.ade_recovery_kv enable row level security;
revoke all on table public.ade_recovery_kv from anon, authenticated;
grant all on table public.ade_recovery_kv to service_role;
