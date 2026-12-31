/**
 * ADE PAYSTACK PROVIDER (NEXT enablement — additive).
 *
 * One PaymentProvider implementation. TEST and LIVE are explicitly separate
 * states; test credentials are never promoted silently. This module performs
 * no network I/O itself: `initializePayment` builds the server-side checkout
 * descriptor, `verifyTransaction` describes the server-side verification step
 * (https://api.paystack.co) for the transport layer, and `verifyWebhook`
 * authenticates inbound provider events with timing-safe HMAC-SHA512 over
 * the RAW request body using the server-side secret. Secrets are never
 * accepted from, or returned to, browser code.
 *
 * Paystack subscription lifecycle events reconciled (per provider docs):
 * subscription.create, charge.success, invoice.payment_failed,
 * subscription.disable / subscription.not_renew.
 */

import crypto from "node:crypto";
import PaymentProvider, { maskSecretPresence } from "./PaymentProviderContract.js";

function fail(code, detail) {
  const e = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  e.code = code;
  return e;
}

function timingSafeEqualStr(a, b) {
  try {
    const ba = Buffer.from(String(a || ""), "hex");
    const bb = Buffer.from(String(b || ""), "hex");
    if (ba.length !== bb.length || ba.length === 0) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch { return false; }
}

export function verifyPaystackSignature(rawBody, signatureHeader, secretKey) {
  if (!secretKey || !signatureHeader) return false;
  try {
    const digest = crypto.createHmac("sha512", String(secretKey)).update(String(rawBody ?? "")).digest("hex");
    return timingSafeEqualStr(digest, String(signatureHeader).replace(/^sha512=/i, "").trim());
  } catch { return false; }
}

/** Separate Paystack webhook-signing secret: HMAC-SHA512 over the raw body. */
export function verifyPaystackWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  if (!webhookSecret || !signatureHeader) return false;
  try {
    const digest = crypto.createHmac("sha512", String(webhookSecret)).update(String(rawBody ?? "")).digest("hex");
    return timingSafeEqualStr(digest, String(signatureHeader).replace(/^sha512=/i, "").trim());
  } catch { return false; }
}

/**
 * Bounded timestamp replay check for Paystack webhooks.
 * `timestamp` may be unix seconds or milliseconds. Returns validation evidence
 * or throws PAYSTACK_TIMESTAMP_MISSING / INVALID / STALE / FUTURE.
 */
export function validatePaystackTimestamp(timestamp, toleranceMs = 300000) {
  const nowMs = Date.now();
  const t = Number(timestamp);
  if (!Number.isFinite(t)) throw fail("PAYSTACK_TIMESTAMP_INVALID", "webhook timestamp is not a finite number.");
  let tsMs = t < 1e12 ? t * 1000 : t;
  if (!Number.isFinite(tsMs) || tsMs <= 0) throw fail("PAYSTACK_TIMESTAMP_INVALID", "webhook timestamp is out of range.");
  const ageMs = nowMs - tsMs;
  const tol = Number.isFinite(Number(toleranceMs)) ? Number(toleranceMs) : 300000;
  if (ageMs > tol) throw fail("PAYSTACK_TIMESTAMP_STALE", `webhook event timestamp is ${Math.round(ageMs / 1000)}s old, exceeding ${Math.round(tol / 1000)}s replay tolerance.`);
  if (ageMs < -tol) throw fail("PAYSTACK_TIMESTAMP_INVALID", "webhook event timestamp is in the future beyond tolerance.");
  return { ok: true, nowMs, eventMs: tsMs, ageMs, toleranceMs: tol };
}

const GRANTING_EVENTS = Object.freeze(["charge.success", "subscription.create", "invoice.success"]);
const FAILING_EVENTS = Object.freeze(["charge.failed", "invoice.payment_failed", "payment.failed"]);
const REVOKING_EVENTS = Object.freeze(["subscription.disable", "subscription.not_renew", "subscription.cancel", "refund.processed", "chargeback", "transfer.reversed"]);

export class PaystackProvider extends PaymentProvider {
  constructor({ environment = "TEST", secretKey = null, publicKey = null, planMappings = {}, fetchImpl = globalThis.fetch } = {}) {
    super({ providerId: "PAYSTACK", environment });
    this._secretKey = secretKey ? String(secretKey) : null;
    this._publicKey = publicKey ? String(publicKey) : null;
    this.planMappings = { ...(planMappings || {}) };
    this.fetch = fetchImpl;
  }

  static keyMatchesEnvironment(secretKey, environment) {
    const k = String(secretKey || "");
    if (String(environment).toUpperCase() === "LIVE") return k.startsWith("sk_live_");
    return k.startsWith("sk_test_");
  }

  isConfigured() {
    return Boolean(this._secretKey);
  }

  maskedConfig() {
    return {
      provider: "PAYSTACK",
      environment: this.environment,
      secret: maskSecretPresence(this._secretKey),
      publicKey: maskSecretPresence(this._publicKey),
      planMappings: { ...this.planMappings },
      keyMatchesEnvironment: this._secretKey ? PaystackProvider.keyMatchesEnvironment(this._secretKey, this.environment) : null
    };
  }

  /** Server-side checkout descriptor. Never includes the secret. */
  initializePayment({ amountKobo = 0, email = "", reference = null, planCode = null, callbackUrl = null, metadata = {} } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED", "secret key is absent; payment cannot start.");
    const amount = Number(amountKobo);
    if (!Number.isInteger(amount) || amount <= 0) throw fail("PAYMENT_AMOUNT_INVALID");
    if (!email || !String(email).includes("@")) throw fail("PAYMENT_EMAIL_REQUIRED");
    const ref = reference || `ade-${this.environment.toLowerCase()}-${crypto.randomBytes(8).toString("hex")}`;
    return {
      provider: "PAYSTACK",
      environment: this.environment,
      live: this.environment === "LIVE",
      reference: String(ref).slice(0, 120),
      amountKobo: amount,
      email: String(email).slice(0, 200),
      planCode: planCode ? String(planCode).slice(0, 120) : null,
      callbackUrl: callbackUrl ? String(callbackUrl).slice(0, 500) : null,
      metadata: metadata && typeof metadata === "object" ? metadata : {},
      verificationRequired: true,
      providerContacted: false,
      checkoutUrl: null,
      accessCode: null,
      status: "PAYMENT_REQUEST_PREPARED",
      note: "Checkout request prepared locally; no provider network call has been made and no charge exists yet."
    };
  }

  async initializePaymentRemote({ amountKobo, email, reference, planCode = null, callbackUrl = null, metadata = {}, currency = "NGN", channels = null } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    const amount = Number(amountKobo);
    if (!Number.isInteger(amount) || amount <= 0) throw fail("PAYMENT_AMOUNT_INVALID");
    if (!email || !String(email).includes("@")) throw fail("PAYMENT_EMAIL_REQUIRED");
    if (!reference) throw fail("PAYMENT_REFERENCE_REQUIRED");
    const payload = { email: String(email).slice(0, 200), amount, currency: String(currency || "NGN").toUpperCase(), reference: String(reference).slice(0, 120), ...(callbackUrl ? { callback_url: String(callbackUrl).slice(0, 500) } : {}), ...(planCode ? { plan: String(planCode).slice(0, 120) } : {}), ...(Array.isArray(channels) && channels.length ? { channels: channels.map((x) => String(x).slice(0, 40)).slice(0, 12) } : {}), metadata: JSON.stringify(metadata && typeof metadata === "object" ? metadata : {}) };
    const response = await this.fetch("https://api.paystack.co/transaction/initialize", { method: "POST", headers: { Authorization: "Bearer " + this._secretKey, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status !== true || !result?.data?.authorization_url || !result?.data?.reference) throw fail("PAYSTACK_INITIALIZATION_FAILED", String(result?.message || ("HTTP " + response.status)).slice(0, 180));
    if (String(result.data.reference) !== String(reference)) throw fail("PAYSTACK_REFERENCE_MISMATCH");
    return { provider: "PAYSTACK", environment: this.environment, live: this.environment === "LIVE", reference: String(result.data.reference), checkoutUrl: String(result.data.authorization_url), accessCode: result.data.access_code ? String(result.data.access_code) : null, providerContacted: true, status: "INITIALIZED" };
  }

  /** Authenticated credential check; does not require a customer transaction. */
  async verifyCredentialsRemote() {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    if (!PaystackProvider.keyMatchesEnvironment(this._secretKey, this.environment)) throw fail("PAYSTACK_KEY_ENVIRONMENT_MISMATCH");
    const response = await this.fetch("https://api.paystack.co/bank?country=nigeria&perPage=1", {
      method: "GET",
      headers: { Authorization: "Bearer " + this._secretKey, Accept: "application/json" }
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status !== true || !Array.isArray(result?.data)) {
      throw fail("PAYSTACK_CREDENTIAL_VERIFICATION_FAILED", String(result?.message || ("HTTP " + response.status)).slice(0,180));
    }
    return { verified: true, provider: "PAYSTACK", environment: this.environment, checkedAt: new Date().toISOString() };
  }

  async verifyTransactionRemote({ reference = "" } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    if (!reference) throw fail("PAYSTACK_REFERENCE_REQUIRED");
    const response = await this.fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(String(reference)), { method: "GET", headers: { Authorization: "Bearer " + this._secretKey, Accept: "application/json" } });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status !== true || !result?.data) throw fail("PAYSTACK_TRANSACTION_VERIFICATION_FAILED", String(result?.message || ("HTTP " + response.status)).slice(0, 180));
    if (String(result.data.reference || "") !== String(reference)) throw fail("PAYSTACK_REFERENCE_MISMATCH");
    return { provider: "PAYSTACK", environment: this.environment, verified: true, transaction: result.data };
  }

  /** Initiate a refund directly with Paystack (POST /refund). */
  async initiateRefundRemote({ transaction = "", reference = "", amountKobo = null, currency = "NGN", customerNote = "", merchantNote = "" } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    if (!transaction) throw fail("PAYMENT_REFUND_REFERENCE_REQUIRED", "a transaction reference is required to initiate a provider refund.");
    const payload = { transaction: String(transaction).trim() };
    if (reference) payload.reference = String(reference).trim();
    if (Number.isInteger(Number(amountKobo)) && Number(amountKobo) > 0) payload.amount = Number(amountKobo);
    if (currency) payload.currency = String(currency).toUpperCase();
    if (customerNote) payload.customer_note = String(customerNote).slice(0, 250);
    if (merchantNote) payload.merchant_note = String(merchantNote).slice(0, 250);
    const response = await this.fetch("https://api.paystack.co/refund", {
      method: "POST",
      headers: { Authorization: "Bearer " + this._secretKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status !== true || !result?.data) {
      throw fail("PAYSTACK_REFUND_INITIATION_FAILED", String(result?.message || ("HTTP " + response.status)).slice(0, 180));
    }
    const refundId = result.data.id ?? result.data.refund?.id ?? null;
    return { provider: "PAYSTACK", environment: this.environment, refundId, refund: result.data };
  }

  /** Verify a refund by provider ID, custom reference, or a tightly matched legacy transaction listing. */
  async verifyRefundRemote({ refundReference = "", reference = "", amountKobo = null, currency = "NGN", merchantNote = "" } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    if (!refundReference) throw fail("PAYMENT_REFUND_REFERENCE_REQUIRED", "a provider refund reference is required to verify a refund.");
    const lookup = String(refundReference).trim();
    const byId = /^\d+$/.test(lookup);
    const headers = { Authorization: "Bearer " + this._secretKey, Accept: "application/json" };
    const url = byId
      ? "https://api.paystack.co/refund/" + encodeURIComponent(lookup)
      : "https://api.paystack.co/refund?reference=" + encodeURIComponent(lookup);
    const response = await this.fetch(url, { method: "GET", headers });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status !== true || result?.data == null) {
      throw fail("PAYSTACK_REFUND_VERIFICATION_FAILED", String(result?.message || ("HTTP " + response.status)).slice(0, 180));
    }
    let refund = result.data;
    if (Array.isArray(refund)) {
      refund = refund.find((item) => String(item?.reference || "") === lookup) || null;
    }
    // Older ADE refunds were initiated without a caller-supplied Paystack
    // refund reference. Recover only through the verified transaction ID and
    // an exact amount/currency/merchant-note match; never guess among results.
    if (!refund && !byId && reference) {
      const transactionResult = await this.verifyTransactionRemote({ reference });
      const transactionId = transactionResult.transaction?.id;
      if (transactionId == null) {
        throw fail("PAYSTACK_REFUND_NOT_FOUND", "the verified transaction did not include an ID for legacy refund lookup.");
      }
      const listUrl = "https://api.paystack.co/refund?transaction=" + encodeURIComponent(String(transactionId));
      const listResponse = await this.fetch(listUrl, { method: "GET", headers });
      const listResult = await listResponse.json().catch(() => null);
      if (!listResponse.ok || listResult?.status !== true || !Array.isArray(listResult?.data)) {
        throw fail("PAYSTACK_REFUND_VERIFICATION_FAILED", String(listResult?.message || ("HTTP " + listResponse.status)).slice(0, 180));
      }
      const candidates = listResult.data.filter((item) =>
        String(item?.transaction ?? "") === String(transactionId) &&
        Number(item?.amount) === Number(amountKobo) &&
        String(item?.currency || "").toUpperCase() === String(currency || "").toUpperCase() &&
        String(item?.merchant_note || "") === String(merchantNote || "")
      );
      if (candidates.length > 1) {
        throw fail("PAYSTACK_REFUND_AMBIGUOUS", "multiple provider refunds match the legacy refund evidence.");
      }
      refund = candidates[0] || null;
    }
    if (!refund) throw fail("PAYSTACK_REFUND_NOT_FOUND", "Paystack has not returned a refund matching the supplied evidence yet.");
    if (typeof refund !== "object") {
      throw fail("PAYSTACK_REFUND_VERIFICATION_FAILED", "Paystack returned an invalid refund response.");
    }
    if (!byId && refund.reference && String(refund.reference) !== lookup && String(refund.merchant_note || "") !== String(merchantNote || "")) {
      throw fail("PAYSTACK_REFUND_REFERENCE_MISMATCH", "the provider refund reference did not match.");
    }
    return { provider: "PAYSTACK", environment: this.environment, verified: true, refund };
  }
  /** Authenticate + classify an inbound webhook. Raw body required.
   * Supports the legacy x-paystack-signature (server secret) and a separate
   * webhook-signing secret (x-paystack-webhook-signature). Bounded timestamp
   * replay checks are applied when a timestamp is supplied. */
  verifyWebhook({ rawBody = "", signature = "", webhookSignature = "", webhookSecret = null, event = null, timestamp = null, timestampToleranceMs = 300000, eventId = null, strictTimestampBinding = false } = {}) {
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    let timestampEvidence = null;
    if (strictTimestampBinding || (timestamp != null && String(timestamp).trim() !== "")) {
      if (timestamp == null || String(timestamp).trim() === "") {
        throw fail("PAYSTACK_TIMESTAMP_MISSING", "webhook timestamp is required in strict mode.");
      }
      timestampEvidence = validatePaystackTimestamp(timestamp, timestampToleranceMs);
    }
    const payloadToSign = strictTimestampBinding ? `${String(timestamp).trim()}.${String(rawBody ?? "")}` : rawBody;
    let ok = false;
    let signatureScheme = strictTimestampBinding ? "strict-bound" : "legacy";
    const webhookSig = String(webhookSignature || "").trim();
    if (webhookSig) {
      if (!webhookSecret) throw fail("PAYSTACK_WEBHOOK_SECRET_REQUIRED", "a webhook-signing secret is required to verify x-paystack-webhook-signature.");
      ok = verifyPaystackWebhookSignature(payloadToSign, webhookSig, webhookSecret);
      signatureScheme = strictTimestampBinding ? "webhook-secret-bound" : "webhook-secret";
    } else {
      ok = verifyPaystackSignature(payloadToSign, signature, this._secretKey);
    }
    if (!ok) throw fail("PAYSTACK_SIGNATURE_INVALID", "webhook signature did not verify.");
    let evt = event;
    if (!evt) {
      try { evt = JSON.parse(String(rawBody || "{}")); }
      catch { throw fail("PAYSTACK_EVENT_MALFORMED", "body is not valid JSON."); }
    }
    const type = String(evt?.event || evt?.type || "unknown");
    return { verified: true, event: type, data: evt?.data || {}, raw: evt, signatureScheme, timestamp: timestampEvidence, eventId: String(eventId || "").trim() || null };
  }

  /** Descriptor for the server-side transaction verification call. */
  verifyTransaction({ reference = "" } = {}) {
    if (!reference) throw fail("PAYSTACK_REFERENCE_REQUIRED");
    if (!this.isConfigured()) throw fail("PAYSTACK_NOT_CONFIGURED");
    return {
      provider: "PAYSTACK",
      environment: this.environment,
      method: "GET",
      url: `https://api.paystack.co/transaction/verify/${encodeURIComponent(String(reference))}`,
      authenticated: true,
      note: "Execute server-side only with the secret key; never from browser code."
    };
  }

  /** Map a verified provider event to an entitlement outcome. */
  mapEventToEntitlement(verifiedEvent) {
    const type = String(verifiedEvent?.event || "unknown");
    const data = verifiedEvent?.data || {};
    const reference = type.startsWith("refund.")
      ? data.transaction?.reference || data.transaction_reference || data.reference || null
      : data.reference || data.transaction_reference || null;
    if (GRANTING_EVENTS.includes(type)) {
      return { outcome: "GRANT", planCode: data.plan?.plan_code || data.plan_code || null, reference, event: type };
    }
    if (REVOKING_EVENTS.includes(type)) {
      return { outcome: "REVOKE", planCode: data.plan?.plan_code || null, reference, event: type };
    }
    if (FAILING_EVENTS.includes(type)) {
      return { outcome: "NO_GRANT", planCode: null, reference, event: type };
    }
    return { outcome: "NOOP", planCode: null, reference, event: type };
  }
}

export default PaystackProvider;
