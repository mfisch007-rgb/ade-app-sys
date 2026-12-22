import { test } from "node:test";
import assert from "node:assert/strict";

import { UnifiedIntakeEngine } from "../src/intelligence/UnifiedIntakeEngine.js";
import { CaseManager } from "../src/intelligence/CaseManager.js";
import { CustomerRegistry } from "../src/operations/CustomerRegistry.js";
import { OrgUnitRegistry } from "../src/operations/OrgUnitRegistry.js";

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------
function stubCaseManager() {
  const cases = new Map();
  return {
    cases,
    createCase(input = {}) {
      const record = { id: `CASE-${Date.now().toString(36)}`, ...input, history: [] };
      this.cases.set(record.id, record);
      return record;
    }
  };
}
function stubStore() {
  const sections = {};
  return {
    sections,
    readSection(k) { return sections[k] ?? null; },
    writeSection(k, v) { sections[k] = v; }
  };
}
function throwingStore() {
  const sections = {};
  let failRead = false;
  let failWrite = false;
  return {
    sections,
    setFailRead(v) { failRead = !!v; },
    setFailWrite(v) { failWrite = !!v; },
    readSection(k) { if (failRead) throw new Error("STORE_READ_FAILED"); return sections[k] ?? null; },
    writeSection(k, v) { if (failWrite) throw new Error("STORE_WRITE_FAILED"); sections[k] = v; }
  };
}
function stubBus() {
  const published = [];
  return { published, publish(t, p) { published.push({ topic: t, payload: p }); } };
}

// ===========================================================================
// LOCK 1 — Classifier & company payload (string + object ERP/Odoo), fail-closed
// ===========================================================================
test("LOCK-1 string company payload maps deterministically to organization", () => {
  const engine = new UnifiedIntakeEngine({ caseManager: stubCaseManager() });
  const r = engine.ingest("API", { company: "Acme Odoo Ltd", text: "We need inventory and procurement integrated." });
  assert.equal(r.intake.organization, "Acme Odoo Ltd");
  assert.equal(r.intake.request.intent, "ENTERPRISE_IMPLEMENTATION");
});

test("LOCK-1 object-shaped Odoo company resolves its name", () => {
  const engine = new UnifiedIntakeEngine({ caseManager: stubCaseManager() });
  const r = engine.ingest("API", { company: { name: "Acme Odoo", id: "odoo-123", code: "ODOO" }, text: "production workflows" });
  assert.equal(r.intake.organization, "Acme Odoo", "object company name must be used");
});

test("LOCK-1 object company without usable name fail-closes to null (never [object Object])", () => {
  const engine = new UnifiedIntakeEngine({ caseManager: stubCaseManager() });
  const r = engine.ingest("API", { company: { id: "odoo-123" }, text: "general inquiry" });
  assert.equal(r.intake.organization, null, "object company with no name must not stringify to [object Object]");
  assert.ok(r.intake.request.confidence >= 0);
});

test("LOCK-1 businessName/organization fallback still works", () => {
  const engine = new UnifiedIntakeEngine({ caseManager: stubCaseManager() });
  const r = engine.ingest("API", { businessName: "Beta Trading", text: "help" });
  assert.equal(r.intake.organization, "Beta Trading");
});

// ===========================================================================
// LOCK 3 — Durability & tenant visibility on intake/cases
// ===========================================================================
test("LOCK-3 refresh propagates storage errors instead of swallowing them", async () => {
  const store = throwingStore(); store.setFailRead(true);
  const cm = new CaseManager({ store });
  await assert.rejects(() => cm.refresh(), /STORE_READ_FAILED/);
});

test("LOCK-3 case get enforces tenantScope (fail-closed)", () => {
  const cm = new CaseManager({ store: stubStore() });
  const c = cm.createCase({ organization: "Acme", channel: "WEB", tenantScope: "acme" });
  assert.ok(cm.get(c.id, { tenantScope: "acme" }), "visible within owning tenant");
  assert.equal(cm.get(c.id, { tenantScope: "other" }), null, "cross-tenant lookup must miss");
  assert.equal(cm.get(c.id), null, "default tenantScope must not match acme case");
  assert.equal(cm.get("NOPE", { tenantScope: "acme" }), null, "missing case returns null");
});

test("LOCK-3 case list filters by tenantScope", () => {
  const cm = new CaseManager({ store: stubStore() });
  cm.createCase({ organization: "A", tenantScope: "acme" });
  cm.createCase({ organization: "B", tenantScope: "other" });
  assert.equal(cm.list({ tenantScope: "acme" }).length, 1);
  assert.equal(cm.list({ tenantScope: "other" }).length, 1);
  assert.equal(cm.list().length, 2, "unfiltered list returns all");
});

test("LOCK-3 createCase defaults tenantScope to default", () => {
  const cm = new CaseManager({ store: stubStore() });
  const c = cm.createCase({ organization: "Acme" });
  assert.equal(c.tenantScope, "default");
  assert.equal(cm.get(c.id).id, c.id);
  assert.equal(cm.get(c.id, { tenantScope: "default" }).id, c.id);
});

// ===========================================================================
// LOCK 2 / blocker #3 — Registry hydration error propagation
// ===========================================================================
test("LOCK-3 CustomerRegistry hydration throws on corrupt storage", () => {
  const store = throwingStore(); store.setFailRead(true);
  assert.throws(() => new CustomerRegistry({ store, eventBus: stubBus() }), /STORE_READ_FAILED/);
});

test("LOCK-3 OrgUnitRegistry hydration throws on corrupt storage", () => {
  const store = throwingStore(); store.setFailRead(true);
  assert.throws(() => new OrgUnitRegistry({ store, eventBus: stubBus() }), /STORE_READ_FAILED/);
});

// ===========================================================================
// LOCK 2 / blocker #4 — Idempotent CASE transition
// ===========================================================================
test("LOCK-2 re-entering CASE invokes intake.ingest 0 additional times when case already linked", () => {
  const store = stubStore();
  const bus = stubBus();
  let ingestCalls = 0;
  const intake = {
    ingest: () => { ingestCalls += 1; return { case: { id: "CASE-LINK" } }; }
  };
  const r = new CustomerRegistry({ store, eventBus: bus, intake });
  const a = r.register({ name: "Jane", tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "CONTACT", { tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "QUALIFIED", { tenantScope: "acme", actor: "rep" });
  const c1 = r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" });
  assert.equal(ingestCalls, 1, "first CASE transition calls intake.ingest once");
  assert.deepEqual(c1.caseIds, ["CASE-LINK"]);
  // Leave CASE and come back: the existing linked case must be reused, no new ingest call.
  r.transition(a.customerId, "SERVICE", { tenantScope: "acme", actor: "rep" });
  const c2 = r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" });
  assert.equal(ingestCalls, 1, "re-entering CASE must NOT call intake.ingest again (0 additional calls)");
  assert.deepEqual(c2.caseIds, ["CASE-LINK"], "no duplicate case link created");
});

test("LOCK-2 intake-to-case link error is NOT silently swallowed", () => {
  const store = stubStore();
  const bus = stubBus();
  const intake = { ingest: () => { throw new Error("INTAKE_DOWN"); } };
  const r = new CustomerRegistry({ store, eventBus: bus, intake });
  const a = r.register({ name: "Jane Doe", phone: "+2348012345678", tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "CONTACT", { tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "QUALIFIED", { tenantScope: "acme", actor: "rep" });
  assert.throws(() => r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" }), /INTAKE_DOWN/);
});

test("LOCK-2 failed register removes the newly inserted in-memory customer", () => {
  const store = throwingStore();
  const r = new CustomerRegistry({ store, eventBus: stubBus() });
  store.setFailWrite(true);
  assert.throws(() => r.register({ name: "Jane", tenantScope: "acme", actor: "rep" }), /STORE_WRITE_FAILED/);
  assert.equal(r.list({ tenantScope: "acme" }).length, 0, "failed registration leaves no in-memory customer");
});

test("LOCK-2 storage write failure rolls back transition and compensates the created case", () => {
  const customerStore = throwingStore();
  const caseStore = stubStore();
  const caseManager = {
    cases: new Map(),
    createCase(input) { const record = { id: "CASE-X", ...input }; this.cases.set(record.id, record); this.persist(); return record; },
    persist() { caseStore.writeSection("cases", [...this.cases.values()]); }
  };
  const intake = { caseManager, ingest: (channel, payload, meta) => ({ case: caseManager.createCase({ channel, ...payload, ...meta }) }) };
  const r = new CustomerRegistry({ store: customerStore, eventBus: stubBus(), intake });
  const a = r.register({ name: "Jane", tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "CONTACT", { tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "QUALIFIED", { tenantScope: "acme", actor: "rep" });
  const prior = r.get(a.customerId, { tenantScope: "acme" });
  customerStore.setFailWrite(true);
  assert.throws(() => r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" }), /STORE_WRITE_FAILED/);
  const rolledBack = r.get(a.customerId, { tenantScope: "acme" });
  assert.equal(rolledBack.state, "QUALIFIED");
  assert.deepEqual(rolledBack.caseIds, prior.caseIds);
  assert.equal(caseManager.cases.size, 0, "compensation removes the newly created case");
  assert.deepEqual(caseStore.sections.cases, [], "no orphan/unlinked case remains in storage");
});

test("LOCK-2 org unit create and setStatus roll back on storage write failure", () => {
  const store = throwingStore(); store.setFailWrite(true);
  const bus = stubBus();
  const r = new OrgUnitRegistry({ store, eventBus: bus });
  assert.throws(() => r.create({ type: "ORGANIZATION", name: "Acme", tenantScope: "acme", actor: "admin" }), /STORE_WRITE_FAILED/);
  assert.equal(r.list({ tenantScope: "acme" }).length, 0, "rolled-back create leaves no record");

  const store2 = throwingStore(); store2.setFailWrite(false);
  const r2 = new OrgUnitRegistry({ store: store2, eventBus: bus });
  const org = r2.create({ type: "ORGANIZATION", name: "Acme", tenantScope: "acme", actor: "admin" });
  store2.setFailWrite(true);
  assert.throws(() => r2.setStatus(org.unitId, "SUSPENDED", { tenantScope: "acme", actor: "admin", reason: "r" }), /STORE_WRITE_FAILED/);
  assert.equal(r2.get(org.unitId, { tenantScope: "acme" }).status, "ACTIVE", "rolled-back setStatus restores prior status");
});

// ===========================================================================
// Blocker #2 — Server-derived tenantScope on intake (client cannot override)
// ===========================================================================
test("blocker-2 intake tenantScope comes from server context, not client-supplied values", () => {
  const engine = new UnifiedIntakeEngine({ caseManager: stubCaseManager() });
  // Client-supplied tenantScope in the payload must not influence case scoping;
  // tenantScope is set server-side via meta.tenantId.
  const r = engine.ingest("API", {
    company: "Acme",
    text: "We need Odoo procurement integrated.",
    tenantScope: "evil-client-tenant"
  });
  assert.equal(r.intake.organization, "Acme", "organization from company field");
  // meta.tenantId is the server-supplied value; client payload tenantScope is ignored for scoping.
  const r2 = engine.ingest("API", {
    company: "Beta",
    text: "help",
    tenantScope: "evil-client-tenant"
  }, { tenantId: "server-acme" });
  assert.equal(r2.case.tenantScope, "server-acme", "case tenantScope from server meta.tenantId, not client payload");
});
