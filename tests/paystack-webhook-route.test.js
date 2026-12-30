import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ade-paystack-webhook-route-"));
const previousCwd = process.cwd();
const previousVaultKey = process.env.ADE_TENANT_SECRET_VAULT_KEY;
const previousCredentialStore = process.env.ADE_CREDENTIAL_STORE_FILE;
const originalFetch = globalThis.fetch;
process.chdir(sandbox);
process.env.ADE_TENANT_SECRET_VAULT_KEY = "paystack-webhook-route-test-vault-key-32-bytes";
process.env.ADE_CREDENTIAL_STORE_FILE = path.join(sandbox, "admin-credential.json");

const providerCalls = [];
globalThis.fetch = async (url, options = {}) => {
  const target = String(url);
  providerCalls.push({ url: target, method: options.method || "GET" });
  if (target.startsWith("https://api.paystack.co/bank?")) {
    return new Response(JSON.stringify({ status: true, data: [{ name: "Test Bank" }] }), { status: 200 });
  }
  if (target === "https://api.paystack.co/transaction/initialize") {
    const payload = JSON.parse(String(options.body || "{}"));
    return new Response(JSON.stringify({
      status: true,
      data: {
        authorization_url: "https://checkout.paystack.com/ade-test",
        access_code: "ade-test-access",
        reference: payload.reference
      }
    }), { status: 200 });
  }
  if (target.startsWith("https://api.paystack.co/transaction/verify/")) {
    const reference = decodeURIComponent(target.split("/transaction/verify/")[1]);
    return new Response(JSON.stringify({
      status: true,
      data: {
        reference, status: "success", amount: 10000, currency: "NGN",
        domain: "test", customer: { email: "buyer@example.com" }
      }
    }), { status: 200 });
  }
  if (target === "https://api.paystack.co/refund" && options.method === "POST") {
    return new Response(JSON.stringify({
      status: true,
      data: { id: 9001, status: "pending", amount: 10000, currency: "NGN" }
    }), { status: 200 });
  }
  if (target === "https://api.paystack.co/refund/9001") {
    return new Response(JSON.stringify({
      status: true,
      data: { id: 9001, status: "sent", amount: 10000, currency: "NGN" }
    }), { status: 200 });
  }
  return originalFetch(url, options);
};

const { app, kernelReady, storageHydration, commercialEntitlement } = await import("../src/app.js");
const service = commercialEntitlement.paymentService;
const tenantScope = `paystack-webhook-route-${Date.now()}`;
const secret = "sk_test_webhook_route_only";

let server = null;
let baseUrl = "";

async function postWebhook(event, signature = "") {
  const rawBody = JSON.stringify(event);
  const response = await originalFetch(`${baseUrl}/api/v1/payments/webhook/paystack`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(signature ? { "x-paystack-signature": signature } : {})
    },
    body: rawBody
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

function sign(body) {
  return crypto.createHmac("sha512", secret).update(body).digest("hex");
}

before(async () => {
  await Promise.all([kernelReady, storageHydration]);
  await service.configureAsync({
    tenantScope, environment: "TEST", secretKey: secret,
    actor: "WEBHOOK_ROUTE_TEST", reason: "isolated route regression fixture"
  });
  await service.verifyAsync({ tenantScope, actor: "WEBHOOK_ROUTE_TEST" });
  service.setState({
    tenantScope, to: "TEST", actor: "WEBHOOK_ROUTE_TEST",
    reason: "isolated TEST-only webhook regression fixture"
  });
  const charge = await service.createAdminTestChargeAsync({
    tenantScope, amountKobo: 10000, email: "buyer@example.com",
    actor: "WEBHOOK_ROUTE_TEST_FOUNDER", reason: "route regression charge"
  });
  service.__webhookTestReference = charge.reference;
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  process.chdir(previousCwd);
  if (previousVaultKey === undefined) delete process.env.ADE_TENANT_SECRET_VAULT_KEY;
  else process.env.ADE_TENANT_SECRET_VAULT_KEY = previousVaultKey;
  if (previousCredentialStore === undefined) delete process.env.ADE_CREDENTIAL_STORE_FILE;
  else process.env.ADE_CREDENTIAL_STORE_FILE = previousCredentialStore;
  globalThis.fetch = originalFetch;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

test("Paystack webhook route refreshes cross-instance intents, verifies signatures, reconciles charges and refunds", async () => {
  const reference = service.__webhookTestReference;
  assert.ok(reference);

  const missingReference = await postWebhook({ event: "charge.success", data: { amount: 10000 } });
  assert.equal(missingReference.status, 400);
  assert.equal(missingReference.body.error, "PAYMENT_REFERENCE_REQUIRED");

  // Simulate a warm serverless instance whose in-memory intent map predates
  // a checkout created by another invocation. The durable record remains.
  service._pending.clear();
  assert.equal(service.tenantScopeForReference(reference), null);

  const chargeEvent = {
    event: "charge.success",
    data: {
      id: 7001, reference, amount: 10000, currency: "NGN", status: "success",
      domain: "test", customer: { email: "buyer@example.com" }
    }
  };
  const chargeBody = JSON.stringify(chargeEvent);
  const invalidSignature = await postWebhook(chargeEvent, "not-a-valid-signature");
  assert.equal(invalidSignature.status, 401);

  const paid = await postWebhook(chargeEvent, sign(chargeBody));
  assert.equal(paid.status, 200);
  assert.equal(paid.body.outcome, "GRANT");
  assert.ok(paid.body.financial.fingerprint);
  assert.ok(paid.body.financial.reconOutcome);
  const replay = await postWebhook(chargeEvent, sign(chargeBody));
  assert.equal(replay.status, 200);
  assert.equal(replay.body.duplicate, true);
  const settledIntent = service._pending.get(reference);
  assert.equal(settledIntent.status, "GRANTED");
  assert.equal(settledIntent.paymentStatus, "PAID");
  assert.equal(settledIntent.reconciliationStatus, "RECONCILED");

  const refund = await service.initiateAdminTestRefundAsync({
    tenantScope, reference, amountKobo: 10000,
    actor: "WEBHOOK_ROUTE_TEST_FOUNDER", reason: "isolated refund webhook proof"
  });
  assert.equal(refund.status, "PENDING");
  assert.equal(refund.providerRefundId, "9001");

  const refundEvent = {
    event: "refund.processed",
    data: {
      id: 9001, reference: "refund-event-reference-9001", transaction_reference: reference, amount: 10000,
      currency: "NGN", status: "processed"
    }
  };
  const refundBody = JSON.stringify(refundEvent);
  const refunded = await postWebhook(refundEvent, sign(refundBody));
  assert.equal(refunded.status, 200);
  assert.equal(refunded.body.outcome, "REFUND_RECEIVED");
  assert.equal(refunded.body.refundReconciliation.reconciled, 1);
  assert.equal(service.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");

  const status = service.status({ tenantScope });
  assert.equal(status.state, "TEST");
  assert.equal(status.customerFacing, "OFF");
  assert.equal(status.environment, "TEST");
  assert.equal(providerCalls.some((call) => call.url.includes("/transaction/verify/")), true);
});
