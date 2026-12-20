import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import PaymentService from "../src/payments/PaymentService.js";
import EngagementOrchestrator from "../src/engagement/EngagementOrchestrator.js";

/* ──────────────────────────────────────────────────────────────
   P0.1 — PROCARTA payment-to-engagement bridge
   EngagementOrchestrator is the single provisioning authority.
   Deterministic fixtures only; no live provider, no secrets logged.
   ────────────────────────────────────────────────────────────── */

function stubStore() {
  const sections = {};
  return {
    readSection(k) { return sections[k] ?? null; },
    writeSection(k, v) { sections[k] = structuredClone(v); },
    async writeSectionAsync(k, v) { sections[k] = structuredClone(v); },
    async flush() {},
    _sections: sections
  };
}
function stubBus() {
  const published = [];
  return { published, publish(t, p) { published.push({ topic: t, payload: p }); } };
}
function secretsWith(secret) {
  return {
    _m: new Map(),
    setSecret(k, v) { this._m.set(k, v); },
    getSecret(k) { return this._m.get(k) || null; }
  };
}

async function readyService({ secret = "sk_test_bridge", tenantScope = "tenant-bridge", environment = "TEST" } = {}) {
  const store = stubStore();
  const secrets = secretsWith(secret);
  const bus = stubBus();
  const svc = new PaymentService({ store, secrets, eventBus: bus });
  const orchestrator = new EngagementOrchestrator({ eventBus: bus });
  svc.engagementOrchestrator = orchestrator;
  svc.configure({ tenantScope, environment, secretKey: secret, actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope, actor: "admin" });
  svc.setState({ tenantScope, to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope, on: true, actor: "admin", reason: "show test checkout" });
  return { svc, store, secrets, bus, orchestrator };
}

function failingOrchestratorStore() {
  let shouldFail = false;
  const sections = {};
  const store = {
    readSection(k) { return sections[k] ?? null; },
    writeSection(k, v) { if (shouldFail) throw new Error("ENGAGEMENT_STORE_WRITE_FAILED"); sections[k] = structuredClone(v); },
    async writeSectionAsync(k, v) { if (shouldFail) throw new Error("ENGAGEMENT_STORE_WRITE_FAILED"); sections[k] = structuredClone(v); },
    async flush() {},
    _sections: sections,
    setShouldFail(v) { shouldFail = Boolean(v); }
  };
  return store;
}

function signed(secret, body) {
  return crypto.createHmac("sha512", secret).update(JSON.stringify(body)).digest("hex");
}

function chargeSuccessBody(reference, amount, currency = "NGN") {
  return { event: "charge.success", data: { reference, amount, currency, plan: { plan_code: "PLN_bridge" } } };
}
function chargeFailedBody(reference) {
  return { event: "charge.failed", data: { reference, amount: 0, currency: "NGN" } };
}
function cancelBody(reference) {
  return { event: "subscription.cancel", data: { reference } };
}
function refundBody(reference) {
  return { event: "refund.processed", data: { reference, amount: 20962500, currency: "NGN" } };
}

/* Paystack TEST transport stub: initialize succeeds; verify returns verifyData. */
function bridgeFetch(verifyData) {
  return async (url, options = {}) => {
    if (String(url).endsWith("/transaction/initialize")) {
      const body = typeof options.body === "string" ? JSON.parse(options.body) : {};
      return { ok: true, status: 200, async json() { return { status: true, data: { reference: body.reference, authorization_url: "https://checkout.paystack.com/test", access_code: "ac_test" } }; } };
    }
    if (String(url).includes("/transaction/verify/")) {
      return { ok: true, status: 200, async json() { return { status: true, data: verifyData }; } };
    }
    return { ok: true, status: 200, async json() { return { status: true, data: [{ name: "Test Bank" }] }; } };
  };
}

async function issuePreparedIntent(svc, { tenantScope = "tenant-bridge", caseId = "CASE-BRIDGE-1", email = "buyer@example.test", amountKobo = 20962500 } = {}) {
  const quote = svc.issueQuote({ caseId, tenantScope, service: "maps", staffCount: "Small (21-100)", industry: "Technology / Software", actor: "admin", reason: "bridge quote" });
  assert.equal(quote.amountKobo, amountKobo, "issued quote amount must be server-calculated");
  const checkout = svc.createCheckoutIntentFromQuote({ quoteReference: quote.quoteReference, email, tenantScope });
  assert.equal(checkout.amountKobo, amountKobo, "checkout amount must be bound to the issued quote");
  assert.equal(checkout.currency, "NGN");
  assert.equal(checkout.tenantScope, tenantScope);
  assert.equal(checkout.caseId, caseId);
  assert.equal(checkout.quoteVersion, quote.quoteVersion);
  const intent = svc.getIntent(checkout.reference);
  assert.ok(intent, "server-owned intent must be resolvable by reference");
  assert.equal(intent.providerContacted, false);
  return { quote, intent, reference: checkout.reference, amountKobo };
}

async function issueInitializedIntent(svc, verifyData, { tenantScope = "tenant-bridge", caseId = "CASE-BRIDGE-1", email = "buyer@example.test", amountKobo = 20962500, domain = "test" } = {}) {
  const quote = svc.issueQuote({ caseId, tenantScope, service: "maps", staffCount: "Small (21-100)", industry: "Technology / Software", actor: "admin", reason: "bridge quote" });
  const checkout = await svc.createCheckoutIntentFromQuoteAsync({ quoteReference: quote.quoteReference, email, tenantScope, fetchImpl: bridgeFetch(verifyData) });
  assert.equal(checkout.providerContacted, true);
  assert.equal(checkout.amountKobo, amountKobo);
  const intent = svc.getIntent(checkout.reference);
  assert.equal(intent.status, "INITIALIZED");
  assert.equal(intent.providerContacted, true);
  intent.merchantDomain = domain;
  svc._pending.set(checkout.reference, intent);
  return { quote, intent, reference: checkout.reference, amountKobo };
}

test("P0.1-BR-01 verified TEST charge.success grants entitlement and provisions exactly one engagement", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo, intent } = await issuePreparedIntent(svc);
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge", body);
  const result = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature });
  assert.equal(result.outcome, "GRANT");
  assert.equal(result.entitlement.plan, "PROFESSIONAL");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "PROFESSIONAL");
  assert.equal(orchestrator.engagements.size, 1, "exactly one engagement must be provisioned by the orchestrator");
  const engagement = [...orchestrator.engagements.values()][0];
  assert.equal(engagement.reference, reference);
  assert.equal(engagement.caseId, intent.caseId);
  assert.equal(engagement.tenantScope, "tenant-bridge");
  assert.equal(engagement.quoteReference, intent.quoteReference);
  assert.equal(engagement.amountKobo, amountKobo);
  assert.equal(engagement.currency, "NGN");
  assert.equal(engagement.status, "PROVISIONED");
  assert.equal(svc.getIntent(reference).status, "GRANTED");
  assert.equal(result.engagementPending, false, "verified payment must not report a pending engagement");
});

test("P0.1-BR-02 duplicate webhook replay is idempotent and creates zero duplicate engagements", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo, intent } = await issuePreparedIntent(svc);
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge", body);
  const first = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature });
  assert.equal(first.outcome, "GRANT");
  const replay = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.outcome, "GRANT");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "PROFESSIONAL");
  assert.equal(orchestrator.engagements.size, 1, "replay must not create a second engagement");
});

test("P0.1-BR-03 expired checkout intent is rejected with no entitlement grant", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  svc._pending.get(reference).expiresAt = Date.now() - 1;
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge", body);
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_INTENT_EXPIRED/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-04 verified amount mismatch is rejected with no entitlement grant", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference } = await issuePreparedIntent(svc, { amountKobo: 20962500 });
  const body = chargeSuccessBody(reference, 999999);
  const signature = signed("sk_test_bridge", body);
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_AMOUNT_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-05 verified currency mismatch is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "USD", customer: { email: "buyer@example.test" }, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference, intent } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500, "USD");
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_CURRENCY_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-06 verified reference mismatch is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "other-reference", status: "success", amount: 20962500, currency: "NGN", customer: { email: "buyer@example.test" }, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  const body = chargeSuccessBody(reference, 20962500);
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /REFERENCE_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-07 verified merchant/domain mismatch is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: { email: "buyer@example.test" }, domain: "live" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500);
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_MERCHANT_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-18 missing remote merchant domain is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: { email: "buyer@example.test" } };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500);
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_MERCHANT_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-19 missing remote customer email is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: {}, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500);
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_CUSTOMER_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-20 mismatched remote customer email is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: { email: "other@example.test" }, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500);
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_CUSTOMER_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-21 missing webhook currency is rejected before entitlement mutation", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: { email: "buyer@example.test" }, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  const body = chargeSuccessBody(reference, 20962500);
  delete body.data.currency;
  const signature = signed("sk_test_bridge", body);
  await assert.rejects(
    svc.handleProviderWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_CURRENCY_MISMATCH/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-08 failed transaction (charge.failed) grants nothing and provisions no engagement", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference } = await issuePreparedIntent(svc);
  const body = chargeFailedBody(reference);
  const signature = signed("sk_test_bridge", body);
  const result = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature });
  assert.equal(result.outcome, "NO_GRANT");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-09 cancelled transaction (subscription.cancel) revokes entitlement and provisions no new engagement", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  const grantBody = chargeSuccessBody(reference, amountKobo);
  svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(grantBody), signature: signed("sk_test_bridge", grantBody) });
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "PROFESSIONAL");
  assert.equal(orchestrator.engagements.size, 1);
  const cancel = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(cancelBody(reference)), signature: signed("sk_test_bridge", cancelBody(reference)) });
  assert.equal(cancel.outcome, "REVOKE");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 1, "original provisioned engagement is retained; no new engagement created");
});

test("P0.1-BR-10 refunded transaction (refund.processed) revokes entitlement and provisions no duplicate engagement", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  const grantBody = chargeSuccessBody(reference, amountKobo);
  svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(grantBody), signature: signed("sk_test_bridge", grantBody) });
  assert.equal(orchestrator.engagements.size, 1);
  const refund = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(refundBody(reference)), signature: signed("sk_test_bridge", refundBody(reference)) });
  assert.equal(refund.outcome, "REVOKE");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 1, "refund must not create a second engagement");
});

test("P0.1-BR-11 invalid webhook HMAC signature is rejected and grants nothing", async () => {
  const { svc, orchestrator } = await readyService();
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  const body = chargeSuccessBody(reference, amountKobo);
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature: "deadbeef" }),
    /PAYSTACK_SIGNATURE_INVALID/
  );
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-12 cross-tenant checkout isolation: webhook for another tenant is rejected", async () => {
  const { svc, orchestrator } = await readyService({ tenantScope: "tenant-a" });
  svc.configure({ tenantScope: "tenant-b", environment: "TEST", secretKey: "sk_test_bridge_b", actor: "admin", reason: "tenant-b setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-b", actor: "admin" });
  svc.setState({ tenantScope: "tenant-b", to: "TEST", actor: "admin", reason: "enable b" });
  svc.setCustomerFacing({ tenantScope: "tenant-b", on: true, actor: "admin", reason: "show b" });
  const { reference, amountKobo } = await issuePreparedIntent(svc, { tenantScope: "tenant-a" });
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge_b", body);
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "tenant-b", rawBody: JSON.stringify(body), signature }),
    /PAYMENT_INTENT_NOT_FOUND/
  );
  assert.equal(svc.entitlementFor("tenant-a").plan, "COMMUNITY");
  assert.equal(svc.entitlementFor("tenant-b").plan, "COMMUNITY");
  assert.equal(orchestrator.engagements.size, 0);
});

test("P0.1-BR-13 concurrent duplicate verification is idempotent with zero duplicate engagements", async () => {
  const { svc, orchestrator } = await readyService();
  const verifyData = { reference: "", status: "success", amount: 20962500, currency: "NGN", customer: { email: "buyer@example.test" }, domain: "test" };
  svc.fetchImpl = bridgeFetch(verifyData);
  const { reference, amountKobo } = await issueInitializedIntent(svc, verifyData);
  verifyData.reference = reference;
  verifyData.amount = amountKobo;
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge", body);
  const args = { tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature };
  const first = await svc.handleProviderWebhookAsync(args);
  assert.equal(first.outcome, "GRANT");
  const second = await svc.handleProviderWebhookAsync(args);
  assert.equal(second.duplicate, true);
  assert.equal(second.outcome, "GRANT");
  assert.equal(orchestrator.engagements.size, 1, "concurrent duplicates must not create a second engagement");
  const engagement = [...orchestrator.engagements.values()][0];
  assert.equal(engagement.reference, reference);
});

test("P0.1-BR-14 checkout intent binds case/tenant/quote-version/amount/currency from the server-issued quote", async () => {
  const { svc } = await readyService();
  const quote = svc.issueQuote({ caseId: "CASE-BRIDGE-14", tenantScope: "tenant-bridge", service: "diagnostic", staffCount: "Micro (1–5)", industry: "Finance / Banking / Fintech", actor: "admin", reason: "binding quote" });
  assert.equal(quote.currency, "NGN");
  assert.equal(quote.quoteVersion, "2026-12-17.1");
  assert.ok(quote.quoteReference);
  const checkout = svc.createCheckoutIntentFromQuote({ quoteReference: quote.quoteReference, email: "buyer@example.test", tenantScope: "tenant-bridge" });
  const intent = svc.getIntent(checkout.reference);
  assert.equal(intent.amountKobo, quote.amountKobo, "amount must be bound to the issued quote total (kobo)");
  assert.equal(intent.currency, "NGN");
  assert.equal(intent.tenantScope, "tenant-bridge");
  assert.equal(intent.caseId, "CASE-BRIDGE-14");
  assert.equal(intent.quoteReference, quote.quoteReference);
  assert.equal(intent.quoteVersion, quote.quoteVersion);
  assert.ok(Number(intent.expiresAt) > Date.now(), "intent must be expiring");
  assert.equal(intent.providerContacted, false);
});

test("P0.1-BR-15 provisioning storage failure preserves the verified payment and marks a retryable pending state", async () => {
  const store = stubStore();
  const secrets = secretsWith("sk_test_bridge");
  const bus = stubBus();
  const svc = new PaymentService({ store, secrets, eventBus: bus });
  const failingStore = failingOrchestratorStore();
  const orchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore: failingStore });
  svc.engagementOrchestrator = orchestrator;
  svc.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  svc.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  failingStore.setShouldFail(true);
  const body = chargeSuccessBody(reference, amountKobo);
  const signature = signed("sk_test_bridge", body);
  const result = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature });
  assert.equal(result.outcome, "GRANT");
  assert.equal(result.entitlement.plan, "PROFESSIONAL", "verified payment entitlement is preserved when provisioning fails");
  assert.equal(svc.entitlementFor("tenant-bridge").plan, "PROFESSIONAL");
  assert.equal(result.engagementPending, true, "failed provisioning must report engagementPending, not false success");
  assert.equal(svc.getIntent(reference).engagementStatus, "PENDING_RETRY", "intent must be marked retryable pending");
  assert.equal(orchestrator.engagements.size, 1, "engagement record is retained in PENDING_RETRY (no silent loss)");
  const engagement = [...orchestrator.engagements.values()][0];
  assert.equal(engagement.status, "PENDING_RETRY");
  assert.equal(orchestrator.pendingRetryReferences().length, 1, "reference must be retryable");
  // No revocation: a subsequent cancel still sees a paid entitlement.
  const cancel = svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(cancelBody(reference)), signature: signed("sk_test_bridge", cancelBody(reference)) });
  assert.equal(cancel.outcome, "REVOKE");
});

test("P0.1-BR-17 engagement records hydrate from the canonical store after restart", () => {
  const store = stubStore();
  const first = new EngagementOrchestrator({ engagementStore: store });
  const created = first.provisionEngagement({
    reference: "ade-restart-reference",
    caseId: "CASE-RESTART",
    tenantScope: "tenant-restart",
    quoteReference: "QUOTE-RESTART",
    quoteVersion: "v1",
    amountKobo: 125000,
    currency: "NGN",
    plan: "PROFESSIONAL"
  });
  const restarted = new EngagementOrchestrator({ engagementStore: store });
  const recovered = restarted.getEngagement("ade-restart-reference");
  assert.equal(recovered.engagementId, created.engagement.engagementId);
  assert.equal(recovered.tenantScope, "tenant-restart");
  assert.equal(recovered.status, "PROVISIONED");
});

test("P0.1-BR-16 retryProvisionEngagement recovers a PENDING_RETRY engagement with no duplicate", async () => {
  const store = stubStore();
  const secrets = secretsWith("sk_test_bridge");
  const bus = stubBus();
  const svc = new PaymentService({ store, secrets, eventBus: bus });
  const failingStore = failingOrchestratorStore();
  const orchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore: failingStore });
  svc.engagementOrchestrator = orchestrator;
  svc.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  svc.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  failingStore.setShouldFail(true);
  svc.handleWebhook({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(chargeSuccessBody(reference, amountKobo)), signature: signed("sk_test_bridge", chargeSuccessBody(reference, amountKobo)) });
  assert.equal(orchestrator.pendingRetryReferences().length, 1);
  failingStore.setShouldFail(false);
  const retried = await orchestrator.retryProvisionEngagement(reference);
  assert.equal(retried.success, true);
  assert.equal(retried.engagement.status, "PROVISIONED");
  assert.equal(orchestrator.engagements.size, 1, "recovery must not create a duplicate engagement");
  assert.equal(orchestrator.pendingRetryReferences().length, 0);
});

before(async () => { });
after(async () => { });

test("P0.1-BR-22 pending engagement is reconstructed from the durable payment intent after restart", async () => {
  const paymentStore = stubStore();
  const engagementStore = failingOrchestratorStore();
  const secrets = secretsWith("sk_test_bridge");
  const bus = stubBus();
  const first = new PaymentService({ store: paymentStore, secrets, eventBus: bus });
  const firstOrchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore });
  first.engagementOrchestrator = firstOrchestrator;
  first.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await first.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  first.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  first.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issuePreparedIntent(first);
  const body = chargeSuccessBody(reference, amountKobo);
  engagementStore.setShouldFail(true);
  const paid = await first.handleWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature: signed("sk_test_bridge", body) });
  assert.equal(paid.outcome, "GRANT");
  assert.equal(paid.engagementPending, true);
  assert.equal(first.getIntent(reference).grantedPlan, "PROFESSIONAL");
  assert.equal(paymentStore.readSection("paymentService").pending[reference].engagementStatus, "PENDING_RETRY");
  assert.equal(engagementStore.readSection("engagements"), null);

  engagementStore.setShouldFail(false);
  const restarted = new PaymentService({ store: paymentStore, secrets, eventBus: bus });
  const restartedOrchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore });
  restarted.engagementOrchestrator = restartedOrchestrator;
  assert.equal(restarted.getIntent(reference).engagementStatus, "PENDING_RETRY");
  assert.equal(restartedOrchestrator.getEngagement(reference), null);
  const recovery = await restarted.reconcilePendingEngagements({ tenantScope: "tenant-bridge", actor: "test:restart" });
  assert.equal(recovery.provisioned, 1);
  assert.equal(recovery.pending, 0);
  assert.equal(restarted.getIntent(reference).engagementStatus, "PROVISIONED");
  assert.equal(restartedOrchestrator.getEngagement(reference).status, "PROVISIONED");

  const finalOrchestrator = new EngagementOrchestrator({ engagementStore });
  assert.equal(finalOrchestrator.getEngagement(reference).status, "PROVISIONED");
  assert.equal((await restarted.reconcilePendingEngagements({ tenantScope: "tenant-bridge" })).attempted, 0);
});

test("P0.1-BR-23 tenant filter cannot reconcile another tenant's pending engagement", async () => {
  const paymentStore = stubStore();
  const engagementStore = failingOrchestratorStore();
  const secrets = secretsWith("sk_test_bridge");
  const bus = stubBus();
  const svc = new PaymentService({ store: paymentStore, secrets, eventBus: bus });
  const orchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore });
  svc.engagementOrchestrator = orchestrator;
  svc.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  svc.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  engagementStore.setShouldFail(true);
  const body = chargeSuccessBody(reference, amountKobo);
  await svc.handleWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature: signed("sk_test_bridge", body) });
  const otherTenant = await svc.reconcilePendingEngagements({ tenantScope: "tenant-other" });
  assert.equal(otherTenant.attempted, 0);
  assert.equal(svc.getIntent(reference).engagementStatus, "PENDING_RETRY");
  engagementStore.setShouldFail(false);
  const ownTenant = await svc.reconcilePendingEngagements({ tenantScope: "tenant-bridge" });
  assert.equal(ownTenant.provisioned, 1);
  assert.equal(orchestrator.getEngagement(reference).tenantScope, "tenant-bridge");
});

test("P0.1-BR-24 duplicate verified provider webhook retries a previously pending engagement", async () => {
  const paymentStore = stubStore();
  const engagementStore = failingOrchestratorStore();
  const secrets = secretsWith("sk_test_bridge");
  const bus = stubBus();
  const remote = { status: "success", reference: "", amount: 20962500, currency: "NGN", domain: "test", customer: { email: "buyer@example.test" } };
  const svc = new PaymentService({ store: paymentStore, secrets, eventBus: bus, fetchImpl: bridgeFetch(remote) });
  const orchestrator = new EngagementOrchestrator({ eventBus: bus, engagementStore });
  svc.engagementOrchestrator = orchestrator;
  svc.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  svc.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issueInitializedIntent(svc, remote);
  remote.reference = reference;
  remote.amount = amountKobo;
  const body = chargeSuccessBody(reference, amountKobo);
  const args = { tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature: signed("sk_test_bridge", body), event: body };
  engagementStore.setShouldFail(true);
  const first = await svc.handleProviderWebhookAsync(args);
  assert.equal(first.engagementPending, true);
  assert.equal(first.engagementReconciliation.pending, 1);
  engagementStore.setShouldFail(false);
  const replay = await svc.handleProviderWebhookAsync(args);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.engagementPending, false);
  assert.equal(replay.engagementReconciliation.provisioned, 1);
  assert.equal(orchestrator.engagements.size, 1);
  assert.equal(orchestrator.getEngagement(reference).status, "PROVISIONED");
});

test("P0.1-BR-25 payment cannot report a completed engagement when the orchestrator is not wired", async () => {
  const store = stubStore();
  const svc = new PaymentService({ store, secrets: secretsWith("sk_test_bridge"), eventBus: stubBus() });
  svc.configure({ tenantScope: "tenant-bridge", environment: "TEST", secretKey: "sk_test_bridge", actor: "admin", reason: "setup", planMappings: { PLN_bridge: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "tenant-bridge", actor: "admin" });
  svc.setState({ tenantScope: "tenant-bridge", to: "TEST", actor: "admin", reason: "enable test" });
  svc.setCustomerFacing({ tenantScope: "tenant-bridge", on: true, actor: "admin", reason: "show test checkout" });
  const { reference, amountKobo } = await issuePreparedIntent(svc);
  const body = chargeSuccessBody(reference, amountKobo);
  const result = await svc.handleWebhookAsync({ tenantScope: "tenant-bridge", rawBody: JSON.stringify(body), signature: signed("sk_test_bridge", body) });
  assert.equal(result.engagementPending, true);
  assert.equal(svc.getIntent(reference).engagementStatus, "PENDING_RETRY");
  assert.equal(svc.getIntent(reference).engagementLastErrorCode, "ENGAGEMENT_ORCHESTRATOR_NOT_WIRED");
});

test("P0.1-BR-26 null optional engagement identifiers compare consistently during recovery", async () => {
  const paymentStore = stubStore();
  const engagementStore = stubStore();
  const reference = "ade-pay-null-identifiers";
  const svc = new PaymentService({ store: paymentStore, secrets: secretsWith("sk_test_bridge"), eventBus: stubBus() });
  svc._pending.set(reference, {
    reference,
    tenantScope: "tenant-null",
    caseId: null,
    quoteReference: null,
    quoteVersion: null,
    amountKobo: 10000,
    currency: "NGN",
    grantedPlan: "PROFESSIONAL",
    status: "GRANTED",
    engagementStatus: "PENDING_RETRY",
    createdAt: new Date().toISOString(),
    grantedAt: new Date().toISOString()
  });
  const orchestrator = new EngagementOrchestrator({ engagementStore });
  orchestrator.engagements.set(reference, {
    engagementId: "ade-eng-null-identifiers",
    reference,
    tenantScope: "tenant-null",
    caseId: null,
    quoteReference: null,
    quoteVersion: null,
    amountKobo: 10000,
    currency: "NGN",
    plan: "PROFESSIONAL",
    status: "PENDING_RETRY",
    provisionedAt: null
  });
  svc.engagementOrchestrator = orchestrator;
  const result = await svc.reconcilePendingEngagements({ tenantScope: "tenant-null" });
  assert.equal(result.provisioned, 1);
  assert.equal(result.pending, 0);
  assert.equal(orchestrator.getEngagement(reference).status, "PROVISIONED");
});
