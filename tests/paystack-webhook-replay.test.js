import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import PaystackProvider, { verifyPaystackSignature, verifyPaystackWebhookSignature, validatePaystackTimestamp } from "../src/payments/PaystackProvider.js";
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

const body = JSON.stringify({ event: "charge.success", data: { reference: "ref-1", amount: 250000 } });

test("webhook: separate signing secret verifies alongside legacy signature", () => {
  const legacySig = crypto.createHmac("sha512", "sk_test_main").update(body).digest("hex");
  assert.equal(verifyPaystackSignature(body, legacySig, "sk_test_main"), true);
  assert.equal(verifyPaystackSignature(body, legacySig, "wrong"), false);

  const webhookSig = crypto.createHmac("sha512", "wh_sec_123").update(body).digest("hex");
  assert.equal(verifyPaystackWebhookSignature(body, webhookSig, "wh_sec_123"), true);
  assert.equal(verifyPaystackWebhookSignature(body, webhookSig, "wrong"), false);
  assert.equal(verifyPaystackWebhookSignature(body, webhookSig, ""), false);
});

test("webhook: verifyWebhook accepts legacy x-paystack-signature", () => {
  const provider = new PaystackProvider({ environment: "TEST", secretKey: "sk_test_main" });
  const sig = crypto.createHmac("sha512", "sk_test_main").update(body).digest("hex");
  const v = provider.verifyWebhook({ rawBody: body, signature: sig });
  assert.equal(v.verified, true);
  assert.equal(v.signatureScheme, "legacy");
  assert.equal(v.event, "charge.success");
});

test("webhook: verifyWebhook accepts a separate webhook-signing secret", () => {
  const provider = new PaystackProvider({ environment: "TEST", secretKey: "sk_test_main" });
  const sig = crypto.createHmac("sha512", "wh_sec_123").update(body).digest("hex");
  const v = provider.verifyWebhook({ rawBody: body, webhookSignature: sig, webhookSecret: "wh_sec_123" });
  assert.equal(v.verified, true);
  assert.equal(v.signatureScheme, "webhook-secret");
  assert.equal(v.event, "charge.success");
});

test("webhook: verifyWebhook rejects invalid signatures and missing webhook secret", () => {
  const provider = new PaystackProvider({ environment: "TEST", secretKey: "sk_test_main" });
  assert.throws(() => provider.verifyWebhook({ rawBody: body, signature: "deadbeef" }), /PAYSTACK_SIGNATURE_INVALID/);
  assert.throws(() => provider.verifyWebhook({ rawBody: body, webhookSignature: "deadbeef", webhookSecret: "wh_sec_123" }), /PAYSTACK_SIGNATURE_INVALID/);
  const webhookSig = crypto.createHmac("sha512", "wh_sec_123").update(body).digest("hex");
  assert.throws(() => provider.verifyWebhook({ rawBody: body, webhookSignature: webhookSig }), /PAYSTACK_WEBHOOK_SECRET_REQUIRED/);
});

test("webhook: bounded timestamp replay accepts recent and rejects stale/future/invalid", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const recent = validatePaystackTimestamp(nowSec);
  assert.equal(recent.ok, true);
  assert.ok(recent.ageMs >= 0 && recent.ageMs < 10000);
  const recentMs = validatePaystackTimestamp(Date.now());
  assert.equal(recentMs.ok, true);
  // stale beyond default 5-minute tolerance
  assert.throws(() => validatePaystackTimestamp(nowSec - 400), /PAYSTACK_TIMESTAMP_STALE/);
  // future beyond tolerance
  assert.throws(() => validatePaystackTimestamp(nowSec + 400), /PAYSTACK_TIMESTAMP_INVALID/);
  // non-finite / out of range
  assert.throws(() => validatePaystackTimestamp("not-a-number"), /PAYSTACK_TIMESTAMP_INVALID/);
  assert.throws(() => validatePaystackTimestamp(-1), /PAYSTACK_TIMESTAMP_INVALID/);
});

test("webhook: handleWebhook enforces timestamp replay when a timestamp is supplied", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_ts" };
  const svc = new PaymentService({ store, secrets });
  svc.configure({ tenantScope: "org-a", environment: "TEST", actor: "admin", reason: "setup" });
  const sig = crypto.createHmac("sha512", "sk_test_ts").update(body).digest("hex");
  const stale = Math.floor(Date.now() / 1000) - 400;
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "org-a", rawBody: body, signature: sig, timestamp: stale }),
    /PAYSTACK_TIMESTAMP_STALE/
  );
  const recent = Math.floor(Date.now() / 1000);
  // signature + timestamp pass; then intent check applies
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "org-a", rawBody: body, signature: sig, timestamp: recent }),
    /PAYMENT_INTENT_NOT_FOUND/
  );
});

test("webhook: a handling failure does not mark the event processed, so it can be retried", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_retry" };
  const svc = new PaymentService({ store, secrets });
  svc.configure({ tenantScope: "org-a", environment: "TEST", actor: "admin", reason: "setup", planMappings: { PLN_gold: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "org-a", actor: "admin" });
  svc.setState({ tenantScope: "org-a", to: "TEST", actor: "admin", reason: "enable" });
  svc.setCustomerFacing({ tenantScope: "org-a", on: true, actor: "admin", reason: "show" });
  const intent = svc.startPayment({ tenantScope: "org-a", amountKobo: 250000, email: "a@b.co", planCode: "PLN_gold", metadata: { adminInitiated: true } });
  // valid signature, but amount mismatch: handling fails after verification
  const badBody = JSON.stringify({ event: "charge.success", data: { reference: intent.reference, amount: 999999, plan: { plan_code: "PLN_gold" } } });
  const badSig = crypto.createHmac("sha512", "sk_test_retry").update(badBody).digest("hex");
  assert.throws(
    () => svc.handleWebhook({ tenantScope: "org-a", rawBody: badBody, signature: badSig, eventId: "evt-retry-1" }),
    /PAYMENT_AMOUNT_MISMATCH/
  );
  // the failed event must not be marked processed: it remains retryable
  assert.equal(svc._processedEvents.has("evt-retry-1"), false);
  // retry with the correct amount -> grant
  const goodBody = JSON.stringify({ event: "charge.success", data: { reference: intent.reference, amount: 250000, plan: { plan_code: "PLN_gold" } } });
  const goodSig = crypto.createHmac("sha512", "sk_test_retry").update(goodBody).digest("hex");
  const granted = svc.handleWebhook({ tenantScope: "org-a", rawBody: goodBody, signature: goodSig, eventId: "evt-retry-1" });
  assert.equal(granted.outcome, "GRANT");
  assert.equal(svc.entitlementFor("org-a").plan, "PROFESSIONAL");
  // a true replay of the same event is then idempotent
  const replay = svc.handleWebhook({ tenantScope: "org-a", rawBody: goodBody, signature: goodSig, eventId: "evt-retry-1" });
  assert.equal(replay.duplicate, true);
});

test("webhook: duplicate event id is idempotent (fail-closed replay)", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_idem" };
  const svc = new PaymentService({ store, secrets });
  svc.configure({ tenantScope: "org-a", environment: "TEST", actor: "admin", reason: "setup", planMappings: { PLN_gold: "PROFESSIONAL" } });
  await svc.verifyAsync({ tenantScope: "org-a", actor: "admin" });
  svc.setState({ tenantScope: "org-a", to: "TEST", actor: "admin", reason: "enable" });
  svc.setCustomerFacing({ tenantScope: "org-a", on: true, actor: "admin", reason: "show" });
  const intent = svc.startPayment({ tenantScope: "org-a", amountKobo: 250000, email: "a@b.co", planCode: "PLN_gold", metadata: { adminInitiated: true } });
  const evtBody = JSON.stringify({ event: "charge.success", data: { reference: intent.reference, amount: 250000, plan: { plan_code: "PLN_gold" } } });
  const sig = crypto.createHmac("sha512", "sk_test_idem").update(evtBody).digest("hex");
  const first = svc.handleWebhook({ tenantScope: "org-a", rawBody: evtBody, signature: sig, eventId: "evt-1" });
  assert.equal(first.outcome, "GRANT");
  assert.equal(svc.entitlementFor("org-a").plan, "PROFESSIONAL");
  const second = svc.handleWebhook({ tenantScope: "org-a", rawBody: evtBody, signature: sig, eventId: "evt-1" });
  assert.equal(second.duplicate, true);
  assert.equal(second.outcome, "DUPLICATE_EVENT");
  // a distinct event id for an already-granted reference stays reference-idempotent
  const third = svc.handleWebhook({ tenantScope: "org-a", rawBody: evtBody, signature: sig, eventId: "evt-2" });
  assert.equal(third.duplicate, true);
  assert.equal(third.outcome, "GRANT");
  assert.equal(svc.entitlementFor("org-a").plan, "PROFESSIONAL");
});
