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

function grantPayment(svc, scope, amountKobo = 250000) {
  const started = svc.startPayment({ tenantScope: scope, amountKobo, email: "buyer@example.com", metadata: { adminInitiated: true } });
  const intent = svc._pending.get(started.reference);
  intent.status = "GRANTED";
  intent.grantedAt = new Date().toISOString();
  return intent;
}

test("refunds: initiation creates a persisted PENDING refund and audits", () => {
  const bus = { published: [], publish(t, p) { this.published.push({ topic: t, payload: p }); } };
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  const svc = new PaymentService({ store, secrets, eventBus: bus });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = svc.initiateRefund({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "customer request", actor: "admin" });
  assert.equal(refund.refundReference.startsWith("ade-refund-"), true);
  assert.equal(refund.reference, intent.reference);
  assert.equal(refund.tenantScope, "org-a");
  assert.equal(refund.amountKobo, 10000);
  assert.equal(refund.currency, "NGN");
  assert.equal(refund.reason, "customer request");
  assert.equal(refund.actor, "admin");
  assert.equal(refund.status, "PENDING");
  assert.ok(refund.createdAt);
  assert.equal(refund.resolvedAt, null);
  const stored = svc.getRefund({ refundReference: refund.refundReference });
  assert.equal(stored.status, "PENDING");
  assert.equal(svc.listRefunds({ tenantScope: "org-a" }).length, 1);
  assert.equal(svc.listRefunds({ tenantScope: "org-a", status: "PENDING" }).length, 1);
  assert.equal(svc.listRefunds({ tenantScope: "org-a", status: "REFUNDED" }).length, 0);
  const actions = bus.published.map((p) => p.payload.action);
  assert.ok(actions.includes("PAYMENT_REFUND_INITIATED"));
});

test("refunds: initiation rejects invalid input", () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  const svc = new PaymentService({ store, secrets });
  enableTest(svc, "org-a");
  const granted = grantPayment(svc, "org-a", 250000);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: "missing", amountKobo: 1000, reason: "r", actor: "a" }), /PAYMENT_REFUND_INTENT_NOT_FOUND/);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: granted.reference, amountKobo: 0, reason: "r", actor: "a" }), /PAYMENT_REFUND_AMOUNT_INVALID/);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: granted.reference, amountKobo: 9999999, reason: "r", actor: "a" }), /PAYMENT_REFUND_EXCEEDS/);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: granted.reference, amountKobo: 1000, reason: "", actor: "a" }), /PAYMENT_REFUND_REASON_REQUIRED/);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: granted.reference, amountKobo: 1000, reason: "r", actor: "" }), /PAYMENT_REFUND_ACTOR_REQUIRED/);
  const notGranted = svc.startPayment({ tenantScope: "org-a", amountKobo: 250000, email: "buyer@example.com", metadata: { adminInitiated: true } });
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: notGranted.reference, amountKobo: 1000, reason: "r", actor: "a" }), /PAYMENT_REFUND_NOT_GRANTED/);
  // amount exceeds original
  const big = grantPayment(svc, "org-a", 1000);
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-a", reference: big.reference, amountKobo: 2000, reason: "r", actor: "a" }), /PAYMENT_REFUND_EXCEEDS/);
  // wrong tenant for a granted reference
  assert.throws(() => svc.initiateRefund({ tenantScope: "org-b", reference: granted.reference, amountKobo: 1000, reason: "r", actor: "a" }), /PAYMENT_REFUND_INTENT_NOT_FOUND/);
});

test("refunds: provider initiation sends stable ADE refund reference and lookup works without provider ID", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  let submitted = null;
  const fetchImpl = async (url, options = {}) => {
    if (String(url) === "https://api.paystack.co/refund" && options.method === "POST") {
      submitted = JSON.parse(options.body);
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: submitted.reference, status: "pending" } }; } };
    }
    if (String(url).includes("/refund?reference=")) {
      const lookup = decodeURIComponent(String(url).split("reference=")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: [{ id: 741, reference: lookup, status: "processed", amount: 10000, currency: "NGN" }] }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      const ref = decodeURIComponent(String(url).split("/transaction/verify/")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: ref, status: "reversed", amount: 250000, currency: "NGN" } }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = await svc.initiateRefundAsync({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "r", actor: "admin" });
  assert.equal(submitted.transaction, intent.reference);
  assert.equal(submitted.reference, refund.refundReference);
  assert.equal(refund.providerReference, refund.refundReference);
  assert.equal(refund.providerRefundId, null);
  const result = await svc.reconcileRefunds({ tenantScope: "org-a", reference: intent.reference, actor: "admin" });
  assert.equal(result.reconciled, 1);
  assert.equal(svc.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
});

test("refunds: legacy refund without ADE provider reference is recovered by exact transaction evidence", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  let transactionLookups = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes("/refund?reference=")) {
      return { ok: true, status: 200, async json() { return { status: true, data: [] }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      transactionLookups += 1;
      const ref = decodeURIComponent(String(url).split("/transaction/verify/")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: { id: 323, reference: ref, status: "reversed", amount: 250000, currency: "NGN" } }; } };
    }
    if (String(url).includes("/refund?transaction=")) {
      assert.equal(String(url).endsWith("transaction=323"), true);
      return { ok: true, status: 200, async json() { return { status: true, data: [{ id: 741, transaction: 323, reference: "paystack-generated-ref", status: "processed", amount: 10000, currency: "NGN", merchant_note: "legacy gate 6 refund" }] }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = svc.initiateRefund({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "legacy gate 6 refund", actor: "admin" });
  const result = await svc.reconcileRefunds({ tenantScope: "org-a", reference: intent.reference, actor: "admin" });
  assert.equal(result.attempted, 1);
  assert.equal(result.reconciled, 1);
  assert.equal(result.failed, 0);
  assert.equal(svc.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
  assert.equal(transactionLookups, 2);
});

test("refunds: reconciliation marks provider-confirmed refunds REFUNDED and persists", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  const fetchImpl = async (url) => {
    if (String(url).includes("/refund?reference=")) {
      return { ok: true, status: 200, async json() { return { status: true, data: [{ reference: refund.refundReference, status: "processed", amount: 10000, currency: "NGN" }] }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      const ref = decodeURIComponent(String(url).split("/transaction/verify/")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: ref, status: "success", amount: 250000, currency: "NGN" } }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = svc.initiateRefund({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "r", actor: "admin" });
  assert.equal(refund.status, "PENDING");
  const result = await svc.reconcileRefunds({ tenantScope: "org-a", actor: "admin" });
  assert.equal(result.attempted, 1);
  assert.equal(result.reconciled, 1);
  assert.equal(result.failed, 0);
  assert.equal(svc.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
  assert.ok(svc.getRefund({ refundReference: refund.refundReference }).resolvedAt);
  const reloaded = new PaymentService({ store, secrets, fetchImpl });
  assert.equal(reloaded.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
});

test("refunds: reconciliation keeps provider-unconfirmed refunds PENDING (not REFUNDED, not FAILED)", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  const fetchImpl = async (url) => {
    if (String(url).includes("/refund?reference=")) {
      return { ok: true, status: 200, async json() { return { status: true, data: [{ reference: refund.refundReference, status: "processing", amount: 10000, currency: "NGN" }] }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = svc.initiateRefund({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "r", actor: "admin" });
  const result = await svc.reconcileRefunds({ tenantScope: "org-a", actor: "admin" });
  assert.equal(result.attempted, 1);
  assert.equal(result.reconciled, 0);
  assert.equal(result.failed, 0);
  assert.equal(result.results[0].status, "PENDING");
  const stored = svc.getRefund({ refundReference: refund.refundReference });
  assert.equal(stored.status, "PENDING");
  assert.equal(stored.errorCode, null);
  assert.equal(svc.listRefunds({ tenantScope: "org-a", status: "PENDING" }).length, 1);
  assert.equal(svc.listRefunds({ tenantScope: "org-a", status: "REFUNDED" }).length, 0);
});

test("refunds: transient provider verification failures remain PENDING and retry to REFUNDED", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  let lookupAttempts = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes("/refund?reference=")) {
      lookupAttempts += 1;
      if (lookupAttempts === 1) return { ok: false, status: 404, async json() { return { status: false, message: "not found yet" }; } };
      const lookup = decodeURIComponent(String(url).split("reference=")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: [{ reference: lookup, status: "processed", amount: 10000, currency: "NGN" }] }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      const ref = decodeURIComponent(String(url).split("/transaction/verify/")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: ref, status: "success", amount: 250000, currency: "NGN" } }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  const intent = grantPayment(svc, "org-a");
  const refund = svc.initiateRefund({ tenantScope: "org-a", reference: intent.reference, amountKobo: 10000, reason: "r", actor: "admin" });
  const first = await svc.reconcileRefunds({ tenantScope: "org-a", reference: intent.reference, actor: "admin" });
  assert.equal(first.attempted, 1);
  assert.equal(first.failed, 0);
  assert.equal(first.results[0].status, "PENDING");
  assert.equal(svc.getRefund({ refundReference: refund.refundReference }).status, "PENDING");
  const second = await svc.reconcileRefunds({ tenantScope: "org-a", reference: intent.reference, actor: "admin" });
  assert.equal(second.attempted, 1);
  assert.equal(second.reconciled, 1);
  assert.equal(second.failed, 0);
  assert.equal(svc.getRefund({ refundReference: refund.refundReference }).status, "REFUNDED");
  assert.equal(lookupAttempts, 2);
});

test("refunds: reconciliation scopes by tenant and reference", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ref" };
  let refundCalls = 0;
  let verifyCalls = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes("/refund?reference=")) {
      refundCalls += 1;
      const lookup = decodeURIComponent(String(url).split("reference=")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: [{ reference: lookup, status: "processed", amount: 1000, currency: "NGN" }] }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      verifyCalls += 1;
      const ref = decodeURIComponent(String(url).split("/transaction/verify/")[1]);
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: ref, status: "success", amount: 250000, currency: "NGN" } }; } };
    }
    throw new Error("UNEXPECTED_PAYSTACK_URL");
  };
  const svc = new PaymentService({ store, secrets, fetchImpl });
  enableTest(svc, "org-a");
  enableTest(svc, "org-b");
  const a = grantPayment(svc, "org-a");
  const b = grantPayment(svc, "org-b");
  svc.initiateRefund({ tenantScope: "org-a", reference: a.reference, amountKobo: 1000, reason: "r", actor: "admin" });
  svc.initiateRefund({ tenantScope: "org-b", reference: b.reference, amountKobo: 1000, reason: "r", actor: "admin" });
  const onlyA = await svc.reconcileRefunds({ tenantScope: "org-a", actor: "admin" });
  assert.equal(onlyA.reconciled, 1);
  assert.equal(onlyA.attempted, 1);
  const onlyB = await svc.reconcileRefunds({ reference: b.reference, actor: "admin" });
  assert.equal(onlyB.reconciled, 1);
  assert.equal(onlyB.attempted, 1);
  assert.equal(refundCalls, 2);
  assert.equal(verifyCalls, 2);
});
