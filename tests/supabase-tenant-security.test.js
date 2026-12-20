import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Static tenant-security guard for the Supabase schema and the reviewed
// hardening migration. These assertions run offline: the migration is NOT
// applied to any live project here. They fail closed if the broad access from
// migration 001 is ever reintroduced.

function stripComments(sql) {
  return sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

const schemaRaw = readFileSync(new URL("../database/supabase-production-schema.sql", import.meta.url), "utf8");
const migrationRaw = readFileSync(new URL("../database/migrations/002_tenant_isolation_hardening.sql", import.meta.url), "utf8");
const schema = stripComments(schemaRaw);
const migration = stripComments(migrationRaw);

const TENANT_TABLES = ["ade_organizations", "ade_persons", "ade_invitations", "ade_pilot_registrations"];
const baseTables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS\s+([a-z_]+)/gi)].map((m) => m[1]);
const tenantPolicies = [...migration.matchAll(/CREATE POLICY\s+"([a-z_]+)_tenant_select"/gi)].map((m) => m[1]);

function countUsingTrue(sql) {
  return (sql.match(/USING\s*\(\s*TRUE\s*\)/gi) || []).length;
}

test("schema lists the expected application tables", () => {
  assert.ok(baseTables.length >= 19, `expected >=19 tables, saw ${baseTables.length}`);
  for (const t of TENANT_TABLES) assert.ok(baseTables.includes(t), `missing ${t}`);
});

test("neither file permits broad USING (TRUE) policies", () => {
  assert.equal(countUsingTrue(schema), 0, "schema must not contain USING (TRUE)");
  assert.equal(countUsingTrue(migration), 0, "migration must not contain USING (TRUE)");
});

test("neither file grants SELECT to anon", () => {
  assert.doesNotMatch(schema, /GRANT\s+SELECT[^;]*TO\s+[^;]*\banon\b/i);
  assert.doesNotMatch(migration, /GRANT\s+SELECT[^;]*TO\s+[^;]*\banon\b/i);
});

test("anonymous access is revoked in both files", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+anon/i, `${name}: revoke anon tables`);
    assert.match(sql, /REVOKE\s+USAGE\s+ON\s+SCHEMA\s+public\s+FROM\s+anon/i, `${name}: revoke anon schema usage`);
  }
});

test("direct table access is withheld from authenticated", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+authenticated/i, `${name}: revoke authenticated tables`);
  }
  assert.doesNotMatch(schema, /GRANT\s+SELECT[^;]*TO\s+authenticated/i);
  assert.doesNotMatch(migration, /GRANT\s+SELECT[^;]*TO\s+authenticated/i);
});

test("schema and migration revoke PUBLIC, anon, and authenticated function/schema access", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /REVOKE\\s+ALL\\s+ON\\s+ALL\\s+FUNCTIONS\\s+IN\\s+SCHEMA\\s+public\\s+FROM\\s+PUBLIC,\\s*anon,\\s*authenticated/i, `${name}: revoke function execution`);
    assert.match(sql, /REVOKE\\s+USAGE\\s+ON\\s+SCHEMA\\s+public\\s+FROM\\s+PUBLIC,\\s*anon,\\s*authenticated/i, `${name}: revoke public schema usage`);
    assert.match(sql, /GRANT\\s+USAGE\\s+ON\\s+SCHEMA\\s+public\\s+TO\\s+service_role/i, `${name}: service_role schema usage`);
  }
});

test("future postgres-created public objects default to deny for client roles", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /ALTER\\s+DEFAULT\\s+PRIVILEGES\\s+FOR\\s+ROLE\\s+postgres\\s+IN\\s+SCHEMA\\s+public\\s+REVOKE\\s+ALL\\s+ON\\s+TABLES\\s+FROM\\s+anon,\\s*authenticated/i, `${name}: future tables`);
    assert.match(sql, /ALTER\\s+DEFAULT\\s+PRIVILEGES\\s+FOR\\s+ROLE\\s+postgres\\s+IN\\s+SCHEMA\\s+public\\s+REVOKE\\s+ALL\\s+ON\\s+SEQUENCES\\s+FROM\\s+anon,\\s*authenticated/i, `${name}: future sequences`);
    assert.match(sql, /ALTER\\s+DEFAULT\\s+PRIVILEGES\\s+FOR\\s+ROLE\\s+postgres\\s+IN\\s+SCHEMA\\s+public\\s+REVOKE\\s+ALL\\s+ON\\s+FUNCTIONS\\s+FROM\\s+anon,\\s*authenticated/i, `${name}: future functions`);
    assert.match(sql, /ALTER\\s+DEFAULT\\s+PRIVILEGES\\s+FOR\\s+ROLE\\s+postgres\\s+REVOKE\\s+EXECUTE\\s+ON\\s+FUNCTIONS\\s+FROM\\s+PUBLIC/i, `${name}: global PUBLIC function default`);
  }
});

test("mutable trigger function search paths are fixed", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /ALTER\\s+FUNCTION\\s+public\\.ade_set_created_at\\s*\\(\\s*\\)\\s+SET\\s+search_path\\s*=\\s*pg_catalog,\\s*public/i, `${name}: created_at search path`);
    assert.match(sql, /ALTER\\s+FUNCTION\\s+public\\.ade_set_updated_at\\s*\\(\\s*\\)\\s+SET\\s+search_path\\s*=\\s*pg_catalog,\\s*public/i, `${name}: updated_at search path`);
    assert.match(sql, /SET\\s+search_path\\s*=\\s*pg_catalog,\\s*public,\\s*pg_temp/i, `${name}: tenant helper search path`);
  }
});

test("service_role remains the single persistence authority", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /GRANT\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+TO\s+service_role/i, `${name}: service_role tables`);
  }
});

test("tenant identity helper fails closed when the claim is absent", () => {
  for (const [name, sql] of [["schema", schema], ["migration", migration]]) {
    assert.match(sql, /FUNCTION\s+ade_current_organization_id\s*\(\s*\)/i, `${name}: helper defined`);
    assert.match(sql, /RETURN\s+NULL/i, `${name}: helper returns NULL`);
    assert.match(sql, /app_metadata,organization_id/, `${name}: org claim read`);
  }
});

test("tenant-scoped policies exist only on tables with a tenant column", () => {
  assert.deepEqual([...tenantPolicies].sort(), [...TENANT_TABLES].sort());
  for (const t of TENANT_TABLES) {
    assert.match(migration, new RegExp(`ON\\s+${t}\\s+FOR\\s+SELECT\\s+TO\\s+authenticated`, "i"), `migration: tenant policy for ${t}`);
  }
  const policyBlocks = migration.split(/CREATE POLICY/).slice(1);
  for (const block of policyBlocks) {
    if (!/_tenant_select/.test(block)) continue;
    assert.match(block, /=\s*ade_current_organization_id\(\)/i, "tenant policy must compare to ade_current_organization_id()");
  }
});

test("the hardening migration accounts for every base table", () => {
  for (const t of baseTables) {
    assert.ok(migration.includes(t), `migration does not mention table ${t}`);
  }
});

test("RLS is enabled on every base table", () => {
  for (const t of baseTables) {
    assert.match(schema, new RegExp(`ALTER\\s+TABLE\\s+${t}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i"), `RLS not enabled for ${t}`);
  }
});

test("the migration is transactional and non-destructive", () => {
  assert.match(migration, /\bBEGIN\s*;/i);
  assert.match(migration, /\bCOMMIT\s*;/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(migration, /\bTRUNCATE\b/i);
  assert.doesNotMatch(migration, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(migration, /\bUPDATE\s+[a-z_]+\s+SET\b/i);
});

test("credential-bearing and tenantless tables are deny-by-default", () => {
  const deny = [
    "ade_kv_store", "ade_recovery_codes", "ade_sessions", "ade_agents",
    "ade_cases", "ade_partner_applications", "ade_integrations", "ade_audit_log",
    "ade_announcements", "ade_feature_entitlements", "ade_media_assets",
    "ade_notifications", "ade_business_measurements", "ade_feature_requests",
    "ade_market_connections"
  ];
  for (const t of deny) {
    assert.doesNotMatch(migration, new RegExp(`CREATE\\s+POLICY[^;]*ON\\s+${t}\\s+FOR\\s+SELECT\\s+TO\\s+authenticated`, "i"), `${t} must not have a client SELECT policy`);
  }
});
