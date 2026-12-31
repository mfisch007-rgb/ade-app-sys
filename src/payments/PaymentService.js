/**
 * ADE PAYMENT SERVICE (NEXT enablement — additive).
 *
 * Optional commercial capability. Community/free + trial operation work
 * without Paystack. Activation requires: configured + verified + enabled +
 * authorized + appropriate to the customer entitlement state.
 *
 * State model per tenant:
 *   payments: DISABLED | TEST | LIVE        (provider state)
 *   customerFacing: OFF | ON                (presentation gate)
 *
 * Safety (server-authoritative):
 * - Secrets server-side only (ConnectionManager secret vault / env).
 * - Entitlement transitions ONLY from verified webhooks (or verified
 *   transaction checks), never from client redirects/flags.
 * - Payment failure never grants access. Disable removes customer UI.
 * - Founder logout never disables payments (state is durable, not session).
 * - Every transition audited, tenant-aware, timestamped, attributed.
 */

import crypto from "node:crypto";
import { nowIso } from "../capabilities/CapabilityRecord.js";
import { calculateProcartaQuote, PROCARTA_PRICING_VERSION } from "../procarta/ProcartaPricing.js";
import PaystackProvider from "./PaystackProvider.js";

function fail(code, detail) {
  const e = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  e.code = code;
  return e;
}

/**
 * Convert an authoritative NGN accounting value to integer provider kobo.
 * Conversion happens exactly once, at the server-side quote boundary.
 * Provider transaction values are kobo; quote display/accounting values remain NGN.
 */
function ngnToKobo(ngn) {
  const value = Number(ngn);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw fail("PROCARTA_AMOUNT_INVALID", "NGN amount must be a finite positive integer.");
  }
  const kobo = value * 100;
  if (!Number.isSafeInteger(kobo) || kobo <= 0 || kobo > Number.MAX_SAFE_INTEGER) {
    throw fail("PROCARTA_AMOUNT_OVERFLOW", "converted kobo amount exceeds safe integer range.");
  }
  return kobo;
}

const SECTION = "paymentService";
const VALID_STATES = Object.freeze(["DISABLED", "TEST", "LIVE"]);
const DELEGATION_SEP = "\u0000";

export class PaymentService {
  constructor({ store = null, secrets = null, eventBus = null, editionPolicy = null, fetchImpl = globalThis.fetch, engagementOrchestrator = null } = {}) {
    this.store = store;
    this.secrets = secrets;
    this.eventBus = eventBus;
    this.editionPolicy = editionPolicy || null;
    this.fetchImpl = fetchImpl;
    this.engagementOrchestrator = engagementOrchestrator || null;
    this.tenants = new Map();
    this.entitlements = new Map(); // tenantScope -> { plan, ... }
    this._pending = new Map(); // reference -> checkout intent
    this._quotes = new Map(); // quoteReference -> server-issued quote (case/tenant/quote-version/amount/currency bound)
    this._delegations = new Map(); // `${scope}${DELEGATION_SEP}${actor}` -> Founder delegation for Admin TEST checkout
    this._refunds = new Map(); // refundReference -> refund record
    this._processedEvents = new Map(); // eventId -> { at } durable webhook idempotency
    this._hydrationError = null;
    this._hydrate();
  }

  reloadFromStore() {
    this.tenants.clear();
    this.entitlements.clear();
    this._pending.clear();
    this._quotes.clear();
    this._hydrationError = null;
    this._hydrate();
    if (this._hydrationError) throw fail("PAYMENT_STATE_UNAVAILABLE", "stored payment state could not be reloaded safely.");
    return { tenants: this.tenants.size, intents: this._pending.size, quotes: this._quotes.size };
  }

  _hydrate() {
    try {
      const saved = this.store?.readSection?.(SECTION);
      const obj = saved && typeof saved === "object" ? saved : {};
      for (const [tenant, cfg] of Object.entries(obj.tenants || {})) this.tenants.set(tenant, cfg);
      for (const [tenant, ent] of Object.entries(obj.entitlements || {})) this.entitlements.set(tenant, ent);
      for (const [reference, intent] of Object.entries(obj.pending || {})) this._pending.set(reference, intent);
      for (const [quoteReference, quote] of Object.entries(obj.quotes || {})) this._quotes.set(quoteReference, quote);
      for (const [key, delegation] of Object.entries(obj.delegations || {})) this._delegations.set(key, delegation);
      for (const [refundReference, refund] of Object.entries(obj.refunds || {})) this._refunds.set(refundReference, refund);
      for (const [eventId, at] of Object.entries(obj.processedEvents || {})) this._processedEvents.set(eventId, { at });
    } catch (error) {
      this._hydrationError = error;
    }
  }

  _assertHydrated() {
    if (this._hydrationError) {
      throw fail("PAYMENT_STATE_UNAVAILABLE", "payment state could not be read; refusing to mutate or overwrite it.");
    }
  }

  // A platform-level legacy key is permitted only for the public/default tenant.
  // Every named organisation must use its own encrypted tenant-scoped credential.
  _secretFor(scope) {
    const tenant = String(scope || "default");
    const scoped = this.secrets?.getSecret?.("ADE_PAYSTACK_" + tenant);
    if (scoped) return scoped;
    return tenant === "default" ? (process.env.PAYSTACK_SECRET_KEY || null) : null;
  }

  async _secretForAsync(scope) {
    const tenant = String(scope || "default");
    const name = "ADE_PAYSTACK_" + tenant;
    const scoped = typeof this.secrets?.getSecretAsync === "function"
      ? await this.secrets.getSecretAsync(name)
      : this.secrets?.getSecret?.(name);
    if (scoped) return scoped;
    return tenant === "default" ? (process.env.PAYSTACK_SECRET_KEY || null) : null;
  }

  #snapshot() {
    return {
      tenants: new Map(this.tenants),
      entitlements: new Map(this.entitlements),
      pending: new Map([...this._pending].map(([reference, intent]) => [reference, { ...intent }])),
      quotes: new Map([...this._quotes].map(([quoteReference, quote]) => [quoteReference, { ...quote }])),
      delegations: new Map([...this._delegations].map(([k, v]) => [k, { ...v }])),
      refunds: new Map([...this._refunds].map(([k, v]) => [k, { ...v }])),
      processedEvents: new Map([...this._processedEvents].map(([k, v]) => [k, { ...v }]))
    };
  }

  #restore(snapshot) {
    this.tenants = snapshot.tenants;
    this.entitlements = snapshot.entitlements;
    this._pending = snapshot.pending;
    this._quotes = snapshot.quotes;
    this._delegations = snapshot.delegations;
    this._refunds = snapshot.refunds;
    this._processedEvents = snapshot.processedEvents;
  }

  _persist() {
    this._assertHydrated();
    this.store?.writeSection?.(SECTION, {
      tenants: Object.fromEntries(this.tenants),
      entitlements: Object.fromEntries(this.entitlements),
      pending: Object.fromEntries(this._pending),
      quotes: Object.fromEntries(this._quotes),
      delegations: Object.fromEntries(this._delegations),
      refunds: Object.fromEntries(this._refunds),
      processedEvents: Object.fromEntries([...this._processedEvents].map(([eventId, { at }]) => [eventId, at]))
    });
  }

  async _persistAsync() {
    if (typeof this.store?.writeSectionAsync === "function") {
      await this.store.writeSectionAsync(SECTION, {
        tenants: Object.fromEntries(this.tenants),
        entitlements: Object.fromEntries(this.entitlements),
        pending: Object.fromEntries(this._pending),
        quotes: Object.fromEntries(this._quotes),
        delegations: Object.fromEntries(this._delegations),
        refunds: Object.fromEntries(this._refunds),
        processedEvents: Object.fromEntries([...this._processedEvents].map(([eventId, { at }]) => [eventId, at]))
      });
      if (typeof this.store.flush === "function") await this.store.flush();
      return;
    }
    this._persist();
    if (typeof this.store?.flush === "function") await this.store.flush();
  }
  _audit(action, fields = {}) {
    try { this.eventBus?.publish?.("audit.log.created", { category: "PAYMENTS", action, at: nowIso(), ...fields }); } catch {}
  }

  _config(tenantScope) {
    const scope = String(tenantScope || "default");
    const existing = this.tenants.get(scope);
    return existing ? { ...existing } : {
      tenantScope: scope, provider: "PAYSTACK", state: "DISABLED", customerFacing: "OFF",
      environment: "TEST", verified: false, lastVerifiedAt: null, lastError: null,
      updatedBy: null, updatedAt: null, history: []
    };
  }
  _save(scope, cfg) {
    this._assertHydrated();
    const previous = this.tenants.get(scope);
    this.tenants.set(scope, cfg);
    try {
      this._persist();
    } catch (error) {
      if (previous) this.tenants.set(scope, previous);
      else this.tenants.delete(scope);
      throw error;
    }
    return cfg;
  }
  _touch(cfg, { actor, reason, extra = {} }) {
    cfg.history = [...(cfg.history || []), { at: nowIso(), actor: String(actor).slice(0, 120), reason: String(reason || "").slice(0, 500), ...extra }].slice(-50);
    cfg.updatedBy = String(actor).slice(0, 120);
    cfg.updatedAt = nowIso();
  }

  #markProcessed(eventId) {
    if (eventId) this._processedEvents.set(eventId, { at: nowIso() });
  }

  /** Public, safe snapshot: masked credentials, no secrets. */
  status({ tenantScope = "default" } = {}) {
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    const present = Boolean(secret);
    return {
      tenantScope: scope,
      provider: "PAYSTACK",
      state: cfg.state,
      customerFacing: cfg.customerFacing,
      environment: cfg.environment,
      configured: present,
      verified: Boolean(cfg.verified),
      lastVerifiedAt: cfg.lastVerifiedAt,
      lastError: cfg.lastError,
      entitlement: this.entitlements.get(scope) || { plan: "COMMUNITY", via: "DEFAULT", at: null }
    };
  }


  async statusAsync({ tenantScope = "default" } = {}) {
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const secret = await this._secretForAsync(scope);
    return {
      tenantScope: scope,
      provider: "PAYSTACK",
      state: cfg.state,
      customerFacing: cfg.customerFacing,
      environment: cfg.environment,
      configured: Boolean(secret),
      verified: Boolean(cfg.verified),
      lastVerifiedAt: cfg.lastVerifiedAt,
      lastError: cfg.lastError,
      entitlement: this.entitlements.get(scope) || { plan: "COMMUNITY", via: "DEFAULT", at: null }
    };
  }

  async configureAsync({ tenantScope = "default", environment = "TEST", secretKey = null, publicKey = null, planMappings = {}, actor = "SYSTEM", reason = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const env = String(environment || "TEST").toUpperCase();
    if (!["TEST", "LIVE"].includes(env)) throw fail("PAYMENT_ENV_INVALID");
    if (secretKey && typeof this.secrets?.setSecretAsync === "function") {
      await this.secrets.setSecretAsync(`ADE_PAYSTACK_${scope}`, String(secretKey));
    } else if (secretKey && this.secrets?.setSecret) {
      this.secrets.setSecret(`ADE_PAYSTACK_${scope}`, String(secretKey));
    } else if (secretKey) {
      throw fail("PAYMENT_VAULT_UNAVAILABLE", "server secret vault is unavailable.");
    }
    if (publicKey) {
      try { await this.store?.writeSectionAsync?.(`paymentPublic:${scope}`, { present: true }); } catch {}
    }
    const previous = this.tenants.get(scope);
    const cfg = this._config(scope);
    cfg.environment = env;
    cfg.planMappings = { ...(planMappings || {}) };
    if (cfg.state !== "DISABLED") cfg.state = "DISABLED";
    cfg.verified = false;
    this._touch(cfg, { actor, reason: reason || `configured for ${env} (shape only)` });
    this.tenants.set(scope, cfg);
    try {
      await this._persistAsync();
    } catch (error) {
      if (previous) this.tenants.set(scope, previous);
      else this.tenants.delete(scope);
      throw error;
    }
    this._audit("PAYMENT_CONFIGURED", { tenantScope: scope, environment: env, actor: String(actor).slice(0, 120) });
    return this.statusAsync({ tenantScope: scope });
  }

  configure({ tenantScope = "default", environment = "TEST", secretKey = null, publicKey = null, planMappings = {}, actor = "SYSTEM", reason = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const env = String(environment || "TEST").toUpperCase();
    if (!["TEST", "LIVE"].includes(env)) throw fail("PAYMENT_ENV_INVALID");
    if (secretKey && this.secrets?.setSecret) this.secrets.setSecret(`ADE_PAYSTACK_${scope}`, String(secretKey));
    else if (secretKey) throw fail("PAYMENT_VAULT_UNAVAILABLE", "server secret vault is unavailable.");
    if (publicKey) {
      // Public key is non-secret but still server-stored; never echoed.
      try { this.store?.writeSection?.(`paymentPublic:${scope}`, { present: true }); } catch {}
    }
    const cfg = this._config(scope);
    cfg.environment = env;
    cfg.planMappings = { ...(planMappings || {}) };
    if (cfg.state !== "DISABLED") cfg.state = "DISABLED"; // re-config resets to locked until verified
    cfg.verified = false;
    this._touch(cfg, { actor, reason: reason || `configured for ${env} (shape only)` });
    this._save(scope, cfg);
    this._audit("PAYMENT_CONFIGURED", { tenantScope: scope, environment: env, actor: String(actor).slice(0, 120) });
    return this.status({ tenantScope: scope });
  }

  /** Authenticated Paystack verification. Prefix checks alone never activate payments. */
  async verifyAsync({ tenantScope = "default", actor = "SYSTEM" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const secret = await this._secretForAsync(scope);
    const cfg = this._config(scope);
    if (!secret) {
      cfg.verified = false; cfg.lastError = "SECRET_ABSENT";
      this._touch(cfg, { actor, reason: "provider verification failed: secret absent" });
      this.tenants.set(scope, cfg);
      await this._persistAsync();
      this._audit("PAYMENT_VERIFY_FAILED", { tenantScope: scope, error: "SECRET_ABSENT" });
      return this.status({ tenantScope: scope });
    }
    if (!PaystackProvider.keyMatchesEnvironment(secret, cfg.environment)) {
      cfg.verified = false; cfg.lastError = "KEY_ENVIRONMENT_MISMATCH";
      this._touch(cfg, { actor, reason: "provider verification failed: key environment mismatch" });
      this.tenants.set(scope, cfg);
      await this._persistAsync();
      this._audit("PAYMENT_VERIFY_FAILED", { tenantScope: scope, error: "KEY_ENVIRONMENT_MISMATCH" });
      return this.status({ tenantScope: scope });
    }
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
    try {
      const result = await provider.verifyCredentialsRemote();
      cfg.verified = true; cfg.lastVerifiedAt = result.checkedAt; cfg.lastError = null;
      this._touch(cfg, { actor, reason: "authenticated Paystack credential verification passed", extra: { verification: "REMOTE_AUTHENTICATED" } });
      this.tenants.set(scope, cfg);
      await this._persistAsync();
      this._audit("PAYMENT_VERIFIED", { tenantScope: scope, environment: cfg.environment, verification: "REMOTE_AUTHENTICATED" });
      return this.status({ tenantScope: scope });
    } catch (error) {
      cfg.verified = false; cfg.lastError = String(error?.code || "PAYSTACK_CREDENTIAL_VERIFICATION_FAILED").slice(0,120);
      this._touch(cfg, { actor, reason: "authenticated Paystack credential verification failed" });
      this.tenants.set(scope, cfg);
      await this._persistAsync();
      this._audit("PAYMENT_VERIFY_FAILED", { tenantScope: scope, error: cfg.lastError });
      throw error;
    }
  }

  setState({ tenantScope = "default", to = "DISABLED", actor = "SYSTEM", reason = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const target = String(to || "").toUpperCase();
    if (!VALID_STATES.includes(target)) throw fail("PAYMENT_STATE_INVALID", to);
    if (!actor || !reason) throw fail("APPROVAL_IDENTITY_AND_REASON_REQUIRED");
    const cfg = this._config(scope);
    if (target === "LIVE") {
      if (!cfg.verified || cfg.environment !== "LIVE") {
        throw fail("PAYMENT_LIVE_REQUIRES_VERIFICATION", "LIVE activation requires verified LIVE configuration.");
      }
      const secret = this._secretFor(scope);
      if (!PaystackProvider.keyMatchesEnvironment(secret, "LIVE")) {
        throw fail("PAYMENT_LIVE_REQUIRES_VERIFICATION", "live secret does not match LIVE environment.");
      }
    }
    if (target === "TEST" && !cfg.verified) {
      throw fail("PAYMENT_TEST_REQUIRES_VERIFICATION", "TEST activation requires verification first.");
    }
    const from = cfg.state;
    cfg.state = target;
    if (target === "DISABLED") cfg.customerFacing = "OFF";
    this._touch(cfg, { actor, reason, extra: { from, to: target } });
    this._save(scope, cfg);
    this._audit(target === "DISABLED" ? "PAYMENT_DISABLED" : "PAYMENT_ENABLED", { tenantScope: scope, from, to: target, actor: String(actor).slice(0, 120) });
    return this.status({ tenantScope: scope });
  }

  setCustomerFacing({ tenantScope = "default", on = false, actor = "SYSTEM", reason = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    if (!actor || !reason) throw fail("APPROVAL_IDENTITY_AND_REASON_REQUIRED");
    const cfg = this._config(scope);
    if (on && cfg.state === "DISABLED") throw fail("PAYMENT_CUSTOMER_BLOCKED", "customer payments cannot turn ON while payments are DISABLED.");
    cfg.customerFacing = on ? "ON" : "OFF";
    this._touch(cfg, { actor, reason, extra: { customerFacing: cfg.customerFacing } });
    this._save(scope, cfg);
    this._audit(on ? "PAYMENT_CUSTOMER_ENABLED" : "PAYMENT_CUSTOMER_DISABLED", { tenantScope: scope, actor: String(actor).slice(0, 120) });
    return this.status({ tenantScope: scope });
  }

  delegationKey({ tenantScope = "default", actor } = {}) {
    return `${String(tenantScope || "default")}${DELEGATION_SEP}${String(actor || "")}`;
  }

  /**
   * Founder-delegates an Actor (Admin) for TEST checkout on a tenant scope.
   * Only a FOUNDER may grant or revoke; the grant/revoke is audited.
   */
  delegateTestCheckout({ tenantScope = "default", actor, by, actorRole, reason } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    if (!actor) throw fail("PAYMENT_DELEGATION_ACTOR_REQUIRED", "the delegated actor is required.");
    if (!by) throw fail("PAYMENT_DELEGATION_AUTH_REQUIRED", "an authenticated delegator is required.");
    if (!reason) throw fail("APPROVAL_IDENTITY_AND_REASON_REQUIRED");
    if (String(actorRole || "").toUpperCase() !== "FOUNDER") {
      throw fail("PAYMENT_DELEGATION_FOUNDER_ONLY", "only a Founder may delegate TEST checkout authority.");
    }
    const key = this.delegationKey({ tenantScope: scope, actor });
    const existing = this._delegations.get(key);
    const delegation = {
      actor: String(actor).slice(0, 120),
      scope,
      environment: "TEST",
      grantedAt: existing ? existing.grantedAt : nowIso(),
      grantedBy: String(by).slice(0, 120),
      revokedAt: null,
      revokedBy: null,
      active: true
    };
    this._delegations.set(key, delegation);
    try { this._persist(); } catch (error) { if (existing) this._delegations.set(key, existing); else this._delegations.delete(key); throw error; }
    this._audit("PAYMENT_TEST_CHECKOUT_DELEGATED", { tenantScope: scope, actor: delegation.actor, grantedBy: delegation.grantedBy, reason: String(reason).slice(0, 500) });
    return { ...delegation };
  }

  /**
   * Revokes a Founder delegation for Admin TEST checkout. Only a FOUNDER may revoke.
   */
  revokeTestCheckout({ tenantScope = "default", actor, by, actorRole, reason } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    if (!actor) throw fail("PAYMENT_DELEGATION_ACTOR_REQUIRED", "the delegated actor is required.");
    if (!by) throw fail("PAYMENT_DELEGATION_AUTH_REQUIRED", "an authenticated delegator is required.");
    if (!reason) throw fail("APPROVAL_IDENTITY_AND_REASON_REQUIRED");
    if (String(actorRole || "").toUpperCase() !== "FOUNDER") {
      throw fail("PAYMENT_DELEGATION_FOUNDER_ONLY", "only a Founder may revoke TEST checkout authority.");
    }
    const key = this.delegationKey({ tenantScope: scope, actor });
    const existing = this._delegations.get(key);
    if (!existing || !existing.active) throw fail("PAYMENT_DELEGATION_NOT_FOUND", "no active TEST checkout delegation exists for this actor.");
    existing.revokedAt = nowIso();
    existing.revokedBy = String(by).slice(0, 120);
    existing.active = false;
    try { this._persist(); } catch (error) { existing.active = true; existing.revokedAt = null; existing.revokedBy = null; throw error; }
    this._audit("PAYMENT_TEST_CHECKOUT_REVOKED", { tenantScope: scope, actor: String(actor).slice(0, 120), revokedBy: existing.revokedBy, reason: String(reason).slice(0, 500) });
    return { ...existing };
  }

  getDelegation({ tenantScope = "default", actor } = {}) {
    const d = this._delegations.get(this.delegationKey({ tenantScope, actor }));
    return d ? { ...d } : null;
  }

  listDelegations({ tenantScope = "default", activeOnly = true } = {}) {
    const scope = String(tenantScope || "default");
    return [...this._delegations.values()]
      .filter((d) => d.scope === scope && (!activeOnly || d.active))
      .map((d) => ({ ...d }));
  }

  isDelegationActive({ tenantScope = "default", actor } = {}) {
    const d = this._delegations.get(this.delegationKey({ tenantScope, actor }));
    return Boolean(d && d.active && !d.revokedAt);
  }

  /** Initiate a merchant refund for a granted checkout intent. Persisted durably. */
  initiateRefund({ tenantScope = "default", reference, amountKobo = 0, reason = "", actor = "SYSTEM", adminTestWorkflow = false } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    if (!reference) throw fail("PAYMENT_REFUND_REFERENCE_REQUIRED", "a payment reference is required to initiate a refund.");
    const amount = Number(amountKobo);
    if (!Number.isInteger(amount) || amount <= 0) throw fail("PAYMENT_REFUND_AMOUNT_INVALID", "refund amount must be a positive integer in kobo.");
    if (!reason) throw fail("PAYMENT_REFUND_REASON_REQUIRED", "a refund reason is required.");
    if (!actor) throw fail("PAYMENT_REFUND_ACTOR_REQUIRED", "an authenticated actor is required to initiate a refund.");
    const intent = this._pending.get(String(reference).trim());
    if (adminTestWorkflow && (this._config(scope).state !== "TEST" || this._config(scope).environment !== "TEST" || intent?.adminTestWorkflow !== true || intent?.environment !== "TEST")) {
      throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin test refunds require a TEST-only payment intent while Paystack remains in TEST.");
    }
    if (!intent || intent.tenantScope !== scope) throw fail("PAYMENT_REFUND_INTENT_NOT_FOUND", "no checkout intent matches this reference and tenant.");
    const refundEligible = intent.status === "GRANTED" || (adminTestWorkflow === true && intent.paymentStatus === "PAID" && intent.reconciliationStatus === "RECONCILED");
    if (!refundEligible) throw fail("PAYMENT_REFUND_NOT_GRANTED", "only a granted payment or a reconciled admin TEST payment can be refunded.");
    if (amount > Number(intent.amountKobo || 0)) throw fail("PAYMENT_REFUND_EXCEEDS", "refund amount exceeds the original payment amount.");
    const refundReference = `ade-refund-${crypto.randomBytes(8).toString("hex")}`;
    const record = {
      refundReference,
      reference: String(reference).trim(),
      tenantScope: scope,
      amountKobo: amount,
      currency: String(intent.currency || "NGN").toUpperCase(),
      reason: String(reason).slice(0, 500),
      status: "PENDING",
      adminTestWorkflow: adminTestWorkflow === true,
      actor: String(actor).slice(0, 120),
      createdAt: nowIso(),
      resolvedAt: null,
      providerReference: null,
      errorCode: null
    };
    this._refunds.set(refundReference, record);
    try { this._persist(); } catch (error) { this._refunds.delete(refundReference); throw error; }
    this._audit("PAYMENT_REFUND_INITIATED", { tenantScope: scope, reference, refundReference, amountKobo: amount, currency: record.currency, actor: record.actor });
    return { ...record };
  }

  /**
   * Reconcile pending refunds against the provider. A refund is marked REFUNDED
   * only when the provider confirms the refund itself (refund status); verifying
   * the original transaction alone is insufficient. Unconfirmed refunds stay
   * PENDING (honest, retryable); only explicit provider failure or verified
   * invariant violations become FAILED. All transitions are persisted durably and audited.
   */
  async initiateRefundAsync({ tenantScope = "default", reference, amountKobo = 0, reason = "", actor = "SYSTEM", adminTestWorkflow = false } = {}) {
  const record = this.initiateRefund({ tenantScope, reference, amountKobo, reason, actor, adminTestWorkflow });
  const scope = String(tenantScope || "default");
  const cfg = this._config(scope);
  const secret = this._secretFor(scope);
  const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
  const remote = await provider.initiateRefundRemote({
    transaction: record.reference,
    reference: record.refundReference,
    amountKobo: record.amountKobo,
    currency: record.currency,
    merchantNote: record.reason
  });
  const stored = this._refunds.get(record.refundReference);
  if (stored) {
    stored.providerRefundId = remote.refundId != null ? String(remote.refundId) : null;
    stored.providerReference = String(remote.refund?.reference || record.refundReference);
    stored.providerStatus = String(remote.refund?.status || "pending").toLowerCase();
    await this._persistAsync();
  }
  this._audit("PAYMENT_REFUND_PROVIDER_INITIATED", {
    tenantScope: scope,
    reference: record.reference,
    refundReference: record.refundReference,
    providerRefundId: remote.refundId ?? null,
    actor
  });
  return { ...this._refunds.get(record.refundReference) };
}

async initiateAdminTestRefundAsync({ tenantScope = "default", reference, amountKobo, reason, actor } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    if (cfg.state !== "TEST" || String(cfg.environment).toUpperCase() !== "TEST" || !cfg.verified || !PaystackProvider.keyMatchesEnvironment(secret, "TEST")) {
      this._audit("PAYMENT_TEST_REFUND_BLOCKED", { tenantScope: scope, actor: actor || null, state: cfg.state, environment: cfg.environment, reason: "TEST_STATE_REQUIRED" });
      throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin test refunds require verified Paystack TEST state and a TEST key.");
    }
    if (!actor || !reason) throw fail("PAYMENT_TEST_REFUND_AUTH_REQUIRED", "authenticated actor and audit reason are required.");
    const intent = this._pending.get(String(reference || "").trim());
    if (!intent || intent.tenantScope !== scope || intent.adminTestWorkflow !== true || intent.environment !== "TEST") {
      throw fail("PAYMENT_TEST_REFUND_INTENT_NOT_FOUND", "no admin TEST charge matches this reference and tenant.");
    }
    if (intent.paymentStatus !== "PAID" || intent.reconciliationStatus !== "RECONCILED") {
      throw fail("PAYMENT_TEST_CHARGE_NOT_RECONCILED", "the TEST charge must be PAID and RECONCILED before a refund can be initiated.");
    }
    try {
      const refund = await this.initiateRefundAsync({ tenantScope: scope, reference, amountKobo, reason, actor, adminTestWorkflow: true });
      this._audit("PAYMENT_TEST_REFUND_INITIATED", {
        tenantScope: scope, actor: String(actor).slice(0, 120), reason: String(reason).slice(0, 500),
        reference: intent.reference, refundReference: refund.refundReference, amountKobo: refund.amountKobo, environment: "TEST"
      });
      return refund;
    } catch (error) {
      this._audit("PAYMENT_TEST_REFUND_FAILED", {
        tenantScope: scope, actor: String(actor).slice(0, 120), reason: String(reason).slice(0, 500),
        reference: String(reference || "").slice(0, 120), error: String(error?.code || "PAYSTACK_REFUND_FAILED").slice(0, 120), environment: "TEST"
      });
      throw error;
    }
  }

  async reconcileAdminTestRefundsAsync({ tenantScope = "default", reference, actor } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    if (cfg.state !== "TEST" || String(cfg.environment).toUpperCase() !== "TEST" || !cfg.verified || !PaystackProvider.keyMatchesEnvironment(secret, "TEST")) {
      throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin test refund reconciliation requires verified Paystack TEST state and a TEST key.");
    }
    const intent = this._pending.get(String(reference || "").trim());
    if (!intent || intent.tenantScope !== scope || intent.adminTestWorkflow !== true || intent.environment !== "TEST") {
      throw fail("PAYMENT_TEST_REFUND_INTENT_NOT_FOUND", "no admin TEST charge matches this reference and tenant.");
    }
    const result = await this.reconcileRefunds({ tenantScope: scope, reference: intent.reference, actor, adminTestOnly: true });
    this._audit("PAYMENT_TEST_REFUND_RECONCILIATION", {
      tenantScope: scope, actor: String(actor || "admin").slice(0, 120), reference: intent.reference,
      attempted: result.attempted, reconciled: result.reconciled, failed: result.failed, environment: "TEST"
    });
    return result;
  }

  async reconcileRefunds({ tenantScope = null, reference = null, actor = "system:refund-reconciler", adminTestOnly = false } = {}) {
    this._assertHydrated();
    const scopeFilter = tenantScope == null ? null : String(tenantScope || "default");
    const referenceFilter = reference == null ? null : String(reference || "").trim();
    const refunds = [...this._refunds.values()].filter((r) =>
      (r.status === "PENDING" || (r.status === "FAILED" && ["PAYSTACK_REFUND_VERIFICATION_FAILED", "PAYSTACK_REFUND_NOT_FOUND"].includes(r.errorCode))) &&
      (scopeFilter == null || String(r.tenantScope || "default") === scopeFilter) &&
      (referenceFilter == null || String(r.reference || "") === referenceFilter) &&
      (!adminTestOnly || r.adminTestWorkflow === true)
    ).sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    const results = [];
    for (const refund of refunds) {
      const scope = String(refund.tenantScope || "default");
      const cfg = this._config(scope);
      const secret = this._secretFor(scope);
      const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
      try {
        // A refund is marked REFUNDED only when the provider confirms the
        // refund itself; verifying the original transaction alone is not
        // sufficient confirmation of a refund.
        const lookupRef = refund.providerRefundId || refund.refundReference;
      const refundRemote = await provider.verifyRefundRemote({ refundReference: lookupRef, reference: refund.reference, amountKobo: refund.amountKobo, currency: refund.currency, merchantNote: refund.reason });
        const refundData = refundRemote.refund || {};
        const refundStatus = String(refundData.status || "").toLowerCase();
        refund.providerStatus = refundStatus || "unknown";
        if (refundStatus === "failed") {
          throw fail("PAYMENT_PROVIDER_REFUND_FAILED", "Paystack reports that the refund failed.");
        }
        if (!["processed", "success", "sent"].includes(refundStatus)) {
          // Paystack uses pending, processing, and needs-attention while a
          // refund is not complete. Keep it retryable; only processed confirms.
          refund.status = "PENDING";
          refund.errorCode = null;
          results.push({ refundReference: refund.refundReference, reference: refund.reference, success: false, status: "PENDING", note: "provider refund not yet confirmed" });
          continue;
        }
        const remote = await provider.verifyTransactionRemote({ reference: refund.reference });
        const tx = remote.transaction || {};
        if (!["success", "reversed"].includes(String(tx.status || "").toLowerCase())) {
          throw fail("PAYMENT_REFUND_TRANSACTION_NOT_SUCCESS", "the original transaction was not successful.");
        }
        if (String(tx.reference || "") !== String(refund.reference)) {
          throw fail("PAYMENT_REFUND_REFERENCE_MISMATCH", "verified transaction reference does not match the refunded payment reference.");
        }
        const providerAmount = Number(refundData.amount);
        const storedAmount = Number(refund.amountKobo);
        const providerCurrency = String(refundData.currency || "").toUpperCase();
        const storedCurrency = String(refund.currency || "").toUpperCase();
        if (refundData.amount != null && (!Number.isSafeInteger(providerAmount) || providerAmount !== storedAmount)) {
          throw fail("PAYMENT_REFUND_AMOUNT_MISMATCH", "provider refund amount does not match stored refund.");
        }
        if (refundData.currency != null && (!providerCurrency || providerCurrency !== storedCurrency)) {
          throw fail("PAYMENT_REFUND_CURRENCY_MISMATCH", "provider refund currency does not match stored refund.");
        }
        refund.status = "REFUNDED";
        refund.resolvedAt = nowIso();
        refund.providerReference = String(tx.reference || refund.reference);
        delete refund.errorCode;
        this._audit("PAYMENT_REFUND_RECONCILED", { tenantScope: scope, refundReference: refund.refundReference, reference: refund.reference, actor });
        results.push({ refundReference: refund.refundReference, reference: refund.reference, success: true, status: "REFUNDED" });
      } catch (error) {
        const errorCode = String(error?.code || "PAYMENT_REFUND_RECONCILIATION_FAILED").slice(0, 100);
        const terminal = [
          "PAYMENT_PROVIDER_REFUND_FAILED",
          "PAYMENT_REFUND_TRANSACTION_NOT_SUCCESS",
          "PAYMENT_REFUND_REFERENCE_MISMATCH",
          "PAYSTACK_REFUND_REFERENCE_MISMATCH",
          "PAYMENT_REFUND_AMOUNT_MISMATCH",
          "PAYMENT_REFUND_CURRENCY_MISMATCH"
        ].includes(errorCode);
        refund.status = terminal ? "FAILED" : "PENDING";
        refund.errorCode = errorCode;
        this._audit(terminal ? "PAYMENT_REFUND_RECONCILIATION_FAILED" : "PAYMENT_REFUND_RECONCILIATION_PENDING", { tenantScope: scope, refundReference: refund.refundReference, reference: refund.reference, actor, error: refund.errorCode });
        results.push({ refundReference: refund.refundReference, reference: refund.reference, success: false, status: refund.status, errorCode: refund.errorCode });
      }
    }
    await this._persistAsync();
    const reconciled = results.filter((r) => r.status === "REFUNDED").length;
    const failed = results.filter((r) => r.status === "FAILED").length;
    this._audit("PAYMENT_REFUND_RECONCILIATION_COMPLETED", { tenantScope: tenantScope == null ? "ALL" : String(tenantScope), attempted: results.length, reconciled, failed, actor });
    return { success: failed === 0, attempted: results.length, reconciled, failed, results };
  }

  getRefund({ refundReference } = {}) {
    const r = this._refunds.get(String(refundReference || "").trim());
    return r ? { ...r } : null;
  }

  listRefunds({ tenantScope = "default", status = null } = {}) {
    const scope = String(tenantScope || "default");
    return [...this._refunds.values()]
      .filter((r) => String(r.tenantScope || "default") === scope && (status == null || String(r.status).toUpperCase() === String(status).toUpperCase()))
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((r) => ({ ...r }));
  }

  /**
   * Customer-facing availability gate. Truthful presentation only:
   * - DISABLED or customerFacing OFF -> no payment button; contact-admin message.
   * - COMMUNITY/TRIAL with nothing owed -> no payment UI.
   * - Paid/upgrade condition + enabled -> UPGRADE/SUBSCRIBE/PAY action.
   */
  availability({ tenantScope = "default", customerTier = "COMMUNITY", upgradeRequired = false } = {}) {
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const tier = String(customerTier || "COMMUNITY").toUpperCase();
    if (cfg.state === "DISABLED" || cfg.customerFacing !== "ON") {
      return { showPayment: false, state: cfg.state, action: null, message: "Online payment is currently unavailable. Contact your administrator." };
    }
    if ((tier === "COMMUNITY" || tier === "FREE" || tier === "TRIAL") && !upgradeRequired) {
      return { showPayment: false, state: cfg.state, action: null, message: null };
    }
    return {
      showPayment: true, state: cfg.state, environment: cfg.environment,
      action: upgradeRequired || tier !== "COMMUNITY" ? "UPGRADE_SUBSCRIBE_PAY" : "PAY",
      message: cfg.environment === "TEST" ? "Test mode — no real charge." : null
    };
  }

  /** Prepare a server-side checkout intent. No provider network call is made. */
  startPayment({ tenantScope = "default", amountKobo = 0, email = "", planCode = null, callbackUrl = null, metadata = {}, actor = null, actorRole = null } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    if (metadata?.adminTestWorkflow === true) {
      const secret = this._secretFor(scope);
      if (cfg.state !== "TEST" || String(cfg.environment).toUpperCase() !== "TEST" || !cfg.verified || !PaystackProvider.keyMatchesEnvironment(secret, "TEST")) {
        throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin test charges require verified Paystack TEST state and a TEST key.");
      }
      if (!actor || String(actorRole || "").toUpperCase() !== "FOUNDER") {
        throw fail("PAYMENT_TEST_CHECKOUT_AUTH_REQUIRED", "an authenticated elevated administrator is required.");
      }
    }
    if (cfg.state === "DISABLED") throw fail("PAYMENT_DISABLED", "payments are disabled for this tenant.");
    if (cfg.customerFacing !== "ON" && !metadata?.adminInitiated) {
      throw fail("PAYMENT_CUSTOMER_BLOCKED", "customer-facing payments are OFF.");
    }
    // TEST checkout permission (server-authoritative).
    // - Founder always bypasses delegation.
    // - Any explicit actorRole (non-legacy explicit-admin / delegated path)
    //   requires an authenticated actor with an active Founder delegation on
    //   this tenant; unauthenticated or un-delegated actors are rejected.
    // - A legacy caller with no explicit actorRole is an explicit, documented
    //   exception: it remains unauthenticated and is not subject to Founder
    //   delegation (callers presenting an explicit admin role are gated above).
    if (String(cfg.environment).toUpperCase() === "TEST") {
      const role = String(actorRole || "").toUpperCase();
      if (role === "FOUNDER" && !actor) {
        throw fail("PAYMENT_TEST_CHECKOUT_AUTH_REQUIRED", "an authenticated actor is required for TEST checkout.");
      }
      if (role && role !== "FOUNDER") {
        if (!actor) throw fail("PAYMENT_TEST_CHECKOUT_AUTH_REQUIRED", "an authenticated actor is required for TEST checkout.");
        if (!this.isDelegationActive({ tenantScope: scope, actor })) {
          throw fail("PAYMENT_TEST_CHECKOUT_NOT_DELEGATED", "actor is not Founder-delegated for TEST checkout.");
        }
      }
    }
    const secret = this._secretFor(scope);
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings });
    const checkout = provider.initializePayment({ amountKobo, email, planCode, callbackUrl, metadata });
    const intent = {
      reference: checkout.reference,
      tenantScope: scope,
      amountKobo: checkout.amountKobo,
      currency: "NGN",
      email: checkout.email,
      planCode: checkout.planCode,
      status: "PREPARED",
      providerContacted: false,
      environment: String(cfg.environment || "TEST").toUpperCase(),
      adminTestWorkflow: metadata?.adminTestWorkflow === true,
      actor: actor ? String(actor).slice(0, 120) : null,
      createdAt: nowIso(),
      expiresAt: Date.now() + 30 * 60 * 1000
    };
    this._pending.set(checkout.reference, intent);
    if (this._pending.size > 500) {
      const oldest = [...this._pending.entries()].sort((a, b) => String(a[1].createdAt).localeCompare(String(b[1].createdAt)))[0];
      if (oldest) this._pending.delete(oldest[0]);
    }
    try {
      this._persist();
    } catch (error) {
      this._pending.delete(checkout.reference);
      throw error;
    }
    this._audit("PAYMENT_REQUEST_PREPARED", { tenantScope: scope, reference: checkout.reference, environment: cfg.environment, providerContacted: false });
    try { this.eventBus?.publish?.("payment.prepared", { tenantScope: scope, reference: checkout.reference, providerContacted: false }); } catch {}
    return {
      ...checkout,
      status: "PAYMENT_REQUEST_PREPARED",
      providerContacted: false,
      checkoutUrl: null,
      accessCode: null
    };
  }

  /** Resolve a payment reference to its server-owned tenant; never trust webhook metadata. */
  tenantScopeForReference(reference) {
    const intent = this._pending.get(String(reference || "").trim());
    return intent?.tenantScope ? String(intent.tenantScope) : null;
  }

  async startPaymentAsync(args = {}) {
    this._assertHydrated();
    const scope = String(args.tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
    const prepared = this.startPayment(args);
    const intent = this._pending.get(prepared.reference);
    let providerAttempted = false;
    try {
      // Persist the server-owned intent before contacting the provider.
      await this._persistAsync();
      if (args.metadata?.adminTestWorkflow === true) {
        const current = this._config(scope);
        const currentSecret = this._secretFor(scope);
        if (current.state !== "TEST" || String(current.environment).toUpperCase() !== "TEST" || !current.verified || !PaystackProvider.keyMatchesEnvironment(currentSecret, "TEST")) {
          throw fail("PAYMENT_TEST_ONLY_REQUIRED", "Paystack state changed before the TEST charge was sent.");
        }
      }
      providerAttempted = true;
      const initialized = await provider.initializePaymentRemote({ amountKobo: prepared.amountKobo, email: prepared.email, reference: prepared.reference, planCode: prepared.planCode, callbackUrl: prepared.callbackUrl, metadata: prepared.metadata });
      Object.assign(intent, { status: "INITIALIZED", providerContacted: true, checkoutUrl: initialized.checkoutUrl, accessCode: initialized.accessCode, initializedAt: nowIso() });
      await this._persistAsync();
      return { ...prepared, ...initialized, amountKobo: prepared.amountKobo, email: prepared.email, planCode: prepared.planCode };
    } catch (error) {
      intent.status = providerAttempted ? "INITIALIZATION_FAILED" : "PERSISTENCE_FAILED"; intent.providerContacted = providerAttempted;
      intent.lastError = String(error?.code || error?.message || "PAYSTACK_INITIALIZATION_FAILED").slice(0, 180);
      try { await this._persistAsync(); } catch {}
      throw error;
    }
  }

  /** Founder/L3 or PIN-elevated admin test charge. Customer presentation is never changed. */
  async createAdminTestChargeAsync({ tenantScope = "default", amountKobo, email, actor, reason } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    if (cfg.state !== "TEST" || String(cfg.environment).toUpperCase() !== "TEST" || !cfg.verified || !PaystackProvider.keyMatchesEnvironment(secret, "TEST")) {
      this._audit("PAYMENT_TEST_CHARGE_BLOCKED", { tenantScope: scope, actor: actor || null, state: cfg.state, environment: cfg.environment, reason: "TEST_STATE_REQUIRED" });
      throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin test charges require verified Paystack TEST state and a TEST key.");
    }
    if (!actor || !reason) throw fail("PAYMENT_TEST_CHECKOUT_AUTH_REQUIRED", "authenticated actor and audit reason are required.");
    try {
      const result = await this.startPaymentAsync({
        tenantScope: scope,
        amountKobo,
        email,
        actor,
        actorRole: "FOUNDER",
        metadata: { adminInitiated: true, adminTestWorkflow: true }
      });
      this._audit("PAYMENT_TEST_CHARGE_INITIATED", {
        tenantScope: scope, actor: String(actor).slice(0, 120), reason: String(reason).slice(0, 500),
        reference: result.reference, amountKobo: result.amountKobo, environment: "TEST", providerContacted: true
      });
      return result;
    } catch (error) {
      this._audit("PAYMENT_TEST_CHARGE_FAILED", {
        tenantScope: scope, actor: String(actor).slice(0, 120), reason: String(reason).slice(0, 500),
        error: String(error?.code || "PAYSTACK_INITIALIZATION_FAILED").slice(0, 120), environment: "TEST"
      });
      throw error;
    }
  }

  listAdminTestCharges({ tenantScope = "default" } = {}) {
    const scope = String(tenantScope || "default");
    return [...this._pending.values()]
      .filter((intent) => String(intent.tenantScope || "default") === scope && intent.adminTestWorkflow === true)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((intent) => ({
        reference: intent.reference, tenantScope: scope, amountKobo: intent.amountKobo,
        currency: intent.currency, email: intent.email, status: intent.status,
        providerContacted: Boolean(intent.providerContacted), createdAt: intent.createdAt,
        environment: intent.environment
      }));
  }

  /**
   * Issue a server-owned, versioned NGN quote bound to case + tenant. The
   * amount is calculated server-side; callers cannot set tenant or amount.
   */
  issueQuote({ caseId, tenantScope = "default", service = "maps", staffCount, industry, taxable = true, actor = "SYSTEM", reason = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const quote = calculateProcartaQuote({ service, staffCount, industry, taxable });
    const quoteReference = `ade-q-${crypto.randomBytes(8).toString("hex")}`;
    const entry = {
      quoteReference,
      quoteVersion: PROCARTA_PRICING_VERSION,
      caseId: String(caseId || "").trim() || null,
      tenantScope: scope,
      amountKobo: ngnToKobo(quote.totalNgn),
      currency: "NGN",
      service: quote.service,
      tier: quote.tier,
      industry: quote.industry,
      baseNgn: quote.baseNgn,
      subtotalNgn: quote.subtotalNgn,
      vatNgn: quote.vatNgn,
      totalNgn: quote.totalNgn,
      status: "ISSUED",
      createdAt: nowIso(),
      expiresAt: Date.now() + 30 * 60 * 1000,
      actor: String(actor).slice(0, 120),
      reason: String(reason || "").slice(0, 500)
    };
    this._quotes.set(quoteReference, entry);
    try {
      this._persist();
    } catch (error) {
      this._quotes.delete(quoteReference);
      throw error;
    }
    this._audit("PROCARTA_QUOTE_ISSUED", { tenantScope: scope, caseId: entry.caseId, quoteReference, amountKobo: quote.totalNgn, currency: "NGN", actor: String(actor).slice(0, 120) });
    return { ...entry };
  }

  /**
   * Server-issued, expiring checkout intent bound to a server-owned quote.
   * Bound to case/tenant/quote-version/amount/currency. Client-supplied
   * tenant, amount, entitlement or outcome overrides are never applied.
   */
  createCheckoutIntentFromQuote({ quoteReference, email = "", callbackUrl = null, metadata = {}, tenantScope } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const cfg = this._config(scope);
    const quote = this._quotes.get(String(quoteReference || "").trim());
    if (!quote) throw fail("PAYMENT_QUOTE_NOT_FOUND", "no server-issued quote matches this reference.");
    if (String(quote.tenantScope) !== scope) throw fail("PAYMENT_QUOTE_TENANT_MISMATCH", "quote is not bound to this tenant.");
    if (String(quote.status || "") !== "ISSUED") throw fail("PAYMENT_QUOTE_NOT_ISSUED", "quote is not in an issuable state.");
    if (Number(quote.expiresAt) > 0 && Date.now() > Number(quote.expiresAt)) throw fail("PAYMENT_QUOTE_EXPIRED", "the issued quote has expired.");
    const amountKobo = Number(quote.amountKobo);
    const currency = String(quote.currency || "NGN").toUpperCase();
    if (!Number.isInteger(amountKobo) || amountKobo <= 0) throw fail("PAYMENT_QUOTE_AMOUNT_INVALID");
    const reference = `ade-pay-${crypto.randomBytes(8).toString("hex")}`;
    const intent = {
      reference,
      tenantScope: scope,
      caseId: quote.caseId || null,
      quoteReference: String(quoteReference),
      quoteVersion: String(quote.quoteVersion || ""),
      amountKobo,
      currency,
      email: String(email).slice(0, 200),
      planCode: null,
      status: "PREPARED",
      providerContacted: false,
      merchantDomain: String(cfg.environment || "TEST").toUpperCase() === "LIVE" ? "live" : "test",
      createdAt: nowIso(),
      expiresAt: Date.now() + 30 * 60 * 1000
    };
    this._pending.set(reference, intent);
    if (this._pending.size > 500) {
      const oldest = [...this._pending.entries()].sort((a, b) => String(a[1].createdAt).localeCompare(String(b[1].createdAt)))[0];
      if (oldest) this._pending.delete(oldest[0]);
    }
    try {
      this._persist();
    } catch (error) {
      this._pending.delete(reference);
      throw error;
    }
    this._audit("PAYMENT_QUOTE_CHECKOUT_PREPARED", { tenantScope: scope, caseId: intent.caseId, quoteReference, reference, amountKobo, currency, environment: cfg.environment });
    try { this.eventBus?.publish?.("payment.prepared", { tenantScope: scope, reference, quoteReference, providerContacted: false }); } catch {}
    return {
      reference, tenantScope: scope, caseId: intent.caseId, quoteReference, quoteVersion: intent.quoteVersion,
      email: intent.email, amountKobo, currency, status: "PAYMENT_REQUEST_PREPARED", providerContacted: false,
      checkoutUrl: null, accessCode: null, expiresAt: intent.expiresAt,
      note: "Server-issued checkout intent bound to the issued quote; provider not contacted yet."
    };
  }

  async createCheckoutIntentFromQuoteAsync(args = {}) {
    this._assertHydrated();
    const scope = String(args.tenantScope || "default");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    const fetchImpl = args.fetchImpl ?? this.fetchImpl;
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl });
    const prepared = this.createCheckoutIntentFromQuote(args);
    const intent = this._pending.get(prepared.reference);
    let providerAttempted = false;
    try {
      await this._persistAsync();
      providerAttempted = true;
      const initialized = await provider.initializePaymentRemote({ amountKobo: prepared.amountKobo, email: prepared.email, reference: prepared.reference, planCode: prepared.planCode, callbackUrl: prepared.callbackUrl, metadata: prepared.metadata });
      Object.assign(intent, { status: "INITIALIZED", providerContacted: true, checkoutUrl: initialized.checkoutUrl, accessCode: initialized.accessCode, initializedAt: nowIso() });
      await this._persistAsync();
      return { ...prepared, ...initialized, amountKobo: prepared.amountKobo, email: prepared.email };
    } catch (error) {
      intent.status = providerAttempted ? "INITIALIZATION_FAILED" : "PERSISTENCE_FAILED"; intent.providerContacted = providerAttempted;
      intent.lastError = String(error?.code || error?.message || "PAYSTACK_INITIALIZATION_FAILED").slice(0, 180);
      try { await this._persistAsync(); } catch {}
      throw error;
    }
  }

  /** Server-owned view of a checkout intent; never reveals secrets. */
  getIntent(reference) {
    const intent = this._pending.get(String(reference || "").trim());
    return intent ? { ...intent } : null;
  }

  /** Reconcile an existing admin TEST charge from Paystack's authoritative verify API. */
  async reconcileAdminTestChargeAsync({ tenantScope = "default", reference = "", actor = "admin" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const ref = String(reference || "").trim();
    if (!ref) throw fail("PAYMENT_TEST_REFERENCE_REQUIRED");
    const cfg = this._config(scope);
    const secret = await this._secretForAsync(scope);
    if (cfg.state !== "TEST" || String(cfg.environment).toUpperCase() !== "TEST" ||
        !cfg.verified || !PaystackProvider.keyMatchesEnvironment(secret, "TEST")) {
      throw fail("PAYMENT_TEST_ONLY_REQUIRED", "admin charge reconciliation requires verified TEST state and a TEST key.");
    }
    const intent = this._pending.get(ref);
    if (!intent || intent.tenantScope !== scope || intent.adminTestWorkflow !== true || intent.environment !== "TEST" || !intent.providerContacted) {
      throw fail("PAYMENT_TEST_RECONCILE_INTENT_NOT_FOUND", "no initialized admin TEST charge matches this reference and tenant.");
    }
    if (intent.paymentStatus === "PAID" && intent.reconciliationStatus === "RECONCILED") {
      return { success: true, duplicate: true, reference: ref, status: "PAID", paymentStatus: "PAID", reconciliationStatus: "RECONCILED", environment: "TEST" };
    }
    const provider = new PaystackProvider({ environment: "TEST", secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
    const remote = await provider.verifyTransactionRemote({ reference: ref });
    const tx = remote.transaction || {};
    if (String(tx.status || "").toLowerCase() !== "success") throw fail("PAYMENT_PROVIDER_STATUS_NOT_SUCCESS");
    if (String(tx.reference || "") !== ref) throw fail("PAYMENT_REFERENCE_MISMATCH");
    const expectedAmount = Number(intent.amountKobo);
    const verifiedAmount = Number(tx.amount);
    const verifiedFees = tx.fees == null ? null : Number(tx.fees);
    const exactAmountMatch = Number.isSafeInteger(expectedAmount) && expectedAmount > 0 &&
      Number.isSafeInteger(verifiedAmount) && verifiedAmount === expectedAmount;
    const feeInclusiveAmountMatch = Number.isSafeInteger(expectedAmount) && expectedAmount > 0 &&
      Number.isSafeInteger(verifiedAmount) && verifiedAmount >= expectedAmount &&
      Number.isSafeInteger(verifiedFees) && verifiedFees >= 0 &&
      verifiedAmount - verifiedFees === expectedAmount;
    if (!exactAmountMatch && !feeInclusiveAmountMatch) throw fail("PAYMENT_AMOUNT_MISMATCH");
    if (String(tx.currency || "").toUpperCase() !== String(intent.currency || "NGN").toUpperCase()) throw fail("PAYMENT_CURRENCY_MISMATCH");
    if (String(tx.domain || "").toLowerCase() !== "test") throw fail("PAYMENT_MERCHANT_MISMATCH");
    const verifiedEmail = String(tx.customer?.email || "").trim().toLowerCase();
    if (!verifiedEmail || verifiedEmail !== String(intent.email || "").trim().toLowerCase()) throw fail("PAYMENT_CUSTOMER_MISMATCH");

    const snapshot = { ...intent };
    try {
      Object.assign(intent, {
        status: "PAID",
        paymentStatus: "PAID",
        reconciliationStatus: "RECONCILED",
        providerTransactionId: tx.id == null ? null : String(tx.id),
        providerVerifiedAt: nowIso(),
        paidAt: tx.paid_at || null,
        reconciledAt: nowIso(),
        reconciliationSource: "PAYSTACK_SERVER_VERIFY",
        reconciliationActor: String(actor || "admin").slice(0, 120)
      });
      await this._persistAsync();
    } catch (error) {
      this._pending.set(ref, snapshot);
      throw error;
    }
    this._audit("PAYMENT_TEST_CHARGE_RECONCILED", {
      tenantScope: scope, reference: ref, actor: String(actor || "admin").slice(0, 120),
      environment: "TEST", paymentStatus: "PAID", reconciliationStatus: "RECONCILED"
    });
    return { success: true, duplicate: false, reference: ref, status: "PAID", paymentStatus: "PAID", reconciliationStatus: "RECONCILED", environment: "TEST" };
  }

  async verifyTransactionAsync({ tenantScope = "default", reference = "" } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const intent = this._pending.get(String(reference || ""));
    if (!intent || intent.tenantScope !== scope) throw fail("PAYMENT_INTENT_NOT_FOUND");
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
    const result = await provider.verifyTransactionRemote({ reference });
    const tx = result.transaction;
    if (String(tx.status || "").toLowerCase() === "success" && Number(tx.amount) !== Number(intent.amountKobo)) throw fail("PAYMENT_AMOUNT_MISMATCH");
    if (String(tx.status || "").toLowerCase() === "success" && tx.currency && String(tx.currency).toUpperCase() !== "NGN") throw fail("PAYMENT_CURRENCY_MISMATCH");
    return { verified: true, provider: "PAYSTACK", reference: String(tx.reference), status: String(tx.status || "unknown").toUpperCase(), amountKobo: Number(tx.amount || 0), currency: String(tx.currency || "NGN").toUpperCase(), paidAt: tx.paid_at || null, customerEmail: tx.customer?.email || null, entitlementApplied: false, note: "Provider verification confirmed; entitlements remain controlled by the signed webhook pipeline." };
  }

  /**
   * Webhook handler - the ONLY path that mutates entitlements.
   * Client redirects/success URLs never grant anything.
   */
  handleWebhook({ tenantScope = "default", rawBody = "", signature = "", webhookSignature = "", webhookSecret = null, event = null, timestamp = null, timestampToleranceMs = 300000, eventId = null } = {}) {
    this._assertHydrated();
    const scope = String(tenantScope || "default");
    const normalizedEventId = String(eventId || "").trim();
    if (normalizedEventId && this._processedEvents.has(normalizedEventId)) {
      const prior = this._processedEvents.get(normalizedEventId);
      this._audit("PAYMENT_DUPLICATE_EVENT", { tenantScope: scope, eventId: normalizedEventId, seenAt: prior?.at });
      return { success: true, duplicate: true, outcome: "DUPLICATE_EVENT", eventId: normalizedEventId, entitlement: this.entitlements.get(scope) || { plan: "COMMUNITY", via: "DEFAULT", at: null } };
    }
    const secret = this._secretFor(scope);
    const cfg = this._config(scope);
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings });
    let verified;
    try {
      verified = provider.verifyWebhook({ rawBody, signature, webhookSignature, webhookSecret, event, timestamp, timestampToleranceMs, eventId: normalizedEventId || null });
    } catch (e) {
      this._audit("PAYMENT_FAILED", { tenantScope: scope, error: e.code || "SIGNATURE_INVALID", eventId: normalizedEventId || null });
      throw e;
    }
    let mapping = null;
    let markedEventId = null;
    try {
      this.#markProcessed(normalizedEventId);
      markedEventId = normalizedEventId || null;
      mapping = provider.mapEventToEntitlement(verified);
    if (mapping.outcome === "GRANT") {
      const reference = mapping.reference;
      if (!reference) throw fail("PAYMENT_REFERENCE_REQUIRED", "verified grant carries no transaction reference.");
      const existing = this.entitlements.get(scope);
      const intent = this._pending.get(reference);
      // A previously granted reference is permanently idempotent. A delayed
      // duplicate must never restore an older plan over a newer entitlement.
      if (intent?.status === "GRANTED" && intent.grantedAt) {
        return {
          success: true, duplicate: true, outcome: "GRANT",
          entitlement: { ...(existing || { plan: "COMMUNITY", via: "DEFAULT", at: null }) }
        };
      }
      if (existing?.reference === reference && existing?.plan) {
        if (intent) intent.status = "GRANTED";
        return { success: true, duplicate: true, outcome: "GRANT", entitlement: { ...existing } };
      }
      if (!intent || intent.tenantScope !== scope) {
        throw fail("PAYMENT_INTENT_NOT_FOUND", "no prepared checkout intent matches this transaction.");
      }
      if (Number(intent.expiresAt) > 0 && Date.now() > Number(intent.expiresAt)) {
        throw fail("PAYMENT_INTENT_EXPIRED", "checkout intent has expired.");
      }
      const eventAmount = Number(verified.data?.amount);
      if (Number.isFinite(eventAmount) && eventAmount > 0 && Number(intent.amountKobo) > 0 && eventAmount !== Number(intent.amountKobo)) {
        throw fail("PAYMENT_AMOUNT_MISMATCH", "verified amount does not match the prepared checkout intent.");
      }
      const unresolvedEventPlan = mapping.planCode ? String(mapping.planCode) : null;
      const eventPlan = unresolvedEventPlan && cfg.planMappings?.[unresolvedEventPlan]
        ? String(cfg.planMappings[unresolvedEventPlan])
        : unresolvedEventPlan;
      const expectedPlan = intent.planCode
        ? String(cfg.planMappings?.[intent.planCode] || intent.planCode)
        : null;
      if (eventPlan && expectedPlan && eventPlan.toLowerCase() !== expectedPlan.toLowerCase()) {
        throw fail("PAYMENT_PLAN_MISMATCH", "verified plan does not match the prepared checkout intent.");
      }
      const plan = (mapping.planCode && cfg.planMappings?.[mapping.planCode]) || mapping.planCode || "PROFESSIONAL";
      const ent = { plan: String(plan).toUpperCase().slice(0, 40), via: `PAYSTACK:${verified.event}`, reference, at: nowIso() };
      const previousEntitlement = existing;
      this.entitlements.set(scope, ent);
      intent.status = "GRANTED";
      intent.grantedAt = ent.at;
      intent.grantedPlan = ent.plan;
      intent.paymentStatus = "PAID";
      intent.reconciliationStatus = "RECONCILED";
      intent.providerVerifiedAt = ent.at;
      try {
        this._persist();
      } catch (error) {
        if (previousEntitlement) this.entitlements.set(scope, previousEntitlement);
        else this.entitlements.delete(scope);
        intent.status = "PREPARED";
        delete intent.grantedAt;
        throw error;
      }
      this._audit("PAYMENT_VERIFIED", { tenantScope: scope, event: verified.event, reference });
      this._audit("ENTITLEMENT_GRANTED", { tenantScope: scope, plan: ent.plan, reference });
      try { this.eventBus?.publish?.("entitlement.granted", { tenantScope: scope, plan: ent.plan }); } catch {}
      // Durable engagement provisioning is delegated to EngagementOrchestrator,
      // the single provisioning authority. A verified grant is never rolled
      // back because provisioning failed: the intent is marked PENDING_RETRY
      // (safe, retryable) and the result reports engagementPending rather than
      // false success.
      try {
        if (typeof this.engagementOrchestrator?.provisionEngagement !== "function") {
          throw fail("ENGAGEMENT_ORCHESTRATOR_NOT_WIRED", "verified payment is retained, but engagement provisioning is unavailable.");
        }
        const provisioned = this.engagementOrchestrator.provisionEngagement({
          reference, caseId: intent.caseId || null, tenantScope: scope,
          quoteReference: intent.quoteReference || null, quoteVersion: intent.quoteVersion || null,
          amountKobo: intent.amountKobo, currency: intent.currency, plan: ent.plan
        });
        if (!provisioned?.engagement || provisioned.engagement.status !== "PROVISIONED") {
          throw fail("ENGAGEMENT_PROVISIONING_INCOMPLETE");
        }
        intent.engagementProvisioned = provisioned.engagement.engagementId;
        intent.engagementDuplicate = Boolean(provisioned.duplicate);
        intent.engagementStatus = "PROVISIONED";
        delete intent.engagementLastErrorCode;
      } catch (provisionError) {
        intent.engagementStatus = "PENDING_RETRY";
        intent.engagementLastErrorCode = String(provisionError?.code || "ENGAGEMENT_PROVISION_FAILED").slice(0, 100);
        this._audit("ENGAGEMENT_PROVISION_FAILED", { tenantScope: scope, reference, error: intent.engagementLastErrorCode });
      }
      return {
        success: true,
        outcome: "GRANT",
        entitlement: { ...ent },
        engagementPending: intent.engagementStatus === "PENDING_RETRY"
      };
    }
    if (mapping.outcome === "REVOKE") {
      const reference = mapping.reference;
      const intent = reference ? this._pending.get(reference) : null;
      const current = this.entitlements.get(scope);
      if (reference && !intent && current?.reference !== reference) {
        throw fail("PAYMENT_INTENT_NOT_FOUND", "no prepared checkout intent matches this revocation.");
      }
      const ent = { plan: "COMMUNITY", via: `PAYSTACK:${verified.event}`, reference: reference || null, at: nowIso() };
      const previousEntitlement = current;
      if (intent) intent.status = "REVOKED";
      this.entitlements.set(scope, ent);
      try {
        this._persist();
      } catch (error) {
        if (previousEntitlement) this.entitlements.set(scope, previousEntitlement);
        else this.entitlements.delete(scope);
        if (intent) intent.status = "GRANTED";
        throw error;
      }
      this._audit("ENTITLEMENT_REVOKED", { tenantScope: scope, event: verified.event, reference });
      try { this.eventBus?.publish?.("entitlement.revoked", { tenantScope: scope }); } catch {}
      return { success: true, outcome: "REVOKE", entitlement: { ...ent } };
    }
    this._audit("PAYMENT_FAILED", { tenantScope: scope, event: verified.event, reference: mapping.reference });
    return { success: true, outcome: mapping.outcome, entitlement: this.entitlements.get(scope) || { plan: "COMMUNITY", via: "DEFAULT", at: null } };
    } catch (error) {
      if (markedEventId) this._processedEvents.delete(markedEventId);
      this._audit("PAYMENT_FAILED", { tenantScope: scope, event: verified?.event, reference: mapping?.reference, error: error.code || "WEBHOOK_HANDLING_FAILED", eventId: normalizedEventId || null });
      throw error;
    }
  }

  /**
   * Production webhook reconciliation. A valid signature is necessary but
   * not sufficient: before any entitlement mutation, re-query Paystack and
   * compare its server-authoritative transaction with the stored checkout.
   */
  async handleProviderWebhookAsync(args = {}) {
    this._assertHydrated();
    const scope = String(args.tenantScope || "default");
    const rawBody = String(args.rawBody || "");
    let event = args.event;
    if (!event) {
      try { event = JSON.parse(rawBody || "{}"); }
      catch { throw fail("PAYSTACK_EVENT_MALFORMED"); }
    }
    const cfg = this._config(scope);
    const secret = this._secretFor(scope);
    const provider = new PaystackProvider({ environment: cfg.environment, secretKey: secret, planMappings: cfg.planMappings, fetchImpl: this.fetchImpl });
    const eventId = String(args.eventId || "").trim();
    const verifiedEvent = provider.verifyWebhook({ rawBody, signature: args.signature || "", event, eventId });
    const mapping = provider.mapEventToEntitlement(verifiedEvent);
    if (String(verifiedEvent.event || "").toLowerCase() === "refund.processed") {
      // Preserve the established refund event contract (including entitlement
      // revocation), then reconcile any stored refund against Paystack's own
      // refund and original-transaction records before acknowledging.
      const result = await this.handleWebhookAsync({
        ...args, tenantScope: scope, rawBody, event, eventId
      });
      const reference = String(mapping.reference || "").trim();
      const refundReconciliation = reference
        ? await this.reconcileRefunds({
            tenantScope: scope, reference, actor: "provider:paystack:webhook"
          })
        : null;
      return { ...result, refundReconciliation };
    }
    if (mapping.outcome !== "GRANT") {
      return this.handleWebhookAsync({ ...args, tenantScope: scope, rawBody, event, eventId });
    }
    const reference = String(mapping.reference || "").trim();
    if (!reference) throw fail("PAYMENT_REFERENCE_REQUIRED");
    const intent = this._pending.get(reference);
    if (!intent || intent.tenantScope !== scope) throw fail("PAYMENT_INTENT_NOT_FOUND");
    if (!intent.providerContacted || !["INITIALIZED", "GRANTED"].includes(String(intent.status || ""))) {
      throw fail("PAYMENT_PROVIDER_INITIALIZATION_UNCONFIRMED");
    }
    const remote = await provider.verifyTransactionRemote({ reference });
    const tx = remote.transaction || {};
    if (String(tx.status || "").toLowerCase() !== "success") throw fail("PAYMENT_PROVIDER_STATUS_NOT_SUCCESS");
    if (String(tx.reference || "") !== reference) throw fail("PAYMENT_REFERENCE_MISMATCH");
    const expectedAmount = Number(intent.amountKobo);
    const actualAmount = Number(tx.amount);
    const webhookAmount = Number(verifiedEvent.data?.amount);
    if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0 || actualAmount !== expectedAmount || webhookAmount !== expectedAmount) {
      throw fail("PAYMENT_AMOUNT_MISMATCH");
    }
    const expectedCurrency = String(intent.currency || "NGN").toUpperCase();
    const actualCurrency = String(tx.currency || "").toUpperCase();
    const webhookCurrency = String(verifiedEvent.data?.currency || "").toUpperCase();
    if (actualCurrency !== expectedCurrency || webhookCurrency !== expectedCurrency) throw fail("PAYMENT_CURRENCY_MISMATCH");
    // Merchant/domain and customer identity are mandatory evidence. Missing
    // provider fields must fail closed just like explicit mismatches.
    const actualDomain = String(tx.domain || "").toLowerCase();
    const expectedDomain = String(intent.merchantDomain || "test").toLowerCase();
    if (!actualDomain || actualDomain !== expectedDomain) {
      throw fail("PAYMENT_MERCHANT_MISMATCH", "verified transaction merchant context is missing or does not match the issued intent.");
    }
    const verifiedEmail = String(tx.customer?.email || "").trim().toLowerCase();
    const expectedEmail = String(intent.email || "").trim().toLowerCase();
    if (!verifiedEmail || !expectedEmail || verifiedEmail !== expectedEmail) {
      throw fail("PAYMENT_CUSTOMER_MISMATCH", "verified transaction customer identity is missing or does not match the issued checkout.");
    }
    const result = await this.handleWebhookAsync({ ...args, tenantScope: scope, rawBody, event, eventId });
    const engagementReconciliation = await this.reconcilePendingEngagements({ tenantScope: scope, actor: "provider:paystack" });
    const engagementPending = this._pending.get(reference)?.engagementStatus === "PENDING_RETRY";
    return { ...result, engagementPending, engagementReconciliation };
  }

  async handleWebhookAsync(args = {}) {
    const snapshot = this.#snapshot();
    try {
      const result = this.handleWebhook(args);
      await this._persistAsync();
      return result;
    } catch (error) {
      this.#restore(snapshot);
      throw error;
    }
  }

  pendingEngagementProvisioning({ tenantScope = null, reference = null } = {}) {
    this._assertHydrated();
    const scopeFilter = tenantScope == null ? null : String(tenantScope || "default");
    const referenceFilter = reference == null ? null : String(reference || "").trim();
    return [...this._pending.values()]
      .filter((intent) =>
        intent?.status === "GRANTED" &&
        intent?.engagementStatus === "PENDING_RETRY" &&
        (scopeFilter == null || String(intent.tenantScope || "default") === scopeFilter) &&
        (referenceFilter == null || String(intent.reference || "") === referenceFilter)
      )
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
      .map((intent) => ({
        reference: String(intent.reference || ""),
        tenantScope: String(intent.tenantScope || "default"),
        caseId: intent.caseId || null,
        quoteReference: intent.quoteReference || null,
        quoteVersion: intent.quoteVersion || null,
        amountKobo: Number(intent.amountKobo || 0),
        currency: String(intent.currency || "NGN"),
        plan: intent.grantedPlan || null,
        status: intent.status,
        engagementStatus: intent.engagementStatus,
        createdAt: intent.createdAt || null,
        grantedAt: intent.grantedAt || null,
        errorCode: intent.engagementLastErrorCode || null
      }));
  }

  async reconcilePendingEngagements({ tenantScope = null, reference = null, actor = "system:payment-engagement-reconciler" } = {}) {
    this._assertHydrated();
    const pending = this.pendingEngagementProvisioning({ tenantScope, reference });
    if (!pending.length) return { success: true, attempted: 0, provisioned: 0, pending: 0, results: [] };
    if (typeof this.engagementOrchestrator?.provisionEngagement !== "function") {
      return {
        success: false, attempted: pending.length, provisioned: 0, pending: pending.length,
        results: pending.map((item) => ({ reference: item.reference, success: false, status: "PENDING_RETRY", errorCode: "ENGAGEMENT_ORCHESTRATOR_NOT_WIRED" }))
      };
    }
    const results = [];
    for (const item of pending) {
      const intent = this._pending.get(item.reference);
      try {
        if (!intent || intent.status !== "GRANTED" || String(intent.tenantScope || "default") !== item.tenantScope) {
          throw fail("PAYMENT_INTENT_TENANT_MISMATCH");
        }
        const existing = this.engagementOrchestrator.getEngagement?.(item.reference) || null;
        if (existing && (
          String(existing.tenantScope || "default") !== item.tenantScope ||
          String(existing.caseId ?? "") !== String(intent.caseId ?? "") ||
          String(existing.quoteVersion ?? "") !== String(intent.quoteVersion ?? "")
        )) throw fail("ENGAGEMENT_IDENTITY_MISMATCH");
        let provisioned;
        if (existing && ["PENDING_RETRY", "PROVISIONING"].includes(String(existing.status || ""))) {
          provisioned = await this.engagementOrchestrator.retryProvisionEngagement(item.reference);
        } else if (existing?.status === "PROVISIONED") {
          provisioned = { success: true, duplicate: true, engagement: existing };
        } else if (existing) {
          throw fail("ENGAGEMENT_STATE_NOT_RETRYABLE");
        } else {
          const currentEntitlement = this.entitlements.get(item.tenantScope);
          const plan = intent.grantedPlan || (currentEntitlement?.reference === item.reference ? currentEntitlement.plan : null);
          if (!plan) throw fail("ENGAGEMENT_PLAN_MISSING", "the original granted plan is unavailable; manual review is required.");
          provisioned = this.engagementOrchestrator.provisionEngagement({
            reference: item.reference, caseId: intent.caseId || null, tenantScope: item.tenantScope,
            quoteReference: intent.quoteReference || null, quoteVersion: intent.quoteVersion || null,
            amountKobo: intent.amountKobo, currency: intent.currency, plan, actor
          });
        }
        const engagement = provisioned?.engagement;
        if (!engagement || engagement.status !== "PROVISIONED") throw fail("ENGAGEMENT_PROVISIONING_INCOMPLETE");
        intent.engagementProvisioned = engagement.engagementId;
        intent.engagementDuplicate = Boolean(provisioned.duplicate);
        intent.engagementStatus = "PROVISIONED";
        delete intent.engagementLastErrorCode;
        results.push({ reference: item.reference, success: true, status: "PROVISIONED", engagementId: engagement.engagementId, duplicate: Boolean(provisioned.duplicate) });
        this._audit("ENGAGEMENT_RECONCILED", { tenantScope: item.tenantScope, reference: item.reference, actor });
      } catch (error) {
        intent.engagementStatus = "PENDING_RETRY";
        intent.engagementLastErrorCode = String(error?.code || "ENGAGEMENT_RECONCILIATION_FAILED").slice(0, 100);
        results.push({ reference: item.reference, success: false, status: "PENDING_RETRY", errorCode: intent.engagementLastErrorCode });
        this._audit("ENGAGEMENT_RECONCILIATION_FAILED", { tenantScope: item.tenantScope, reference: item.reference, actor, error: intent.engagementLastErrorCode });
      }
    }
    await this._persistAsync();
    const provisionedCount = results.filter((item) => item.success).length;
    const pendingCount = results.length - provisionedCount;
    this._audit("ENGAGEMENT_RECONCILIATION_COMPLETED", { tenantScope: tenantScope == null ? "ALL" : String(tenantScope), attempted: results.length, provisioned: provisionedCount, pending: pendingCount, actor });
    return { success: pendingCount === 0, attempted: results.length, provisioned: provisionedCount, pending: pendingCount, results };
  }

  /** Resolve webhook tenant from server-created checkout state, never query/body hints. */
  tenantScopeForReference(reference) {
    const ref = String(reference || "").trim();
    if (!ref) return null;
    const matches = new Set();
    const intent = this._pending.get(ref);
    if (intent?.tenantScope) matches.add(String(intent.tenantScope));
    for (const [scope, entitlement] of this.entitlements) {
      if (String(entitlement?.reference || "") === ref) matches.add(String(scope));
    }
    if (matches.size > 1) throw fail("PAYMENT_REFERENCE_TENANT_AMBIGUOUS");
    return matches.size === 1 ? [...matches][0] : null;
  }

  entitlementFor(tenantScope = "default") {
    if (tenantScope && typeof tenantScope === "object") {
      tenantScope = tenantScope.tenantScope || tenantScope.tenant || "default";
    }
    const scope = String(tenantScope || "default");
    return this.entitlements.get(scope) || { plan: "COMMUNITY", via: "DEFAULT", at: null };
  }
}

export default PaymentService;
