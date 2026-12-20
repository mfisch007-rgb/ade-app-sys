-- ============================================================================
-- ADE APEX CE - Tenant Isolation & RLS Hardening
-- ============================================================================
-- Migration: 002_tenant_isolation_hardening
-- Supersedes the insecure policy/grant section of
-- `database/supabase-production-schema.sql` (migration 001).
--
-- REVIEWED, NOT AUTO-APPLIED. Do not run against the live Supabase project
-- until the owner has:
--   1. reviewed this file,
--   2. captured a backup / point-in-time recovery marker,
--   3. confirmed the canonical runtime uses only the server-side
--      service/secret key (src/storage/SupabaseStorageAdapter.js,
--      src/config/supabaseClient.js) and no client bundle uses anon.
--
-- Rationale (fail closed):
--   001 granted `SELECT` to `anon` on every table and created
--   `USING (TRUE)` SELECT policies for `authenticated` on every table.
--   Most tables have no tenant column at all, so cross-tenant isolation
--   cannot be proven. This migration therefore:
--     - removes all anonymous access,
--     - replaces `USING (TRUE)` with tenant-scoped policies ONLY where a
--       tenant column actually exists,
--     - leaves every other table deny-by-default (RLS enabled, no policy),
--     - withholds direct schema, table, sequence, and function access from
--       PUBLIC/anon/authenticated so future policy mistakes cannot leak rows,
--     - keeps `service_role` as the single server-side persistence authority.
--
-- This migration is non-destructive: it does not drop tables, delete rows,
-- truncate, or rewrite application data.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Remove anonymous access completely.
-- ---------------------------------------------------------------------------
-- Remove inherited PUBLIC and explicit Data API grants from existing objects.
-- The canonical runtime uses the server-side service_role only.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE USAGE ON SCHEMA public FROM PUBLIC, anon, authenticated;

-- Prevent postgres-created public objects from silently re-exposing the Data API.
-- service_role defaults are intentionally retained for the server persistence adapter.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Remove mutable search paths from the existing trigger functions.
ALTER FUNCTION public.ade_set_created_at() SET search_path = pg_catalog, public;
ALTER FUNCTION public.ade_set_updated_at() SET search_path = pg_catalog, public;

-- ---------------------------------------------------------------------------
-- 2. Drop the broad `USING (TRUE)` policies created by migration 001 and the
--    unproven notifications recipient policy.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "ade_notifications_recipient_select" ON ade_notifications;

DO $$
DECLARE
  tbl   TEXT;
  tables TEXT[] := ARRAY[
    'ade_kv_store',
    'ade_organizations',
    'ade_persons',
    'ade_invitations',
    'ade_recovery_codes',
    'ade_sessions',
    'ade_agents',
    'ade_cases',
    'ade_pilot_registrations',
    'ade_partner_applications',
    'ade_integrations',
    'ade_audit_log',
    'ade_announcements',
    'ade_feature_entitlements',
    'ade_media_assets',
    'ade_notifications',
    'ade_business_measurements',
    'ade_feature_requests',
    'ade_market_connections'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%s_select_auth" ON %I', tbl, tbl);
    EXECUTE format('DROP POLICY IF EXISTS "%s_service_all" ON %I', tbl, tbl);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Tenant identity helper (fail closed).
--
--    Reads the organisation id from the JWT `app_metadata.organization_id`
--    claim (falling back to a top-level `organization_id` claim). Returns
--    NULL when the claim is absent or malformed. Because `row_tenant = NULL`
--    is never true, every tenant policy denies when tenant identity cannot
--    be proven.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ade_current_organization_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  claims JSONB;
  raw    TEXT;
BEGIN
  claims := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
  IF claims IS NULL THEN
    RETURN NULL;
  END IF;
  raw := claims #>> '{app_metadata,organization_id}';
  IF raw IS NULL OR raw = '' THEN
    raw := claims #>> '{organization_id}';
  END IF;
  IF raw IS NULL OR raw = '' THEN
    RETURN NULL;
  END IF;
  BEGIN
    RETURN raw::uuid;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
END;
$$;

REVOKE ALL ON FUNCTION ade_current_organization_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ade_current_organization_id() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Replace broad policies with tenant-scoped policies ONLY on tables that
--    actually carry a provable tenant column:
--      ade_organizations       -> id (the tenant itself)
--      ade_persons             -> organization_id
--      ade_invitations         -> organization_id
--      ade_pilot_registrations -> organization_id
--
--    These policies are dormant while the owner withholds schema USAGE and table
--    privileges. A future client API must explicitly grant both, after review.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "ade_organizations_tenant_select" ON ade_organizations;
CREATE POLICY "ade_organizations_tenant_select"
  ON ade_organizations FOR SELECT TO authenticated
  USING (
    ade_current_organization_id() IS NOT NULL
    AND id = ade_current_organization_id()
  );

DROP POLICY IF EXISTS "ade_persons_tenant_select" ON ade_persons;
CREATE POLICY "ade_persons_tenant_select"
  ON ade_persons FOR SELECT TO authenticated
  USING (
    ade_current_organization_id() IS NOT NULL
    AND organization_id IS NOT NULL
    AND organization_id = ade_current_organization_id()
  );

DROP POLICY IF EXISTS "ade_invitations_tenant_select" ON ade_invitations;
CREATE POLICY "ade_invitations_tenant_select"
  ON ade_invitations FOR SELECT TO authenticated
  USING (
    ade_current_organization_id() IS NOT NULL
    AND organization_id IS NOT NULL
    AND organization_id = ade_current_organization_id()
  );

DROP POLICY IF EXISTS "ade_pilot_registrations_tenant_select" ON ade_pilot_registrations;
CREATE POLICY "ade_pilot_registrations_tenant_select"
  ON ade_pilot_registrations FOR SELECT TO authenticated
  USING (
    ade_current_organization_id() IS NOT NULL
    AND organization_id IS NOT NULL
    AND organization_id = ade_current_organization_id()
  );

-- ---------------------------------------------------------------------------
-- 5. Deny-by-default for direct client access.
--
--    Every application table is withheld from `authenticated`. Tables without
--    a tenant column have no policy at all (RLS => zero rows). Tables with a
--    tenant column keep the scoped policy above but still require an explicit
--    future grant, so credential hashes in ade_persons cannot leak through a
--    row policy alone. The server (service_role) is the only reader/writer.
-- ---------------------------------------------------------------------------
-- Reassert the complete client deny boundary after policy creation.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE USAGE ON SCHEMA public FROM PUBLIC, anon, authenticated;

-- Explicit deny list documented for auditability (subset that is most
-- sensitive and has no tenant column):
--   ade_kv_store, ade_agents, ade_cases, ade_partner_applications,
--   ade_integrations, ade_audit_log, ade_announcements,
--   ade_feature_entitlements, ade_media_assets, ade_notifications,
--   ade_business_measurements, ade_feature_requests, ade_market_connections,
--   ade_recovery_codes, ade_sessions
-- All of these are RLS-enabled with no permissive policy and no table grant
-- to `anon` or `authenticated`.

-- ---------------------------------------------------------------------------
-- 6. Keep service_role as the single server-side persistence authority.
--    service_role bypasses RLS, so no permissive policy is required.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

COMMIT;

-- ============================================================================
-- Post-apply verification (run manually, read-only):
--
--   -- 1. No anonymous or authenticated table privileges:
--   SELECT grantee, table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE grantee IN ('anon', 'authenticated');
--   -- expected: zero rows
--
--   -- 2. No broad USING (TRUE) policies:
--   SELECT schemaname, tablename, policyname, roles, qual
--   FROM pg_policies
--   WHERE schemaname = 'public' AND qual = 'true';
--   -- expected: zero rows
--
--   -- 3. No PUBLIC/anon/authenticated function execution grants:
--   SELECT p.proname, a.grantee::regrole
--   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--   CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
--   WHERE n.nspname = 'public'
--     AND a.grantee IN (0, 'anon'::regrole, 'authenticated'::regrole);
--   -- expected: only the explicitly granted ade_current_organization_id helper
--
--   -- 4. Tenant policies exist only on tenant-bearing tables:
--   SELECT tablename, policyname, qual
--   FROM pg_policies
--   WHERE schemaname = 'public'
--     AND policyname LIKE '%_tenant_select'
--   ORDER BY tablename;
--   -- expected: ade_organizations, ade_persons, ade_invitations,
--   --           ade_pilot_registrations
--
--   -- 4. Future defaults do not re-expose public objects:
--   SELECT d.defaclobjtype, a.grantee::regrole, a.privilege_type
--   FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
--   WHERE d.defaclrole = 'postgres'::regrole
--     AND d.defaclnamespace = 'public'::regnamespace
--     AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole);
--   -- expected: zero rows
--
--   -- 6. service_role retains full access:
--   SELECT table_name, privilege_type
--   FROM information_schema.role_table_grants
--   WHERE grantee = 'service_role' AND privilege_type = 'SELECT'
--   ORDER BY table_name;
-- ============================================================================
