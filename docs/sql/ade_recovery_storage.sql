-- ADE cross-project recovery project.
-- Run this in the SECOND Supabase project's SQL Editor, never in production.
-- One table stores encrypted backup manifests/chunks; the second is an empty,
-- isolated restore target used only during the verification drill.
create table if not exists public.ade_recovery_kv (
  k text primary key,
  v jsonb not null
);
create table if not exists public.ade_recovery_restore_kv (
  k text primary key,
  v jsonb not null
);
alter table public.ade_recovery_kv enable row level security;
alter table public.ade_recovery_restore_kv enable row level security;
revoke all on table public.ade_recovery_kv from anon, authenticated;
revoke all on table public.ade_recovery_restore_kv from anon, authenticated;
grant all on table public.ade_recovery_kv to service_role;
grant all on table public.ade_recovery_restore_kv to service_role;
