import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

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
  let failWrite = false;
  return {
    sections,
    setFailWrite(v) { failWrite = !!v; },
    readSection(k) { return sections[k] ?? null; },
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
// LOCK 2 — Non-suppressing atomic linking: registries + intake-to-case
// ===========================================================================
test("LOCK-2 customer registration surfaces storage write failures", () => {
  const store = throwingStore(); store.setFailWrite(true);
  const r = new CustomerRegistry({ store, eventBus: stubBus() });
  assert.throws(() => r.register({ name: "Jane Doe", tenantScope: "acme", actor: "rep" }), /STORE_WRITE_FAILED/);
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

test("LOCK-2 customer case link idempotent on repeated CASE transition", () => {
  const store = stubStore();
  const bus = stubBus();
  let ingested = 0;
  const intake = { ingest: () => { ingested += 1; return { case: { id: "CASE-LINK" } }; } };
  const r = new CustomerRegistry({ store, eventBus: bus, intake });
  const a = r.register({ name: "Jane", tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "CONTACT", { tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "QUALIFIED", { tenantScope: "acme", actor: "rep" });
  const c1 = r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" });
  assert.deepEqual(c1.caseIds, ["CASE-LINK"]);
  assert.equal(ingested, 1);
  // Leave CASE and come back: the same case must not be linked twice.
  r.transition(a.customerId, "SERVICE", { tenantScope: "acme", actor: "rep" });
  const c2 = r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" });
  assert.deepEqual(c2.caseIds, ["CASE-LINK"], "re-entering CASE must not duplicate the case link");
  assert.equal(ingested, 2, "intake is invoked per transition attempt (link logic exercised)");
});

test("LOCK-2 storage write failure rolls back in-memory customer mutation", () => {
  const store = throwingStore(); // writes succeed by default
  const bus = stubBus();
  const intake = { ingest: () => ({ case: { id: "CASE-X" } }) };
  const r = new CustomerRegistry({ store, eventBus: bus, intake });
  const a = r.register({ name: "Jane", tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "CONTACT", { tenantScope: "acme", actor: "rep" });
  r.transition(a.customerId, "QUALIFIED", { tenantScope: "acme", actor: "rep" });
  store.setFailWrite(true);
  assert.throws(() => r.transition(a.customerId, "CASE", { tenantScope: "acme", actor: "rep" }), /STORE_WRITE_FAILED/);
  // Rolled back: the customer is still QUALIFIED (CASE was not committed).
  assert.equal(r.get(a.customerId, { tenantScope: "acme" }).state, "QUALIFIED");
  // Re-registering the same contact key after rollback must work (no poisoned state).
  store.setFailWrite(false);
  const again = r.register({ name: "Jane Doe", phone: "+2348012345678", tenantScope: "acme", actor: "rep" });
  assert.equal(again.state, "LEAD");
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
// LOCK 3 — Durability & tenant visibility on intake/cases
// ===========================================================================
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
// LOCK 4 — Admin case detail UI accessibility contract
// ===========================================================================
test("LOCK-4 admin case cards are keyboard/tap accessible and open GET /cases/:id", () => {
  const html = fs.readFileSync(path.resolve("public/admin/index.html"), "utf8");
  assert.ok(/role="button"/.test(html), "case cards expose role=button");
  assert.ok(/tabindex="0"/.test(html), "case cards are keyboard focusable");
  assert.ok(/viewCase\(/.test(html), "viewCase click handler wired on cards");
  assert.ok(/renderCaseDetail\(/.test(html), "renderCaseDetail renders the detail view");
  assert.ok(/encodeURIComponent\(id\)/.test(html), "case id encoded for the authenticated GET /cases/:id call");
  assert.ok(html.includes("api('/cases'"), "detail view calls authenticated GET /cases/:id");
  assert.ok(/onkeydown.*Enter.*' '/.test(html) || /onkeydown.*' '.*Enter/.test(html), "Enter/Space keyboard activation");
  assert.ok(!html.includes("Unknown organization"), "no Unknown organization fallback in admin UI");
});

test("LOCK-4 createCase submits company payload to intake", () => {
  const html = fs.readFileSync(path.resolve("public/admin/index.html"), "utf8");
  assert.ok(/company:document\.getElementById\('co'\)\.value/.test(html), "createCase sends company to /api/v1/intake/:channel");
});
