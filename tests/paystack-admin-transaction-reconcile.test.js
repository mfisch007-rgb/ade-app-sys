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

test("Gate 6: admin TEST charge verifies with Paystack and persists PAID/RECONCILED across a fresh service instance", async () => {
  const store = memoryStore();
  const secret = "sk_test_gate6_reconcile_fixture";
  const secrets = { getSecret: () => secret, getSecretAsync: async () => secret };
  let verifyCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    if (String(url) === "https://api.paystack.co/transaction/initialize") {
      const body = JSON.parse(String(options.body || "{}"));
      return new Response(JSON.stringify({ status: true, data: {
        reference: body.reference, authorization_url: "https://checkout.paystack.com/test",
        access_code: "test-access"
      }}), { status: 200 });
    }
    if (String(url).startsWith("https://api.paystack.co/transaction/verify/")) {
      verifyCalls += 1;
      return new Response(JSON.stringify({ status: true, data: {
        id: 99123, reference: decodeURIComponent(String(url).split("/transaction/verify/")[1]),
        status: "success", amount: 10000, currency: "NGN", domain: "test",
        paid_at: "2026-12-30T20:00:00.000Z", customer: { email: "gate6@example.com" }
      }}), { status: 200 });
    }
    throw new Error("UNEXPECTED_PROVIDER_REQUEST");
  };
  const service = new PaymentService({ store, secrets, fetchImpl });
  const cfg = service._config("default");
  cfg.environment = "TEST";
  cfg.state = "TEST";
  cfg.verified = true;
  cfg.customerFacing = "OFF";
  service._save("default", cfg);

  const charge = await service.createAdminTestChargeAsync({
    tenantScope: "default", amountKobo: 10000, email: "gate6@example.com",
    actor: "gate6-founder", reason: "Gate 6 verification regression"
  });
  assert.equal(service.getIntent(charge.reference).status, "INITIALIZED");

  const result = await service.reconcileAdminTestChargeAsync({
    tenantScope: "default", reference: charge.reference, actor: "gate6-founder"
  });
  assert.equal(result.paymentStatus, "PAID");
  assert.equal(result.reconciliationStatus, "RECONCILED");

  const fresh = new PaymentService({ store, secrets, fetchImpl });
  const persisted = fresh.getIntent(charge.reference);
  assert.equal(persisted.status, "PAID");
  assert.equal(persisted.paymentStatus, "PAID");
  assert.equal(persisted.reconciliationStatus, "RECONCILED");
  assert.equal(persisted.reconciliationSource, "PAYSTACK_SERVER_VERIFY");

  const duplicate = await fresh.reconcileAdminTestChargeAsync({
    tenantScope: "default", reference: charge.reference, actor: "gate6-founder"
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(verifyCalls, 1);
  assert.equal(fresh.status({ tenantScope: "default" }).customerFacing, "OFF");
  assert.equal(fresh.status({ tenantScope: "default" }).state, "TEST");
});
