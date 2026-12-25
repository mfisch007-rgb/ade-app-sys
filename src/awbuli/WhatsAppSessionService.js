import crypto from "node:crypto";
import { assertWhatsAppSessionAdapter } from "./WhatsAppSessionAdapter.js";

const SESSIONS_SECTION = "whatsappSessions";
export const WHATSAPP_CONNECTIONS = Object.freeze({
  MOBILE: "MOBILE",
  BUSINESS_API: "BUSINESS_API"
});
const RANK = Object.freeze({
  "PAIRING REQUIRED": 0,
  VERIFYING: 1,
  CONNECTED: 2,
  "INBOUND TEST PASSED": 3,
  "OUTBOUND TEST PASSED": 4,
  LIVE: 5
});
const DELIVERED_STATES = new Set(["DELIVERED", "READ"]);

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) throw fail("NUMBER_INVALID");
  return `+${digits}`;
}

function maskNumber(value) {
  let e164;
  try { e164 = normalizeNumber(value); } catch { return null; }
  const digits = e164.replace(/\D/g, "");
  return `+${digits.slice(0, 3)}…${digits.slice(-4)}`;
}

function fingerprintNumber(value) {
  let e164;
  try { e164 = normalizeNumber(value); } catch { return null; }
  return `wafp-${crypto.createHash("sha256").update(`ADE_WHATSAPP::${e164}`).digest("hex").slice(0, 24)}`;
}

function fingerprintRef(value) {
  return `waref-${crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24)}`;
}

function slice(value, limit = 300) {
  return value ? String(value).slice(0, limit) : null;
}

function newTests() {
  return {
    inbound: { passed: false, at: null },
    outbound: { passed: false, at: null }
  };
}

export class WhatsAppSessionService {
  constructor({
    store = null,
    eventBus = null,
    numberRegistry = null,
    transports = null,
    messaging = null,
    adapter = null,
    resolveAdapter = null,
    publisher = null,
    providerGate = null,
    providerGateId = "AWBULI_WHATSAPP",
    entitlements = null,
    ensureProviderGate = null,
    env = process.env,
    deliveryPollMs = 15000,
    deliveryPollIntervalMs = 400,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    this.store = store;
    this.eventBus = eventBus;
    this.numberRegistry = numberRegistry;
    this.transports = transports;
    this.messaging = messaging;
    this.adapter = adapter ? assertWhatsAppSessionAdapter(adapter) : null;
    this.resolveAdapter = resolveAdapter;
    this.publisher = publisher;
    this.providerGate = providerGate;
    this.providerGateId = String(providerGateId || "AWBULI_WHATSAPP");
    this.entitlements = entitlements;
    this.ensureProviderGate = typeof ensureProviderGate === "function" ? ensureProviderGate : null;
    this.env = env;
    this.deliveryPollMs = Math.max(0, Number(deliveryPollMs) || 0);
    this.deliveryPollIntervalMs = Math.max(50, Number(deliveryPollIntervalMs) || 400);
    this.sleep = sleep;
    this.sessions = new Map();
    this.pairingSecrets = new Map();
    this.pairingHints = new Map();
    this.adapterPromise = null;
    this.reattached = false;
    this._hydrate();
  }

  _hydrate() {
    try {
      const saved = this.store?.readSection?.(SESSIONS_SECTION);
      const rows = Array.isArray(saved) ? saved : saved && typeof saved === "object" ? Object.values(saved) : [];
      for (const row of rows) {
        if (!row?.id) continue;
        this.sessions.set(row.id, {
          ...row,
          tests: { ...newTests(), ...(row.tests || {}) },
          stateHistory: Array.isArray(row.stateHistory) ? row.stateHistory : []
        });
      }
    } catch {}
  }

  _persist() {
    try {
      this.store?.writeSection?.(SESSIONS_SECTION, Object.fromEntries(this.sessions));
    } catch {}
  }

  _audit(action, fields = {}) {
    try {
      this.eventBus?.publish?.("audit.log.created", {
        category: "AWBULI_WHATSAPP_SESSION",
        action,
        at: nowIso(),
        ...fields
      });
    } catch {}
  }

  async _getAdapter() {
    if (this.adapter) {
      const adapter = assertWhatsAppSessionAdapter(this.adapter);
      await this._reattachStoredSessions(adapter);
      return adapter;
    }
    if (!this.adapterPromise) {
      const resolver = typeof this.resolveAdapter === "function"
        ? this.resolveAdapter({ env: this.env })
        : Promise.resolve(null);
      this.adapterPromise = Promise.resolve(resolver);
    }
    const adapter = assertWhatsAppSessionAdapter(await this.adapterPromise);
    await this._reattachStoredSessions(adapter);
    return adapter;
  }

  async _reattachStoredSessions(adapter) {
    if (this.reattached) return;
    this.reattached = true;
    for (const session of this.sessions.values()) {
      if (!session.transportId) continue;
      if (!["CONNECTED", "INBOUND TEST PASSED", "OUTBOUND TEST PASSED", "LIVE"].includes(session.state)) continue;
      try {
        this._registerTransport(adapter, session, { actor: "SYSTEM" });
      } catch {}
    }
  }

  _session(sessionId) {
    const session = this.sessions.get(String(sessionId || ""));
    if (!session) throw fail("SESSION_NOT_FOUND", String(sessionId));
    return session;
  }

  _transition(session, to, { actor = "SYSTEM", reason = "", extra = {} } = {}) {
    const at = nowIso();
    session.state = to;
    session.updatedAt = at;
    session.stateHistory = [...(session.stateHistory || []), {
      to,
      actor: slice(actor, 120) || "SYSTEM",
      reason: slice(reason, 500) || "",
      at
    }].slice(-50);
    Object.assign(session, extra || {});
    this._persist();
    return session;
  }

  _providerGateState(session) {
    if (!this.providerGate?.get) {
      return { state: "NOT_CONFIGURED", allowed: false, reason: "PROVIDER_GATE_UNAVAILABLE" };
    }
    let gate = null;
    try {
      gate = this.providerGate.get(this.providerGateId, { tenantScope: session.tenantScope });
    } catch {}
    if (!gate) return { state: "NOT_REGISTERED", allowed: false, reason: "PROVIDER_GATE_NOT_REGISTERED" };
    const allowed = gate.state === "ENABLED";
    return {
      state: gate.state || "UNKNOWN",
      allowed,
      reason: allowed ? null : "PROVIDER_GATE_NOT_ENABLED"
    };
  }

  async _ensureProviderActivation({ tenantScope = "default", accountId = null } = {}) {
    if (!this.ensureProviderGate) return null;
    try {
      return await this.ensureProviderGate({ tenantScope, accountId });
    } catch (error) {
      return {
        success: false,
        status: "FAILED — ACTION AVAILABLE",
        reason: error?.code || "PROVIDER_ACTIVATION_FAILED"
      };
    }
  }

  async _entitlement({ tenantScope = "default", accountId = null } = {}) {
    if (!this.entitlements?.check) {
      throw fail("NOT_ENTITLED", "ENTITLEMENT_AUTHORITY_UNAVAILABLE");
    }
    let result;
    try {
      result = await this.entitlements.check({ tenantScope, accountId, capability: "AWBULI_WHATSAPP" });
    } catch (error) {
      throw fail("NOT_ENTITLED", error?.code || error?.message || "ENTITLEMENT_CHECK_FAILED");
    }
    if (result?.allowed !== true) {
      throw fail("NOT_ENTITLED", result?.reason || "messaging is not entitled for this tenant");
    }
    return {
      allowed: true,
      source: result?.source || "EXISTING_AUTHORIZATION",
      tier: result?.tier || null,
      baseTier: result?.baseTier || null,
      grantId: result?.grantId || null,
      note: result?.note || null
    };
  }

  _assertTenant(session, tenantScope) {
    const scope = String(tenantScope || "").trim();
    if (!scope) return session;
    if (session.tenantScope !== scope) throw fail("SESSION_NOT_FOUND", session.id);
    return session;
  }

  _view(session, { health = null, includePairing = false } = {}) {
    const secret = includePairing ? this.pairingSecrets.get(session.id) || null : null;
    const pairing = secret
      ? { method: session.method, code: secret.code || null, qr: secret.qr || null, expiresAt: session.expiresAt || null }
      : (session.pairing ? { ...session.pairing } : null);
    return {
      id: session.id,
      numberId: session.numberId,
      tenantScope: session.tenantScope,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      method: session.method,
      state: session.state,
      publication: session.publication,
      maskedNumber: session.linkedNumberMasked || null,
      pairing,
      pairingAvailable: Boolean(secret),
      transportId: session.transportId || null,
      transportRegistered: session.transportRegistered === true,
      verifiedAt: session.verifiedAt || null,
      linkedAt: session.linkedAt || null,
      tests: {
        inbound: { ...(session.tests?.inbound || { passed: false }) },
        outbound: { ...(session.tests?.outbound || { passed: false }) }
      },
      health: health || session.lastHealth || null,
      entitlement: session.entitlement || null,
      providerGate: this._providerGateState(session),
      lastError: session.lastError || null,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt
    };
  }

  list({ tenantScope = null } = {}) {
    const out = [];
    for (const session of this.sessions.values()) {
      if (tenantScope && session.tenantScope !== String(tenantScope)) continue;
      out.push(this._view(session));
    }
    return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  get(sessionId, { tenantScope = null } = {}) {
    return this._view(this._assertTenant(this._session(sessionId), tenantScope));
  }

  getPublished() {
    for (const session of this.sessions.values()) {
      if (session.publication === "PUBLISHED") return this._view(session);
    }
    return null;
  }

  async status(sessionId, { tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    let health = null;
    try {
      const adapter = await this._getAdapter();
      health = await this._healthResult(adapter, session);
      session.lastHealth = health;
      if (health.error && health.state === "ERROR") session.lastError = health.error;
      this._persist();
    } catch (error) {
      health = {
        state: "ADAPTER_UNAVAILABLE",
        linked: false,
        checkedAt: nowIso(),
        error: error?.code || "WHATSAPP_ADAPTER_NOT_AVAILABLE"
      };
    }
    return this._view(session, { health });
  }

  async _healthResult(adapter, session) {
    try {
      const raw = await adapter.health({
        sessionId: session.id,
        sessionRef: session.sessionFingerprint || null,
        connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE
      });
      const state = String(raw?.state || "UNKNOWN").toUpperCase().slice(0, 80);
      return {
        state,
        linked: raw?.linked === true,
        checkedAt: nowIso(),
        error: raw?.error ? slice(raw.error, 200) : null
      };
    } catch (error) {
      return {
        state: "ERROR",
        linked: false,
        checkedAt: nowIso(),
        error: error?.code || "HEALTH_CHECK_FAILED"
      };
    }
  }

  async create({
    numberId = null,
    tenantScope = "default",
    method = "QR",
    phoneNumber = null,
    connection = null,
    actor = "SYSTEM",
    accountId = null
  } = {}) {
    const adapter = await this._getAdapter();
    const selection = !connection && typeof adapter?.selectProvider === "function" ? await adapter.selectProvider() : null;
    if (selection && !selection.connection) throw fail("WHATSAPP_PROVIDER_UNAVAILABLE", selection.nextAction);
    const selectedConnection = connection || selection?.connection || adapter?.selectionDiagnostics?.().connection || WHATSAPP_CONNECTIONS.MOBILE;
    const normalizedConnection = String(selectedConnection).trim().toUpperCase();
    if (!Object.values(WHATSAPP_CONNECTIONS).includes(normalizedConnection)) {
      throw fail("CONNECTION_METHOD_INVALID", normalizedConnection);
    }
    const scope = String(tenantScope || "default").slice(0, 80);
    const number = this.numberRegistry?.get?.(String(numberId || ""));
    if (!number) throw fail("NUMBER_NOT_FOUND", String(numberId));
    if (number.tenantScope !== scope) throw fail("NUMBER_TENANT_MISMATCH");
    if (number.state === "DISABLED") throw fail("NUMBER_DISABLED");
    if (!number.verification) throw fail("NUMBER_NOT_VERIFIED", "verify sender metadata before pairing");
    await this._ensureProviderActivation({ tenantScope: scope, accountId });

    let pairingMethod;
    let phoneHint = null;
    if (normalizedConnection === WHATSAPP_CONNECTIONS.BUSINESS_API) {
      const requested = String(method || "").trim().toUpperCase();
      if (requested && !["QR", "PHONE_NUMBER", "BUSINESS_API", "PROVIDER"].includes(requested)) {
        throw fail("PAIRING_METHOD_INVALID", requested);
      }
      pairingMethod = "BUSINESS_API";
    } else {
      pairingMethod = ["QR", "QR_CODE"].includes(String(method || "").toUpperCase())
        ? "QR"
        : ["PHONE", "PHONE_NUMBER", "CODE", "PAIRING_CODE"].includes(String(method || "").toUpperCase())
          ? "PHONE_NUMBER"
          : null;
      if (!pairingMethod) throw fail("PAIRING_METHOD_INVALID");
      if (pairingMethod === "PHONE_NUMBER") {
        if (!phoneNumber) throw fail("PAIRING_PHONE_REQUIRED", "the Linked Devices phone number is required for a pairing code");
        phoneHint = normalizeNumber(phoneNumber);
      }
    }
    const entitlement = await this._entitlement({ tenantScope: scope, accountId });

    const id = `WAS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const correlationId = crypto.randomUUID();
    const started = await adapter.startPairing({
      sessionId: id,
      numberId: number.id,
      tenantScope: scope,
      connection: normalizedConnection,
      method: pairingMethod,
      phoneNumber: phoneHint,
      correlationId
    });
    if (!started || started.started !== true) throw fail("PAIRING_NOT_STARTED");
    const code = pairingMethod === "PHONE_NUMBER" ? slice(started.code, 40) : null;
    const qr = pairingMethod === "QR" ? slice(started.qr, 20000) : null;
    if (pairingMethod === "PHONE_NUMBER") {
      if (!code || code.replace(/\D/g, "") === phoneHint.replace(/\D/g, "")) {
        throw fail("PAIRING_CODE_INVALID", "the adapter must return the real WhatsApp pairing code, not the phone number");
      }
    }
    if (pairingMethod === "QR" && !qr) throw fail("PAIRING_QR_INVALID", "the adapter must return a real pairing QR payload");
    if (pairingMethod === "BUSINESS_API" && !started.linked) {
      throw fail("PROVIDER_AUTH_NOT_CONFIRMED", "the provider did not confirm the business number during pairing");
    }

    const at = nowIso();
    const session = {
      id,
      numberId: number.id,
      tenantScope: scope,
      connection: normalizedConnection,
      method: pairingMethod,
      state: "PAIRING REQUIRED",
      publication: "HIDDEN",
      pairingRef: slice(started.pairingRef, 200) || crypto.randomUUID(),
      correlationId,
      expiresAt: started.expiresAt ? slice(started.expiresAt, 40) : null,
      businessPhoneNumberId: started.businessPhoneNumberId ? slice(started.businessPhoneNumberId, 120) : null,
      businessAccountId: started.businessAccountId ? slice(started.businessAccountId, 120) : null,
      pairing: {
        method: pairingMethod,
        expiresAt: started.expiresAt ? slice(started.expiresAt, 40) : null,
        hasCode: Boolean(code),
        hasQr: Boolean(qr)
      },
      sessionFingerprint: null,
      deviceFingerprint: null,
      linkedFingerprint: null,
      linkedNumberMasked: null,
      transportId: null,
      transportRegistered: false,
      tests: newTests(),
      entitlement,
      lastHealth: null,
      lastError: null,
      createdAt: at,
      updatedAt: at,
      stateHistory: [{ to: "PAIRING REQUIRED", actor: slice(actor, 120) || "SYSTEM", reason: "session created", at }]
    };
    this.sessions.set(id, session);
    if (phoneHint) this.pairingHints.set(id, phoneHint);
    if (code || qr) this.pairingSecrets.set(id, { code, qr });
    this._audit("WHATSAPP_PAIRING_STARTED", {
      sessionId: id,
      numberId: number.id,
      tenantScope: scope,
      connection: normalizedConnection,
      method: pairingMethod,
      actor: slice(actor, 120)
    });

    if (pairingMethod === "BUSINESS_API" && started.linked) {
      this._transition(session, "VERIFYING", {
        actor,
        reason: "business provider credentials verified through the authorized adapter"
      });
      const completed = await this._completeLink(adapter, session, started, { actor });
      return { success: true, session: completed.session, pairing: null };
    }

    this._transition(session, "VERIFYING", {
      actor,
      reason: `${pairingMethod} pairing requested through the authorized adapter`
    });
    return {
      success: true,
      session: this._view(session, { includePairing: true }),
      pairing: {
        method: pairingMethod,
        code,
        qr,
        expiresAt: session.expiresAt,
        note: "Pairing is not complete until the authorized adapter confirms a linked device."
      }
    };
  }

  async refreshPairing(sessionId, { actor = "SYSTEM", tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (session.connection === WHATSAPP_CONNECTIONS.BUSINESS_API) {
      throw fail("PAIRING_REFRESH_NOT_APPLICABLE", "business provider sessions do not use QR or pairing codes");
    }
    if (!["PAIRING REQUIRED", "VERIFYING", "EXPIRED"].includes(session.state)) {
      throw fail("SESSION_NOT_PAIRING", session.state);
    }
    const adapter = await this._getAdapter();
    const started = await adapter.startPairing({
      sessionId: session.id,
      numberId: session.numberId,
      tenantScope: session.tenantScope,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      method: session.method,
      phoneNumber: this.pairingHints.get(session.id) || null,
      correlationId: session.correlationId,
      refresh: true
    });
    if (!started || started.started !== true) throw fail("PAIRING_NOT_STARTED");
    const code = session.method === "PHONE_NUMBER" ? slice(started.code, 40) : null;
    const qr = session.method === "QR" ? slice(started.qr, 20000) : null;
    if (session.method === "PHONE_NUMBER" && !code) throw fail("PAIRING_CODE_INVALID");
    if (session.method === "QR" && !qr) throw fail("PAIRING_QR_INVALID");
    session.expiresAt = started.expiresAt ? slice(started.expiresAt, 40) : null;
    session.pairing = {
      ...(session.pairing || {}),
      method: session.method,
      expiresAt: session.expiresAt,
      hasCode: Boolean(code),
      hasQr: Boolean(qr)
    };
    this.pairingSecrets.set(session.id, { code, qr });
    if (session.state !== "VERIFYING") {
      this._transition(session, "VERIFYING", {
        actor,
        reason: `${session.method} pairing refreshed through the authorized adapter`
      });
    } else {
      session.updatedAt = nowIso();
      this._persist();
    }
    this._audit("WHATSAPP_PAIRING_REFRESHED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      method: session.method,
      actor: slice(actor, 120)
    });
    return {
      success: true,
      session: this._view(session, { includePairing: true }),
      pairing: { method: session.method, code, qr, expiresAt: session.expiresAt }
    };
  }

  pairing(sessionId, { tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (session.connection === WHATSAPP_CONNECTIONS.BUSINESS_API) return null;
    if (!["PAIRING REQUIRED", "VERIFYING"].includes(session.state)) return null;
    return this._view(session, { includePairing: true }).pairing;
  }

  async verify(sessionId, { actor = "SYSTEM", tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    const adapter = await this._getAdapter();
    const linked = await adapter.getSession({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      pairingRef: session.pairingRef,
      correlationId: session.correlationId
    });
    if (!linked?.linked) {
      const health = await this._healthResult(adapter, session);
      session.lastHealth = health;
      this._persist();
      return { success: false, state: session.state, health, message: "No linked device confirmed by the adapter." };
    }
    if (session.state === "VERIFYING") return this._completeLink(adapter, session, linked, { actor });
    return { success: true, session: this._view(session, { health: session.lastHealth }) };
  }

  async confirmPairing(sessionId, { actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (session.state !== "VERIFYING") throw fail("SESSION_NOT_PAIRING", session.state);
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    const adapter = await this._getAdapter();
    const linked = await adapter.confirmPairing({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      pairingRef: session.pairingRef,
      correlationId: session.correlationId,
      method: session.method
    });
    if (!linked?.linked) throw fail("PAIRING_NOT_CONFIRMED", "the adapter did not confirm a linked device");
    return this._completeLink(adapter, session, linked, { actor });
  }

  async _completeLink(adapter, session, linked, { actor = "SYSTEM" } = {}) {
    let linkedNumber;
    try {
      linkedNumber = normalizeNumber(linked.number || linked.linkedNumber || linked.phoneNumber);
    } catch {
      throw fail("LINKED_NUMBER_INVALID", "the adapter must report the linked WhatsApp number");
    }
    if (typeof this.numberRegistry?.matchesNumber === "function" && !this.numberRegistry.matchesNumber(session.numberId, linkedNumber)) {
      throw fail("LINKED_NUMBER_MISMATCH", "the adapter-confirmed number does not match the registered sender line");
    }
    const linkedFingerprint = fingerprintNumber(linkedNumber);
    if (session.publication === "PUBLISHED" && session.linkedFingerprint && linkedFingerprint !== session.linkedFingerprint) {
      throw fail("LINKED_NUMBER_CHANGED", "re-publish the number after confirming the changed linked device");
    }
    session.linkedFingerprint = linkedFingerprint;
    session.linkedNumberMasked = maskNumber(linkedNumber);
    session.sessionFingerprint = fingerprintRef(linked.sessionRef || linked.sessionId || session.id);
    session.deviceFingerprint = fingerprintRef(linked.deviceRef || linked.deviceId || session.id);
    session.lastHealth = {
      state: "CONNECTED",
      linked: true,
      checkedAt: nowIso(),
      error: null
    };
    session.lastError = null;
    const transportId = this._registerTransport(adapter, session, { actor });
    const activation = await this.messaging?.activate?.(session.numberId, {
      actor,
      reason: "WHATSAPP_LINKED_DEVICE_CONFIRMED"
    });
    if (activation && activation.success === false) {
      throw fail("NUMBER_ACTIVATION_BLOCKED", activation.error || activation.reason || "TRANSPORT_UNAVAILABLE");
    }
    this.pairingSecrets.delete(session.id);
    this.pairingHints.delete(session.id);
    this._transition(session, "CONNECTED", {
      actor,
      reason: "authorized WhatsApp Linked Devices session verified",
      extra: {
        transportId,
        transportRegistered: true,
        verifiedAt: nowIso(),
        linkedAt: nowIso(),
        pairing: { ...(session.pairing || {}), hasCode: false, hasQr: false }
      }
    });
    this._audit("WHATSAPP_SESSION_CONNECTED", {
      sessionId: session.id,
      numberId: session.numberId,
      tenantScope: session.tenantScope,
      transportId,
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session) };
  }

  _registerTransport(adapter, session, { actor = "SYSTEM" } = {}) {
    if (!this.transports?.register) throw fail("TRANSPORT_REGISTRY_UNAVAILABLE");
    const transportId = session.transportId || `WA-SESSION-${session.id}`;
    const existing = this.transports.list?.({ tenantScope: session.tenantScope }) || [];
    const handle = {
      sendText: (input) =>
        adapter.sendText({
          ...(input || {}),
          sessionId: session.id,
          connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE
        }),
      health: () =>
        adapter.health({
          sessionId: session.id,
          connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE
        })
    };
    if (!existing.some((row) => row.id === transportId)) {
      this.transports.register({
        id: transportId,
        provider: "AWBULI",
        tenantScope: session.tenantScope,
        kind: "FIRST_PARTY_SESSION",
        state: session.state === "LIVE" ? "ACTIVE" : "CONNECTED",
        authorized: true,
        handle,
        capabilities: ["INBOUND", "OUTBOUND"],
        webhook: true,
        authorizationRef: session.sessionFingerprint || session.id,
        actor
      });
    } else {
      this.transports.markState?.(transportId, session.state === "LIVE" ? "ACTIVE" : "CONNECTED", {
        actor,
        reason: "session reattached"
      });
    }
    session.transportId = transportId;
    session.transportRegistered = true;
    this._persist();
    return transportId;
  }

  async verifyInboundTest(sessionId, { actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!RANK[session.state] || RANK[session.state] < RANK.CONNECTED) {
      throw fail("SESSION_NOT_CONNECTED", session.state);
    }
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    const adapter = await this._getAdapter();
    const correlationId = session.testCorrelationId || crypto.randomUUID();
    session.testCorrelationId = correlationId;
    const evidence = await adapter.verifyInboundTest({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      tenantScope: session.tenantScope,
      expectedFingerprint: session.linkedFingerprint,
      correlationId
    });
    if (!evidence?.verified || !evidence.messageId || !evidence.text) {
      throw fail("INBOUND_TEST_NOT_VERIFIED", "the adapter did not return a real inbound test message");
    }
    if (!String(evidence.text).includes(correlationId)) {
      throw fail("INBOUND_TEST_CORRELATION_MISMATCH");
    }
    if (fingerprintNumber(evidence.to) !== session.linkedFingerprint) {
      throw fail("INBOUND_TEST_RECIPIENT_MISMATCH");
    }
    const routed = await this.messaging?.ingest?.({
      transportId: session.transportId,
      tenantScope: session.tenantScope,
      from: evidence.from,
      to: evidence.to,
      text: evidence.text,
      messageId: evidence.messageId,
      senderName: evidence.senderName,
      organization: evidence.organization,
      occurredAt: evidence.occurredAt || nowIso()
    });
    if (!routed?.success || routed.routed !== true) {
      throw fail("INBOUND_TEST_NOT_ROUTED", routed?.reason || "AWBULI pipeline did not route the test message");
    }
    session.tests.inbound = {
      passed: true,
      at: nowIso(),
      correlationId,
      messageId: slice(evidence.messageId, 200),
      caseId: routed.caseId || null,
      eventId: routed.eventId || null
    };
    if (RANK[session.state] < RANK["INBOUND TEST PASSED"]) {
      this._transition(session, "INBOUND TEST PASSED", {
        actor,
        reason: "real inbound message routed through AWBULI"
      });
    } else {
      this._persist();
    }
    this._audit("WHATSAPP_INBOUND_TEST_PASSED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      messageId: slice(evidence.messageId, 200),
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session), routing: routed };
  }

  async prepareInboundTest(sessionId, { actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!RANK[session.state] || RANK[session.state] < RANK.CONNECTED) {
      throw fail("SESSION_NOT_CONNECTED", session.state);
    }
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    const adapter = await this._getAdapter();
    if (typeof adapter.prepareInboundTest !== "function") {
      return { success: false, reason: "PREPARE_NOT_SUPPORTED", note: "Send the test message from the linked phone manually." };
    }
    const correlationId = crypto.randomUUID();
    session.testCorrelationId = correlationId;
    const prepared = await adapter.prepareInboundTest({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      tenantScope: session.tenantScope,
      correlationId
    });
    if (!prepared || prepared.ready !== true) {
      throw fail("INBOUND_TEST_NOT_PREPARED", prepared?.reason || "adapter did not prepare the inbound test");
    }
    this._persist();
    return {
      success: true,
      correlationId,
      instructions: prepared.instructions || null,
      alternatePhone: prepared.alternatePhone || null
    };
  }

  async _awaitDelivery(adapter, session, sent) {
    if (typeof adapter.deliveryStatus !== "function" || !sent?.providerMessageId) return sent;
    const current = String(sent?.ack?.state || sent?.delivery?.state || "").toUpperCase();
    if (DELIVERED_STATES.has(current) || this.deliveryPollMs <= 0) return sent;
    const deadline = Date.now() + this.deliveryPollMs;
    let latest = sent;
    while (Date.now() < deadline) {
      await this.sleep(this.deliveryPollIntervalMs);
      const receipt = await adapter.deliveryStatus({
        sessionId: session.id,
        connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
        providerMessageId: sent.providerMessageId
      });
      const state = String(receipt?.state || "").toUpperCase();
      if (!state) continue;
      latest = {
        ...sent,
        ack: { state, at: receipt.at || nowIso() },
        delivery: { state, at: receipt.at || nowIso() }
      };
      if (DELIVERED_STATES.has(state)) return latest;
      if (["FAILED", "UNDELIVERABLE", "ERROR"].includes(state)) return latest;
    }
    return latest;
  }

  async sendOutboundTest(sessionId, { to = null, actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!RANK[session.state] || RANK[session.state] < RANK.CONNECTED) {
      throw fail("SESSION_NOT_CONNECTED", session.state);
    }
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    const recipient = normalizeNumber(to);
    const adapter = await this._getAdapter();
    const correlationId = crypto.randomUUID();
    const text = `ADE AWBULI connectivity test ${correlationId}`;
    const accepted = await adapter.sendText({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      tenantScope: session.tenantScope,
      to: recipient,
      text,
      correlationId,
      purpose: "CONNECTIVITY_TEST"
    });
    const sent = await this._awaitDelivery(adapter, session, accepted);
    const ackState = String(sent?.ack?.state || sent?.delivery?.state || "").toUpperCase();
    if (!sent?.providerMessageId || !DELIVERED_STATES.has(ackState)) {
      return {
        success: false,
        state: session.state,
        reason: "OUTBOUND_TEST_NOT_DELIVERED",
        message: "The adapter did not prove delivery; SENT/ACCEPTED is not sufficient.",
        providerMessageId: sent?.providerMessageId ? slice(sent.providerMessageId, 200) : null,
        ackState: ackState || "MISSING"
      };
    }
    session.tests.outbound = {
      passed: true,
      at: nowIso(),
      correlationId,
      providerMessageId: slice(sent.providerMessageId, 200),
      ackState,
      deliveredAt: sent.ack?.at || sent.delivery?.at || nowIso()
    };
    if (RANK[session.state] < RANK["OUTBOUND TEST PASSED"]) {
      this._transition(session, "OUTBOUND TEST PASSED", {
        actor,
        reason: "real outbound message acknowledged by provider"
      });
    } else {
      this._persist();
    }
    this._audit("WHATSAPP_OUTBOUND_TEST_PASSED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      providerMessageId: slice(sent.providerMessageId, 200),
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session) };
  }

  async goLive(sessionId, { actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!session.tests?.inbound?.passed || !session.tests?.outbound?.passed) {
      throw fail("TESTS_NOT_PASSED", "genuine inbound and outbound tests must both pass first");
    }
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    await this._ensureProviderActivation({ tenantScope: session.tenantScope, accountId });
    const gate = this._providerGateState(session);
    if (!gate.allowed) throw fail(gate.reason || "PROVIDER_GATE_NOT_ENABLED");
    const adapter = await this._getAdapter();
    const health = await this._healthResult(adapter, session);
    session.lastHealth = health;
    if (!health.linked) {
      this._persist();
      throw fail("SESSION_NOT_LINKED", health.error || "adapter health did not confirm the linked device");
    }
    const number = this.numberRegistry?.get?.(session.numberId);
    if (!number || number.state !== "ENABLED" || number.activation?.state !== "ACTIVE") {
      throw fail("NUMBER_NOT_ACTIVE", "the sender identity is not active on the authorized transport");
    }
    this._transition(session, "LIVE", {
      actor,
      reason: "linked session with verified inbound and outbound delivery",
      extra: { lastHealth: health }
    });
    this._registerTransport(adapter, session, { actor });
    this._audit("WHATSAPP_SESSION_LIVE", {
      sessionId: session.id,
      numberId: session.numberId,
      tenantScope: session.tenantScope,
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session, { health }) };
  }

  async send(sessionId, { to = null, text = "", actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (session.state !== "LIVE") throw fail("SESSION_NOT_LIVE", session.state);
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    const recipient = normalizeNumber(to);
    const body = String(text || "").trim();
    if (!body) throw fail("MESSAGE_REQUIRED");
    const adapter = await this._getAdapter();
    const correlationId = crypto.randomUUID();
    const sent = await adapter.sendText({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      tenantScope: session.tenantScope,
      to: recipient,
      text: body,
      correlationId,
      purpose: "BUSINESS_MESSAGE"
    });
    if (!sent?.providerMessageId) throw fail("OUTBOUND_NOT_ACCEPTED", "no provider message identifier returned");
    this._audit("WHATSAPP_BUSINESS_MESSAGE_SENT_TO_PROVIDER", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      correlationId,
      providerMessageId: slice(sent.providerMessageId, 200),
      toFingerprint: fingerprintNumber(recipient),
      actor: slice(actor, 120)
    });
    return {
      success: true,
      correlationId,
      providerMessageId: slice(sent.providerMessageId, 200),
      deliveryClaimed: false,
      note: "Provider accepted the message; delivery receipts remain provider-owned evidence."
    };
  }

  async setPublication(sessionId, { state = "HIDDEN", actor = "SYSTEM", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    const next = String(state || "").toUpperCase();
    if (!["PUBLISHED", "HIDDEN"].includes(next)) throw fail("PUBLICATION_STATE_INVALID", next);
    if (!this.publisher?.publish || !this.publisher?.hide) {
      throw fail("PUBLICATION_ADAPTER_UNAVAILABLE");
    }
    if (next === "PUBLISHED") {
      if (session.state !== "LIVE") throw fail("SESSION_NOT_LIVE", "only a LIVE session can be published");
      await this._entitlement({ tenantScope: session.tenantScope, accountId });
      const adapter = await this._getAdapter();
      const linked = await adapter.getSession({
        sessionId: session.id,
        connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE
      });
      let number;
      try { number = normalizeNumber(linked?.number || linked?.linkedNumber || linked?.phoneNumber); } catch {}
      if (!number || fingerprintNumber(number) !== session.linkedFingerprint) {
        throw fail("LINKED_NUMBER_UNAVAILABLE", "the adapter could not re-confirm the linked number");
      }
      const published = await this.publisher.publish({
        sessionId: session.id,
        number,
        tenantScope: session.tenantScope,
        actor
      });
      if (published === false) throw fail("PUBLICATION_FAILED");
    } else {
      await this.publisher.hide({ sessionId: session.id, actor });
    }
    session.publication = next;
    session.updatedAt = nowIso();
    this._persist();
    this._audit(`WHATSAPP_PUBLICATION_${next}`, {
      sessionId: session.id,
      numberId: session.numberId,
      tenantScope: session.tenantScope,
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session) };
  }

  async configurationStatus() {
    const adapter = await this._getAdapter();
    const adapters = adapter?.configurationStatus?.() || null;
    const selection = typeof adapter?.selectProvider === "function"
      ? await adapter.selectProvider()
      : typeof adapter?.selectionDiagnostics === "function" ? adapter.selectionDiagnostics() : null;
    return {
      adapters,
      selection,
      mode: selection?.mode || "EXPLICIT_PROVIDER_SELECTION",
      selectedProvider: selection?.selectedProvider || null,
      fallbackAvailable: selection?.fallbackAvailable === true,
      nextAction: selection?.nextAction || "SELECT_PROVIDER_EXPLICITLY",
      missingConfigKeys: Array.isArray(selection?.missingConfigKeys) ? selection.missingConfigKeys : [],
      requiresPersistentWorker: selection?.requiresPersistentWorker === true,
      activeSessions: this.sessions.size,
      published: this.getPublished() ? true : false
    };
  }

  async providerChallenge({ mode = "", token = "", challenge = "" } = {}) {
    const adapter = await this._getAdapter();
    if (typeof adapter.verifyChallenge !== "function") {
      return { verified: false, reason: "WEBHOOK_CHALLENGE_NOT_SUPPORTED" };
    }
    return adapter.verifyChallenge({ mode, token, challenge });
  }

  async handleProviderWebhook({ rawBody = null, headers = {}, body = null, sessionId = null } = {}) {
    if (!Buffer.isBuffer(rawBody) && typeof rawBody !== "string") {
      throw fail("WEBHOOK_BODY_REQUIRED");
    }
    const adapter = await this._getAdapter();
    if (typeof adapter.receiveWebhook !== "function") {
      throw fail("WEBHOOK_NOT_SUPPORTED", "the configured adapter cannot verify provider webhooks");
    }
    const verified = await adapter.receiveWebhook({ rawBody, headers, body });
    if (!verified?.verified) throw fail("WEBHOOK_NOT_VERIFIED", verified?.reason || "signature verification failed");

    let session = null;
    if (sessionId) {
      session = this._session(sessionId);
    } else {
      const phoneNumberId = verified.phoneNumberId || null;
      session = [...this.sessions.values()].find(
        (candidate) =>
          (candidate.connection || WHATSAPP_CONNECTIONS.MOBILE) === WHATSAPP_CONNECTIONS.BUSINESS_API &&
          candidate.businessPhoneNumberId &&
          candidate.businessPhoneNumberId === phoneNumberId
      ) || null;
    }

    const messages = Array.isArray(verified.messages) ? verified.messages.slice(0, 50) : [];
    const statuses = Array.isArray(verified.statuses) ? verified.statuses.slice(0, 200) : [];
    if (!session) {
      return { success: true, accepted: true, routed: 0, ignored: messages.length, statuses: statuses.length, reason: "NO_MATCHING_SESSION" };
    }
    if (!RANK[session.state] || RANK[session.state] < RANK.CONNECTED) {
      return { success: true, accepted: true, routed: 0, ignored: messages.length, statuses: statuses.length, reason: "SESSION_NOT_CONNECTED" };
    }

    const results = [];
    for (const message of messages) {
      if (!message?.messageId || !message?.text) continue;
      try {
        const routed = await this.messaging?.ingest?.({
          transportId: session.transportId,
          tenantScope: session.tenantScope,
          from: message.from,
          to: message.to,
          text: message.text,
          messageId: message.messageId,
          senderName: message.senderName,
          organization: message.organization,
          occurredAt: message.occurredAt || nowIso()
        });
        results.push({ messageId: slice(message.messageId, 200), routed: routed?.routed === true, caseId: routed?.caseId || null });
      } catch (error) {
        results.push({ messageId: slice(message.messageId, 200), routed: false, error: slice(error?.code || error?.message, 120) });
      }
    }
    this._audit("WHATSAPP_PROVIDER_WEBHOOK_PROCESSED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      inbound: results.length,
      routed: results.filter((row) => row.routed).length,
      statuses: statuses.length
    });
    return {
      success: true,
      accepted: true,
      sessionId: session.id,
      routed: results.filter((row) => row.routed).length,
      messages: results,
      statuses: statuses.length
    };
  }

  async suspend(sessionId, { actor = "SYSTEM", reason = "", tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!reason) throw fail("REASON_REQUIRED");
    if (session.transportId) {
      this.transports?.markState?.(session.transportId, "SUSPENDED", { actor, reason });
    }
    try {
      this.numberRegistry?.setState?.(session.numberId, "SUSPENDED", { actor, reason, level: 2 });
    } catch (error) {
      session.lastError = error?.code || "NUMBER_SUSPEND_FAILED";
    }
    await this.publisher?.hide?.({ sessionId: session.id, actor });
    session.publication = "HIDDEN";
    this._transition(session, "SUSPENDED", { actor, reason });
    this._audit("WHATSAPP_SESSION_SUSPENDED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session) };
  }

  async reconnect(sessionId, { actor = "SYSTEM", reason = "", tenantScope = null, accountId = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    if (!["SUSPENDED", "DISCONNECTED", "CONNECTED", "INBOUND TEST PASSED", "OUTBOUND TEST PASSED", "LIVE"].includes(session.state)) {
      throw fail("SESSION_NOT_RECONNECTABLE", session.state);
    }
    await this._entitlement({ tenantScope: session.tenantScope, accountId });
    await this._ensureProviderActivation({ tenantScope: session.tenantScope, accountId });
    const adapter = await this._getAdapter();
    const reconnected = await adapter.reconnect({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      correlationId: session.correlationId
    });
    if (!reconnected?.linked) throw fail("RECONNECT_FAILED", "the adapter did not confirm a restored linked session");
    let linked = reconnected;
    if (!linked.number && !linked.linkedNumber && !linked.phoneNumber) {
      linked =
        (await adapter.getSession({
          sessionId: session.id,
          connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE
        })) || linked;
    }
    return this._completeLink(adapter, session, linked, { actor, reason });
  }

  async disconnect(sessionId, { actor = "SYSTEM", reason = "", tenantScope = null } = {}) {
    const session = this._assertTenant(this._session(sessionId), tenantScope);
    const adapter = await this._getAdapter();
    await adapter.disconnect({
      sessionId: session.id,
      connection: session.connection || WHATSAPP_CONNECTIONS.MOBILE,
      reason
    });
    if (session.transportId) this.transports?.unregister?.(session.transportId, { actor });
    try {
      this.numberRegistry?.setState?.(session.numberId, "SUSPENDED", {
        actor,
        reason: reason || "WHATSAPP_SESSION_DISCONNECTED",
        level: 2
      });
    } catch (error) {
      session.lastError = error?.code || "NUMBER_DEACTIVATION_FAILED";
    }
    await this.publisher?.hide?.({ sessionId: session.id, actor });
    session.publication = "HIDDEN";
    session.transportRegistered = false;
    session.tests = newTests();
    this._transition(session, "DISCONNECTED", {
      actor,
      reason: reason || "fully disconnected and deactivated",
      extra: { lastHealth: { state: "DISCONNECTED", linked: false, checkedAt: nowIso(), error: null } }
    });
    this._audit("WHATSAPP_SESSION_DISCONNECTED", {
      sessionId: session.id,
      tenantScope: session.tenantScope,
      actor: slice(actor, 120)
    });
    return { success: true, session: this._view(session) };
  }

  async shutdown() {
    try {
      const adapter = this.adapter || (await this.adapterPromise);
      await adapter?.shutdown?.();
    } catch {}
  }
}

export default WhatsAppSessionService;
