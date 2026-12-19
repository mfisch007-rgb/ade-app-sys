import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { AccountableOfficerRegistry, isProcartaApprovalAllowed } from "../../src/identity/AccountableOfficerRegistry.js";
import { IdentityOnboarding } from "../../src/kernel/IdentityOnboarding.js";
import { registerIdentityRoutes } from "../../src/routes/identityRoutes.js";

function configStore() {
  const document = { settings: {} };
  return {
    document,
    readSectionStrictAsync: async (section) => structuredClone(document[section]),
    writeAsync: async (section, key, value) => { document[section] = { ...(document[section] || {}), [key]: structuredClone(value) }; },
    flush: async () => true
  };
}

test("accountable officers: bootstrap floor unions with persisted Founder grants and survives restart", async () => {
  const runtimeConfig = configStore();
  const events = [];
  const eventBus = { publish: (topic, payload) => events.push({ topic, payload }) };
  const env = { PROCARTA_ACCOUNTABLE_OFFICER_IDS: "FOUNDER-ID" };
  const first = new AccountableOfficerRegistry({ runtimeConfig, eventBus, env });
  await first.grant("OPERATOR-ID", { id: "FOUNDER-ID", username: "founder" });
  const restarted = new AccountableOfficerRegistry({ runtimeConfig, eventBus, env });
  assert.deepEqual(await restarted.list(), {
    bootstrapIds: ["FOUNDER-ID"],
    grantedIds: ["OPERATOR-ID"],
    effectiveIds: ["FOUNDER-ID", "OPERATOR-ID"]
  });
  await restarted.revoke("OPERATOR-ID", { id: "FOUNDER-ID", username: "founder" });
  const afterRevoke = new AccountableOfficerRegistry({ runtimeConfig, eventBus, env });
  assert.deepEqual((await afterRevoke.list()).effectiveIds, ["FOUNDER-ID"]);
  assert.deepEqual(events.map((event) => event.payload.type), [
    "PROCARTA_ACCOUNTABLE_OFFICER_GRANTED",
    "PROCARTA_ACCOUNTABLE_OFFICER_REVOKED"
  ]);
  assert.ok(events.every((event) => event.topic === "SECURITY_EVENT"));
});

test("accountable officers: bootstrap IDs cannot be revoked", async () => {
  const registry = new AccountableOfficerRegistry({
    runtimeConfig: configStore(),
    eventBus: { publish() {} },
    env: { PROCARTA_ACCOUNTABLE_OFFICER_IDS: "BOOTSTRAP-ID" }
  });
  await assert.rejects(() => registry.revoke("BOOTSTRAP-ID", { id: "founder" }), /ACCOUNTABLE_OFFICER_BOOTSTRAP_PROTECTED/);
});

test("PROCARTA SoD: an accountable officer cannot approve their own submission", () => {
  const ids = ["FOUNDER-ID", "OFFICER-ID"];
  assert.equal(isProcartaApprovalAllowed({
    approverId: "OFFICER-ID", submittedById: "OFFICER-ID", liveLevel: 3, accountableOfficerIds: ids
  }), false);
  assert.equal(isProcartaApprovalAllowed({
    approverId: "OFFICER-ID", submittedById: "SUBMITTER-ID", liveLevel: 2, accountableOfficerIds: ids
  }), true);
  assert.equal(isProcartaApprovalAllowed({
    approverId: "UNLISTED-ID", submittedById: "SUBMITTER-ID", liveLevel: 3, accountableOfficerIds: ids
  }), false);
});

test("accountable officers: L2 and L3 non-Founder sessions cannot grant or list officers", async (t) => {
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  const runtimeConfig = configStore();
  const registry = new AccountableOfficerRegistry({ runtimeConfig, eventBus: { publish() {} }, env: {} });
  const identity = new IdentityOnboarding({
    credentialStore: { getCredentialVersion: () => 1, ensureInitialized: async () => {}, verifyPin: async () => false },
    eventBus: { publish() {} }
  });
  const workforce = { getPersonByUsername: async () => null };
  registerIdentityRoutes({
    app, identity, workforce, announcements: { list: async () => [] },
    auditStore: { query: async () => [] }, runtimeMode: "COMMUNITY",
    accountableOfficerRegistry: registry
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const request = (token, method, url, body) => fetch(`http://127.0.0.1:${port}${url}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined
  });
  for (const level of [2, 3]) {
    const token = identity.issueSession({
      subject: "admin", persona: "ADMIN", level, edition: "COMMUNITY", metadata: {}
    }).token;
    const response = await request(token, "POST", "/api/v1/workforce/accountable-officers/grant", { personId: "TARGET-ID" });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "FOUNDER_ONLY");
  }
  assert.deepEqual(runtimeConfig.document.settings, {});
});
