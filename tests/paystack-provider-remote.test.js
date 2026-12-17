import { test } from "node:test";
import assert from "node:assert/strict";
import PaystackProvider from "../src/payments/PaystackProvider.js";
import PaymentService from "../src/payments/PaymentService.js";

const key = "sk_test_ade_remote";
const store = () => {
  const data = new Map();
  return { readSection: (k) => data.get(k) || null, writeSection: (k,v) => data.set(k, structuredClone(v)), async writeSectionAsync(k,v) { data.set(k, structuredClone(v)); }, data };
};
const secrets = () => {
  const data = new Map();
  return { setSecret: (k,v) => data.set(k,v), getSecret: (k) => data.get(k) || null };
};

test("Paystack initializes a provider checkout with a server-owned reference", async () => {
  const calls = [];
  const provider = new PaystackProvider({ environment: "TEST", secretKey: key, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ status: true, data: { reference: "ade-reference-1", authorization_url: "https://checkout.paystack.com/test", access_code: "access-1" } }), { status: 200 });
  }});
  const result = await provider.initializePaymentRemote({ amountKobo: 12000, email: "buyer@example.com", reference: "ade-reference-1", metadata: { tenant: "not-authoritative" } });
  assert.equal(result.providerContacted, true);
  assert.equal(result.checkoutUrl, "https://checkout.paystack.com/test");
  assert.equal(calls[0].url, "https://api.paystack.co/transaction/initialize");
  assert.equal(calls[0].options.headers.Authorization, "Bearer " + key);
  assert.equal(JSON.parse(calls[0].options.body).reference, "ade-reference-1");
});

test("Paystack rejects mismatched references returned by initialize and verify", async () => {
  const init = new PaystackProvider({ environment: "TEST", secretKey: key, fetchImpl: async () => new Response(JSON.stringify({ status: true, data: { reference: "other", authorization_url: "https://checkout.paystack.com/x" } }), { status: 200 }) });
  await assert.rejects(init.initializePaymentRemote({ amountKobo: 1000, email: "a@b.co", reference: "expected" }), /PAYSTACK_REFERENCE_MISMATCH/);
  const verify = new PaystackProvider({ environment: "TEST", secretKey: key, fetchImpl: async () => new Response(JSON.stringify({ status: true, data: { reference: "other", status: "success" } }), { status: 200 }) });
  await assert.rejects(verify.verifyTransactionRemote({ reference: "expected" }), /PAYSTACK_REFERENCE_MISMATCH/);
});

test("PaymentService starts and verifies a tenant-owned Paystack transaction", async () => {
  const persisted = store(), vault = secrets();
  let reference = "";
  const fetchImpl = async (url, options = {}) => {
    if (url.includes("/bank?")) return new Response(JSON.stringify({ status: true, data: [{ name: "Test Bank" }] }), { status: 200 });
    if (url.endsWith("/transaction/initialize")) {
      const body = JSON.parse(options.body); reference = body.reference;
      return new Response(JSON.stringify({ status: true, data: { reference, authorization_url: "https://checkout.paystack.com/live-test", access_code: "access" } }), { status: 200 });
    }
    return new Response(JSON.stringify({ status: true, data: { reference, status: "success", amount: 250000, currency: "NGN", customer: { email: "buyer@example.com" }, paid_at: "2026-12-16T10:00:00Z" } }), { status: 200 });
  };
  const service = new PaymentService({ store: persisted, secrets: vault, fetchImpl });
  service.configure({ tenantScope: "tenant-a", environment: "TEST", secretKey: key, actor: "tenant-admin", reason: "test config" });
  await service.verifyAsync({ tenantScope: "tenant-a", actor: "tenant-admin" });
  service.setState({ tenantScope: "tenant-a", to: "TEST", actor: "tenant-admin", reason: "test enabled" });
  service.setCustomerFacing({ tenantScope: "tenant-a", on: true, actor: "tenant-admin", reason: "test enabled" });
  const started = await service.startPaymentAsync({ tenantScope: "tenant-a", amountKobo: 250000, email: "buyer@example.com" });
  assert.equal(started.providerContacted, true);
  assert.equal(started.checkoutUrl, "https://checkout.paystack.com/live-test");
  assert.equal(service.tenantScopeForReference(reference), "tenant-a");
  assert.equal(persisted.data.get("paymentService").pending[reference].status, "INITIALIZED");
  const verified = await service.verifyTransactionAsync({ tenantScope: "tenant-a", reference });
  assert.equal(verified.status, "SUCCESS");
  assert.equal(verified.amountKobo, 250000);
  assert.equal(verified.entitlementApplied, false);
  await assert.rejects(service.verifyTransactionAsync({ tenantScope: "tenant-b", reference }), /PAYMENT_INTENT_NOT_FOUND/);
});
