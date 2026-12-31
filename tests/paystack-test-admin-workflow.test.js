import { test } from "node:test";
import assert from "node:assert/strict";
import PaymentService from "../src/payments/PaymentService.js";
import { requirePaymentTestElevation } from "../src/app.js";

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
function makeService(fetchImpl) {
  const bus = { published: [], publish(topic, payload) { this.published.push({ topic, payload }); } };
  const service = new PaymentService({
    store: memoryStore(),
    secrets: { getSecret: () => "sk_test_gate6_admin_workflow" },
    eventBus: bus,
    fetchImpl
  });
  const cfg = service._config("tenant-g6");
  cfg.state = "TEST";
  cfg.environment = "TEST";
  cfg.verified = true;
  cfg.customerFacing = "OFF";
  service._save("tenant-g6", cfg);
  return { service, bus };
}

test("GATE6 blocks admin TEST charge when state is DISABLED or LIVE", async () => {
  for (const state of ["DISABLED", "LIVE"]) {
    const { service } = makeService(async () => { throw new Error("PROVIDER_MUST_NOT_BE_CALLED"); });
    const cfg = service._config("tenant-g6");
    cfg.state = state;
    service._save("tenant-g6", cfg);
    await assert.rejects(
      service.createAdminTestChargeAsync({ tenantScope: "tenant-g6", amountKobo: 10000, email: "test@example.com", actor: "founder", reason: "gate6 state block" }),
      /PAYMENT_TEST_ONLY_REQUIRED/
    );
    service._pending.set("blocked-refund", {
      reference: "blocked-refund", tenantScope: "tenant-g6", status: "GRANTED",
      environment: "TEST", adminTestWorkflow: true, amountKobo: 10000
    });
    await assert.rejects(
      service.initiateAdminTestRefundAsync({ tenantScope: "tenant-g6", reference: "blocked-refund", amountKobo: 10000, actor: "founder", reason: "gate6 refund state block" }),
      /PAYMENT_TEST_ONLY_REQUIRED/
    );
  }
});

test("GATE6 rejects TEST label when environment or credential verification is not TEST-ready", async () => {
  const { service } = makeService(async () => { throw new Error("PROVIDER_MUST_NOT_BE_CALLED"); });
  const cfg = service._config("tenant-g6");
  cfg.environment = "LIVE";
  service._save("tenant-g6", cfg);
  await assert.rejects(
    service.createAdminTestChargeAsync({ tenantScope: "tenant-g6", amountKobo: 10000, email: "test@example.com", actor: "founder", reason: "environment block" }),
    /PAYMENT_TEST_ONLY_REQUIRED/
  );
  cfg.environment = "TEST";
  cfg.verified = false;
  service._save("tenant-g6", cfg);
  await assert.rejects(
    service.createAdminTestChargeAsync({ tenantScope: "tenant-g6", amountKobo: 10000, email: "test@example.com", actor: "founder", reason: "verification block" }),
    /PAYMENT_TEST_ONLY_REQUIRED/
  );
});

test("GATE6 creates a TEST charge while CUSTOMER remains OFF and audits actor/reason", async () => {
  const { service, bus } = makeService(async (url, options) => {
    assert.match(String(url), /transaction\/initialize$/);
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    assert.equal(body.amount, 10000);
    assert.equal(body.metadata.includes("adminTestWorkflow"), true);
    return { ok: true, status: 200, async json() { return { status: true, data: { reference: body.reference, authorization_url: "https://checkout.paystack.com/test-g6", access_code: "test-access" } }; } };
  });
  const result = await service.createAdminTestChargeAsync({
    tenantScope: "tenant-g6", amountKobo: 10000, email: "test@example.com",
    actor: "founder-g6", reason: "Gate 6 controlled TEST charge"
  });
  assert.equal(result.environment, "TEST");
  assert.equal(result.providerContacted, true);
  assert.equal(result.checkoutUrl, "https://checkout.paystack.com/test-g6");
  assert.equal(service.status({ tenantScope: "tenant-g6" }).customerFacing, "OFF");
  assert.ok(bus.published.some((event) => event.payload.action === "PAYMENT_TEST_CHARGE_INITIATED" && event.payload.actor === "founder-g6"));
  assert.equal(JSON.stringify(service.status({ tenantScope: "tenant-g6" })).includes("sk_test_gate6_admin_workflow"), false);
});

test("GATE6 refund reconciliation marks REFUNDED only after Paystack confirms refund and original transaction", async () => {
  let reference = "";
  const { service, bus } = makeService(async (url, options = {}) => {
    const value = String(url);
    if (value.endsWith("/transaction/initialize")) {
      const body = JSON.parse(options.body); reference = body.reference;
      return { ok: true, status: 200, async json() { return { status: true, data: { reference, authorization_url: "https://checkout.paystack.com/test-g6", access_code: "test-access" } }; } };
    }
    if (value.endsWith("/refund")) {
      return { ok: true, status: 200, async json() { return { status: true, data: { id: 706, status: "pending", amount: 10000, currency: "NGN" } }; } };
    }
    if (value.endsWith("/refund/706")) {
      return { ok: true, status: 200, async json() { return { status: true, data: { id: 706, status: "sent", amount: 10000, currency: "NGN" } }; } };
    }
    if (value.includes("/transaction/verify/")) {
      return { ok: true, status: 200, async json() { return { status: true, data: { reference, status: "success", amount: 10000, currency: "NGN", domain: "test", customer: { email: "test@example.com" } } }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL " + value);
  });
  await service.createAdminTestChargeAsync({
    tenantScope: "tenant-g6", amountKobo: 10000, email: "test@example.com",
    actor: "founder-g6", reason: "Gate 6 charge"
  });
  const intent = service._pending.get(reference);
  const paid = await service.reconcileAdminTestChargeAsync({ tenantScope: "tenant-g6", reference, actor: "founder-g6" });
  assert.equal(paid.paymentStatus, "PAID");
  assert.equal(paid.reconciliationStatus, "RECONCILED");
  const refund = await service.initiateAdminTestRefundAsync({
    tenantScope: "tenant-g6", reference, amountKobo: 10000,
    actor: "founder-g6", reason: "Gate 6 TEST refund"
  });
  assert.equal(refund.adminTestWorkflow, true);
  assert.equal(refund.status, "PENDING");
  const reconciled = await service.reconcileAdminTestRefundsAsync({ tenantScope: "tenant-g6", reference, actor: "founder-g6" });
  assert.equal(reconciled.reconciled, 1);
  assert.equal(service.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
  assert.ok(bus.published.some((event) => event.payload.action === "PAYMENT_TEST_REFUND_INITIATED"));
});

test("GATE6 admin TEST refund rejects a non-admin TEST intent and preserves tenant scope", async () => {
  const { service } = makeService(async () => { throw new Error("PROVIDER_MUST_NOT_BE_CALLED"); });
  service._pending.set("not-admin-test", { reference: "not-admin-test", tenantScope: "tenant-g6", status: "GRANTED", environment: "TEST", adminTestWorkflow: false, amountKobo: 10000 });
  await assert.rejects(
    service.initiateAdminTestRefundAsync({ tenantScope: "tenant-g6", reference: "not-admin-test", amountKobo: 10000, actor: "founder", reason: "scope test" }),
    /PAYMENT_TEST_REFUND_INTENT_NOT_FOUND/
  );
  const otherTenantConfig = service._config("other-tenant");
  otherTenantConfig.state = "TEST";
  otherTenantConfig.environment = "TEST";
  otherTenantConfig.verified = true;
  otherTenantConfig.customerFacing = "OFF";
  service._save("other-tenant", otherTenantConfig);
  await assert.rejects(
    service.initiateAdminTestRefundAsync({ tenantScope: "other-tenant", reference: "not-admin-test", amountKobo: 10000, actor: "founder", reason: "scope test" }),
    /PAYMENT_TEST_REFUND_INTENT_NOT_FOUND/
  );
});

test("GATE6 blocks L2 ADMIN without an explicit server-verified PIN claim", () => {
  const req = { identity: { persona: "ADMIN", level: 2 }, claims: {} };
  let nextCalled = false;
  let statusCode = 200;
  let responseBody = null;
  const res = {
    status(code) { statusCode = code; return this; },
    json(body) { responseBody = body; return this; }
  };

  requirePaymentTestElevation(req, res, () => { nextCalled = true; });

  assert.equal(nextCalled, false);
  assert.equal(statusCode, 403);
  assert.equal(responseBody?.error, "ELEVATED_PIN_REQUIRED");
});


test("GATE6 durable history reload preserves verified TEST state and never mutates it", () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_gate6_admin_workflow" };
  const service = new PaymentService({ store, secrets, fetchImpl: async () => { throw new Error("NO_PROVIDER_CALL_EXPECTED"); } });
  const cfg = service._config("tenant-g6");
  cfg.environment = "TEST";
  cfg.state = "DISABLED";
  cfg.verified = true;
  cfg.lastVerifiedAt = "2026-12-30T03:03:40.000Z";
  cfg.customerFacing = "OFF";
  service._save("tenant-g6", cfg);
  const before = service.status({ tenantScope: "tenant-g6" });
  service.reloadFromStore();
  const after = service.status({ tenantScope: "tenant-g6" });
  assert.equal(before.verified, true);
  assert.equal(after.verified, true);
  assert.equal(after.state, "DISABLED");
  assert.equal(after.customerFacing, "OFF");
  assert.equal(after.environment, "TEST");
});

test("GATE6 elevation accepts L3 and PIN-elevated L2 claims; route role authorization remains a separate gate", () => {
  function run(req) {
    let nextCalled = false;
    let statusCode = 200;
    const res = { status(code) { statusCode = code; return this; }, json() { return this; } };
    requirePaymentTestElevation(req, res, () => { nextCalled = true; });
    return { nextCalled, statusCode };
  }
  assert.equal(run({ person: { role: "ADMIN", level: 3 } }).nextCalled, true);
  assert.equal(run({ identity: { persona: "ADMIN", level: 2, pinVerified: true } }).nextCalled, true);
});
