import { test } from "node:test";
import assert from "node:assert/strict";
import PaymentService from "../src/payments/PaymentService.js";

function memoryStore() {
  const sections = new Map();
  return {
    readSection: (key) => sections.get(key),
    writeSection: (key, value) => sections.set(key, structuredClone(value)),
    async writeSectionAsync(key, value) { sections.set(key, structuredClone(value)); },
    async flush() {},
    sections
  };
}

function enableTest(svc, scope = "org-a") {
  const cfg = svc._config(scope);
  cfg.state = "TEST";
  cfg.customerFacing = "ON";
  cfg.verified = true;
  svc._save(scope, cfg);
}

test("delegation: Founder can grant an Admin TEST checkout authority and it is audited", () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_del" };
  const svc = new PaymentService({ store, secrets });
  const delegation = svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "delegate test checkout" });
  assert.equal(delegation.actor, "admin-1");
  assert.equal(delegation.scope, "org-a");
  assert.equal(delegation.environment, "TEST");
  assert.equal(delegation.active, true);
  assert.equal(delegation.grantedBy, "founder");
  assert.ok(delegation.grantedAt);
  assert.equal(svc.isDelegationActive({ tenantScope: "org-a", actor: "admin-1" }), true);
  assert.equal(svc.getDelegation({ tenantScope: "org-a", actor: "admin-1" }).active, true);
  const section = store.sections.get("paymentService");
  assert.ok(section.delegations[`org-a${"\u0000"}admin-1`]);
  assert.equal(section.delegations[`org-a${"\u0000"}admin-1`].active, true);
});

test("delegation: only a Founder may grant; unauthenticated and missing-actor rejected", () => {
  const svc = new PaymentService({ store: memoryStore(), secrets: { getSecret: () => null } });
  assert.throws(
    () => svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "admin-2", actorRole: "ADMIN", reason: "x" }),
    /PAYMENT_DELEGATION_FOUNDER_ONLY/
  );
  assert.throws(
    () => svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "", actorRole: "FOUNDER", reason: "x" }),
    /PAYMENT_DELEGATION_AUTH_REQUIRED/
  );
  assert.throws(
    () => svc.delegateTestCheckout({ tenantScope: "org-a", actor: "", by: "founder", actorRole: "FOUNDER", reason: "x" }),
    /PAYMENT_DELEGATION_ACTOR_REQUIRED/
  );
  assert.throws(
    () => svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "" }),
    /APPROVAL_IDENTITY_AND_REASON_REQUIRED/
  );
});

test("delegation: only a Founder may revoke; revocation deactivates and is audited", () => {
  const store = memoryStore();
  const svc = new PaymentService({ store, secrets: { getSecret: () => null } });
  svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "grant" });
  assert.throws(
    () => svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "admin-2", actorRole: "ADMIN", reason: "revoke" }),
    /PAYMENT_DELEGATION_FOUNDER_ONLY/
  );
  const revoked = svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "revoke" });
  assert.equal(revoked.active, false);
  assert.ok(revoked.revokedAt);
  assert.equal(revoked.revokedBy, "founder");
  assert.equal(svc.isDelegationActive({ tenantScope: "org-a", actor: "admin-1" }), false);
  assert.throws(() => svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "again" }), /PAYMENT_DELEGATION_NOT_FOUND/);
});

test("checkout: TEST mode requires an authenticated, Founder-delegated Admin actor", () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_del" };
  const svc = new PaymentService({ store, secrets });
  enableTest(svc, "org-a");
  // unauthenticated actor (no actor) rejected when an explicit ADMIN role is presented
  assert.throws(
    () => svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "a@b.co", actorRole: "ADMIN" }),
    /PAYMENT_TEST_CHECKOUT_AUTH_REQUIRED/
  );
  // un-delegated admin actor rejected
  assert.throws(
    () => svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "a@b.co", actor: "admin-1", actorRole: "ADMIN" }),
    /PAYMENT_TEST_CHECKOUT_NOT_DELEGATED/
  );
  // Founder bypasses delegation
  const founderCheckout = svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "a@b.co", actor: "founder", actorRole: "FOUNDER" });
  assert.equal(founderCheckout.environment, "TEST");
  // delegate then admin checkout succeeds
  svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "delegate" });
  const adminCheckout = svc.startPayment({ tenantScope: "org-a", amountKobo: 2000, email: "b@b.co", actor: "admin-1", actorRole: "ADMIN" });
  assert.equal(adminCheckout.environment, "TEST");
  // revoke then admin checkout rejected again
  svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "revoke" });
  assert.throws(
    () => svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "c@b.co", actor: "admin-1", actorRole: "ADMIN" }),
    /PAYMENT_TEST_CHECKOUT_NOT_DELEGATED/
  );
});

test("checkout: legacy caller without explicit role is unaffected by delegation gating", () => {
  const store = memoryStore();
  const svc = new PaymentService({ store, secrets: { getSecret: () => "sk_test_leg" } });
  enableTest(svc, "org-a");
  const checkout = svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "a@b.co", metadata: { adminInitiated: true } });
  assert.equal(checkout.environment, "TEST");
  assert.equal(svc.isDelegationActive({ tenantScope: "org-a", actor: "anyone" }), false);
});

test("checkout: TEST mode legacy caller with an actor but no explicit role is not delegation-gated (documented legacy exception)", () => {
  const store = memoryStore();
  const svc = new PaymentService({ store, secrets: { getSecret: () => "sk_test_leg" } });
  enableTest(svc, "org-a");
  const checkout = svc.startPayment({ tenantScope: "org-a", amountKobo: 1000, email: "a@b.co", actor: "admin-1", metadata: { adminInitiated: true } });
  assert.equal(checkout.environment, "TEST");
  assert.equal(svc.isDelegationActive({ tenantScope: "org-a", actor: "admin-1" }), false);
});

test("delegation: grant/revoke audit trail is recorded", () => {
  const bus = { published: [], publish(t, p) { this.published.push({ topic: t, payload: p }); } };
  const svc = new PaymentService({ store: memoryStore(), secrets: { getSecret: () => null }, eventBus: bus });
  svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "grant" });
  svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "revoke" });
  const actions = bus.published.map((p) => p.payload.action);
  assert.ok(actions.includes("PAYMENT_TEST_CHECKOUT_DELEGATED"));
  assert.ok(actions.includes("PAYMENT_TEST_CHECKOUT_REVOKED"));
  const grant = bus.published.find((p) => p.payload.action === "PAYMENT_TEST_CHECKOUT_DELEGATED").payload;
  assert.equal(grant.actor, "admin-1");
  assert.equal(grant.grantedBy, "founder");
  const rev = bus.published.find((p) => p.payload.action === "PAYMENT_TEST_CHECKOUT_REVOKED").payload;
  assert.equal(rev.actor, "admin-1");
  assert.equal(rev.revokedBy, "founder");
});

test("delegation: grant/revoke survives reload from durable store", async () => {
  const store = memoryStore();
  const svc = new PaymentService({ store, secrets: { getSecret: () => null } });
  svc.delegateTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "grant" });
  const reloaded = new PaymentService({ store, secrets: { getSecret: () => null } });
  assert.equal(reloaded.isDelegationActive({ tenantScope: "org-a", actor: "admin-1" }), true);
  assert.equal(reloaded.listDelegations({ tenantScope: "org-a" }).length, 1);
  assert.equal(reloaded.listDelegations({ tenantScope: "org-a", activeOnly: true }).length, 1);
  await svc.revokeTestCheckout({ tenantScope: "org-a", actor: "admin-1", by: "founder", actorRole: "FOUNDER", reason: "revoke" });
  const reloaded2 = new PaymentService({ store, secrets: { getSecret: () => null } });
  assert.equal(reloaded2.isDelegationActive({ tenantScope: "org-a", actor: "admin-1" }), false);
});
