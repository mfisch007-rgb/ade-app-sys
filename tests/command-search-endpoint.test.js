import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ade-cmd-search-"));
process.chdir(tmpRoot);

const { app } = await import("../src/app.js");
const { default: IdentityOnboarding } = await import("../src/kernel/IdentityOnboarding.js");
const CapabilityRegistry = await import("../src/core/CapabilityRegistry.js").then(m => m.default || m);

let server = null;
let base = null;

before(async () => {
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

const call = async (token, method, url, body) => {
  const r = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const issue = (overrides = {}) => {
  const io = IdentityOnboarding.getInstance();
  const { token } = io.issueSession({
    subject: "cmd-search-subject",
    tier: "COMMUNITY",
    level: 1,
    persona: "OPERATOR",
    edition: "COMMUNITY",
    metadata: {},
    ...overrides
  });
  return token;
};

const sessionFor = (role, level, pinVerified = false) => issue({
  persona: role === "FOUNDER" ? "WORKFORCE" : role,
  level,
  metadata: role === "FOUNDER" ? { role: "FOUNDER", pinVerified } : (pinVerified ? { pinVerified } : {})
});

test("cmd-search-1 — signed-out public search returns public surface + classified escalation, never private records", async () => {
  const aw = await call(null, "GET", "/api/command/search?q=AWBULI");
  assert.equal(aw.status, 200);
  assert.equal(aw.body.session.authenticated, false);
  assert.equal(aw.body.session.role, "PUBLIC");
  const awbuliHit = aw.body.commands.some((c) => c.type === "surface" && /awbuli/i.test(c.label + c.id));
  assert.ok(awbuliHit, "AWBULI public surface must be returned signed out");
  assert.ok(aw.body.commands.every((c) => c.type !== "capability" || c.entitled || c.rbacLevel === 0), "signed out must not surface entitled capabilities");

  const pr = await call(null, "GET", "/api/command/search?q=PROCARTA");
  assert.equal(pr.status, 200);
  assert.ok(pr.body.commands.some((c) => c.type === "surface" && /procarta/i.test(c.label + c.id)), "PROCARTA public surface must be returned signed out");

  const wk = await call(null, "GET", "/api/command/search?q=workforce");
  assert.equal(wk.status, 200);
  const classified = wk.body.classified || wk.body.groups.classified;
  assert.ok(Array.isArray(classified) && classified.length > 0, "restricted workforce surface must be CLASSIFIED signed out");
  assert.ok(classified.some((c) => c.badge === "CLASSIFIED" && c.action === "CONTACT_ADMIN" && c.contactSubject), "CLASSIFIED item must carry contact escalation");
  assert.ok(!wk.body.commands.some((c) => c.type === "surface" && /workforce/i.test(c.label + c.id) && c.entitled === true), "no entitled private workforce surface leaked signed out");

  const unk = await call(null, "GET", "/api/command/search?q=zzznothingreal999");
  assert.equal(unk.status, 200);
  assert.ok(unk.body.commands.every((c) => !String(c.label + c.description + c.id).includes("private")), "unknown query must not leak private records");

  const alias = await call(null, "GET", "/api/v1/command/search?q=AWBULI");
  assert.equal(alias.status, 200, "versioned command/search alias must work");
});

test("cmd-search-2 — authenticated role-scoped search enforces entitlement and CLASSIFIED denial", async () => {
  const viewer = sessionFor("VIEWER", 1);
  const partner = sessionFor("PARTNER", 1);
  const op = sessionFor("OPERATOR", 2);
  const founder = sessionFor("FOUNDER", 4, true);

  // VIEWER L1 cannot reach L4 SYSTEM_SHUTDOWN -> CLASSIFIED
  const vShutdown = await call(viewer, "GET", "/api/command/search?q=SYSTEM_SHUTDOWN");
  assert.equal(vShutdown.status, 200);
  assert.ok(vShutdown.body.classified.some((c) => /shutdown/i.test(c.label + c.id)), "VIEWER must see SYSTEM_SHUTDOWN as CLASSIFIED");
  assert.ok(!vShutdown.body.commands.some((c) => /shutdown/i.test(c.label + c.id) && c.entitled), "VIEWER must not be entitled to SYSTEM_SHUTDOWN");

  // VIEWER can still reach public AWBULI surface
  const vAw = await call(viewer, "GET", "/api/command/search?q=AWBULI");
  assert.ok(vAw.body.commands.some((c) => c.type === "surface" && /awbuli/i.test(c.label + c.id) && c.entitled), "VIEWER sees AWBULI public surface");

  // PARTNER cannot reach SYSTEM_ capabilities
  const pSys = await call(partner, "GET", "/api/command/search?q=SYSTEM_SHUTDOWN");
  assert.ok(pSys.body.classified.some((c) => /shutdown/i.test(c.label + c.id)), "PARTNER must see SYSTEM_SHUTDOWN as CLASSIFIED");

  // OPERATOR L2 sees MULTI_STREAM? (PRO tier, not available in COMMUNITY edition -> classified)
  const pMulti = await call(op, "GET", "/api/command/search?q=MULTI_STREAM");
  assert.equal(pMulti.status, 200);
  assert.ok(!pMulti.body.commands.some((c) => /multi_stream/i.test(c.label + c.id) && c.entitled), "MULTI_STREAM not entitled in COMMUNITY edition for OPERATOR");

  // FOUNDER elevated L4 sees workforce surface as entitled (not classified)
  const fWf = await call(founder, "GET", "/api/command/search?q=workforce");
  assert.equal(fWf.status, 200);
  assert.ok(fWf.body.commands.some((c) => c.type === "surface" && /workforce/i.test(c.label + c.id) && c.entitled === true), "FOUNDER elevated sees workforce surface entitled");
  assert.equal(fWf.body.classified.length, 0, "FOUNDER elevated should have no classified workforce surface");

  // Existing registry capability PROCARTA_EXECUTE (rbacLevel 1, not in edition map -> available to L1+)
  const pce = await call(viewer, "GET", "/api/command/search?q=PROCARTA_EXECUTE");
  assert.equal(pce.status, 200);
  assert.ok(pce.body.commands.some((c) => c.type === "capability" && /procarta_execute/i.test(c.label + c.id) && c.entitled === true), "PROCARTA_EXECUTE entitled to VIEWER L1 via registry");
});

test("cmd-search-3 — oracle/kernel dynamic indexing appears without hardcoded query strings", async () => {
  const registry = CapabilityRegistry;
  const intent = "TEST_DYNAMIC_CMD_SEARCH_" + Date.now();
  registry.registerCapability({
    intent,
    name: "Test Dynamic Capability",
    description: "A dynamically registered capability used to prove the search index is live.",
    rbacLevel: 1,
    sourceModule: "TEST_MODULE",
    tier: "FREE",
    classification: "DYNAMIC_CAPABILITY",
    handler: () => ({ ok: true })
  }, { persist: false });

  try {
    const tok = issue({ persona: "OPERATOR", level: 2 });
    const res = await call(tok, "GET", "/api/command/search?q=" + intent);
    assert.equal(res.status, 200);
    assert.ok(res.body.commands.some((c) => c.type === "capability" && c.id === intent && c.entitled === true), "dynamically registered capability must appear in search results");
    assert.ok(res.body.groups.operational.some((c) => c.id === intent), "dynamic capability must appear in operational group");
  } finally {
    try { registry.unregisterCapability(intent); } catch {}
  }

  // Static registry capabilities (PING, PROCARTA_EXECUTE) are indexed dynamically too, not hardcoded
  const baseSearch = await call(null, "GET", "/api/command/search?q=PING");
  assert.ok(baseSearch.body.commands.some((c) => c.type === "capability" && c.id === "PING"), "PING capability indexed from registry");
  const labels = baseSearch.body.commands.map((c) => c.label);
  assert.ok(labels.some((l) => /ping/i.test(l)), "PING label present");
});


test("cmd-search-4 — public command palette consumes the canonical server search results", async () => {
  const publicHtml = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(publicHtml, /palette&&!token&&h\('div'/, "signed-out palette must remain available");
  assert.match(publicHtml, /paletteQuery\?palGroupsSection\(\):null/, "signed-out palette must render canonical public search groups");
  assert.match(publicHtml, /Searching ADE public catalogue/, "public search must expose a visible loading state");
  const aw = await call(null, "GET", "/api/command/search?q=AWBULI");
  assert.ok(aw.body.groups.public.some((item) => /awbuli/i.test(item.label + item.id)), "public AWBULI result is in canonical public group");
  const shutdown = await call(null, "GET", "/api/command/search?q=SYSTEM_SHUTDOWN");
  assert.ok(shutdown.body.groups.classified.some((item) => /shutdown/i.test(item.label + item.id)), "restricted shutdown remains classified");
});
