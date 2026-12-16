import { verifyHmacSha256 } from "../injection/WebhookApiAdapter.js";

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

function digits(value) {
  const clean = String(value ?? "").replace(/[^\d]/g, "");
  return clean;
}

function normalizeNumber(value) {
  let clean = digits(value);
  if (clean.startsWith("00")) clean = clean.slice(2);
  if (clean.length < 7 || clean.length > 15) throw fail("PHONE_NUMBER_INVALID", "expected 7-15 digits");
  return clean;
}

function nowIso() {
  return new Date().toISOString();
}

function slice(value, max) {
  const text = String(value ?? "");
  return text ? text.slice(0, max) : "";
}

function statusToAck(state) {
  const normalized = String(state || "").toLowerCase();
  if (normalized === "read") return "READ";
  if (normalized === "delivered") return "DELIVERED";
  if (normalized === "sent") return "SENT";
  if (normalized === "failed") return "FAILED";
  if (normalized === "accepted" || normalized === "queued") return "ACCEPTED";
  return String(state || "").toUpperCase() || null;
}

const RECEIPTS_SECTION = "whatsappProviderReceipts";
const MAX_RECEIPTS = 2000;

export class BusinessWhatsAppAdapter {
  constructor({ store = null, env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
    this.store = store;
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.receipts = this._loadReceipts();
    this.lastHealth = null;
  }

  _config() {
    const env = this.env || {};
    return {
      provider: String(env.ADE_WHATSAPP_PROVIDER || "META_CLOUD_API").trim().toUpperCase(),
      apiBase: String(env.ADE_WHATSAPP_BUSINESS_API_BASE || "https://graph.facebook.com").replace(/\/+$/, ""),
      apiVersion: String(env.ADE_WHATSAPP_BUSINESS_API_VERSION || env.ADE_WHATSAPP_PROVIDER_VERSION || "v23.0").trim(),
      phoneNumberId: String(env.ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID || env.ADE_WHATSAPP_PHONE_NUMBER_ID || "").trim(),
      accountId: String(env.ADE_WHATSAPP_BUSINESS_ACCOUNT_ID || env.ADE_WHATSAPP_WABA_ID || "").trim(),
      accessToken: String(env.ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN || env.ADE_WHATSAPP_ACCESS_TOKEN || "").trim(),
      appSecret: String(env.ADE_WHATSAPP_BUSINESS_APP_SECRET || env.ADE_WHATSAPP_APP_SECRET || "").trim(),
      verifyToken: String(env.ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN || env.ADE_WHATSAPP_VERIFY_TOKEN || "").trim()
    };
  }

  configured() {
    const cfg = this._config();
    // A usable Cloud API integration requires both API credentials and
    // webhook challenge authentication. Do not report partial setup as ready.
    return Boolean(cfg.phoneNumberId && cfg.accessToken && cfg.appSecret && cfg.verifyToken);
  }

  configurationStatus() {
    const cfg = this._config();
    const apiAuthenticationConfigured = Boolean(cfg.phoneNumberId && cfg.accessToken && cfg.appSecret);
    const webhookAuthenticationConfigured = Boolean(cfg.appSecret && cfg.verifyToken);
    const configured = apiAuthenticationConfigured && webhookAuthenticationConfigured;
    return {
      provider: cfg.provider,
      configured,
      readiness: configured ? "CREDENTIALS_CONFIGURED" : "CONFIGURATION_REQUIRED",
      apiAuthenticationConfigured,
      webhookAuthenticationConfigured,
      webhookSubscriptionVerified: false,
      messagingVerified: false,
      hasPhoneNumberId: Boolean(cfg.phoneNumberId),
      hasAccessToken: Boolean(cfg.accessToken),
      hasAppSecret: Boolean(cfg.appSecret),
      hasVerifyToken: Boolean(cfg.verifyToken),
      apiVersion: cfg.apiVersion || null
    };
  }

  _loadReceipts() {
    const empty = { processed: [], inbound: [], outbound: [], statuses: [] };
    if (!this.store) return empty;
    try {
      // RuntimeConfigStore.read() returns the whole document, not a section.
      // Prefer its explicit section API so receipts rehydrate after restart.
      const document = typeof this.store.read === "function" ? this.store.read() : null;
      const section = typeof this.store.readSection === "function"
        ? this.store.readSection(RECEIPTS_SECTION)
        : document?.[RECEIPTS_SECTION] || null;
      if (!section || typeof section !== "object" || Array.isArray(section)) return empty;
      return {
        processed: Array.isArray(section.processed) ? section.processed.slice(-MAX_RECEIPTS) : [],
        inbound: Array.isArray(section.inbound) ? section.inbound.slice(-MAX_RECEIPTS) : [],
        outbound: Array.isArray(section.outbound) ? section.outbound.slice(-MAX_RECEIPTS) : [],
        statuses: Array.isArray(section.statuses) ? section.statuses.slice(-MAX_RECEIPTS) : []
      };
    } catch {
      return empty;
    }
  }

  async _persistReceipts() {
    if (!this.store) throw fail("WHATSAPP_RECEIPT_STORAGE_UNAVAILABLE");
    const value = {
      processed: this.receipts.processed.slice(-MAX_RECEIPTS),
      inbound: this.receipts.inbound.slice(-MAX_RECEIPTS),
      outbound: this.receipts.outbound.slice(-MAX_RECEIPTS),
      statuses: this.receipts.statuses.slice(-MAX_RECEIPTS)
    };
    if (typeof this.store.writeSectionAsync === "function") {
      await this.store.writeSectionAsync(RECEIPTS_SECTION, value);
      if (typeof this.store.flush === "function") await this.store.flush();
      return true;
    }
    if (typeof this.store.writeSection === "function") {
      this.store.writeSection(RECEIPTS_SECTION, value);
      if (typeof this.store.flush === "function") await this.store.flush();
      return true;
    }
    throw fail("WHATSAPP_RECEIPT_STORAGE_UNAVAILABLE");
  }

  async _request(method, pathname, { body = null, query = null } = {}) {
    const cfg = this._config();
    if (!cfg.phoneNumberId || !cfg.accessToken) {
      throw fail("BUSINESS_PROVIDER_NOT_CONFIGURED", "business phone number credentials are missing");
    }
    if (typeof this.fetchImpl !== "function") throw fail("FETCH_UNAVAILABLE");
    const url = new URL(`${cfg.apiBase}/${cfg.apiVersion}/${cfg.phoneNumberId}${pathname}`);
    if (query) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          "Content-Type": "application/json"
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
    } catch (error) {
      throw fail("PROVIDER_NETWORK_ERROR", String(error?.message || "request failed").slice(0, 160));
    } finally {
      clearTimeout(timer);
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {}
    if (!response.ok) {
      const detail = payload?.error?.message || payload?.error?.code || response.statusText || "provider error";
      throw fail("PROVIDER_REQUEST_FAILED", `${response.status} ${String(detail).slice(0, 200)}`);
    }
    return payload;
  }

  async _validateNumber() {
    const number = await this._request("GET", "", {
      query: { fields: "display_phone_number,verified_name,code_verification_status,quality_rating" }
    });
    const display = normalizeNumber(number?.display_phone_number);
    this.lastHealth = {
      state: "CONNECTED",
      linked: true,
      number: display,
      businessPhoneNumberId: this._config().phoneNumberId,
      checkedAt: nowIso(),
      error: null
    };
    return {
      linked: true,
      number: display,
      displayName: number?.verified_name || null,
      quality: number?.quality_rating || null,
      verification: number?.code_verification_status || null,
      businessPhoneNumberId: this._config().phoneNumberId,
      businessAccountId: this._config().accountId || null,
      sessionRef: `business:${this._config().phoneNumberId}`,
      deviceRef: `business:${this._config().phoneNumberId}`
    };
  }

  async startPairing() {
    if (!this.configured()) {
      throw fail("BUSINESS_PROVIDER_NOT_CONFIGURED", "configure phone number id, access token, app secret and webhook verify token");
    }
    const number = await this._validateNumber();
    return {
      started: true,
      linked: true,
      number: number.number,
      businessPhoneNumberId: number.businessPhoneNumberId,
      businessAccountId: number.businessAccountId,
      sessionRef: number.sessionRef,
      deviceRef: number.deviceRef,
      expiresAt: null,
      code: null,
      qr: null,
      pairingRef: `business:${number.businessPhoneNumberId}`
    };
  }

  async confirmPairing() {
    return this.startPairing();
  }

  async getSession() {
    if (!this.configured()) return { linked: false, number: null, reason: "BUSINESS_PROVIDER_NOT_CONFIGURED" };
    if (this.lastHealth?.linked) {
      return {
        linked: true,
        number: this.lastHealth.number,
        businessPhoneNumberId: this._config().phoneNumberId,
        sessionRef: `business:${this._config().phoneNumberId}`,
        deviceRef: `business:${this._config().phoneNumberId}`
      };
    }
    return this._validateNumber();
  }

  async prepareInboundTest({ correlationId = null } = {}) {
    const target = this.lastHealth?.number || null;
    return {
      ready: true,
      instructions: `Send a WhatsApp message containing exactly ${correlationId} to the business number${target ? ` ${target}` : ""}. Provider webhook delivery must be configured before the message can be observed.`,
      alternatePhone: target,
      correlationId
    };
  }

  async verifyInboundTest({ correlationId = null } = {}) {
    if (!correlationId) return { verified: false, reason: "CORRELATION_REQUIRED" };
    const target = this.receipts.inbound
      .filter((row) => String(row.text || "").includes(correlationId))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    if (!target) return { verified: false, reason: "INBOUND_MESSAGE_NOT_OBSERVED" };
    return {
      verified: true,
      messageId: target.messageId,
      text: target.text,
      from: target.from,
      to: target.to,
      senderName: target.senderName || null,
      occurredAt: target.at
    };
  }

  async sendText({ to = null, text = "", correlationId = null } = {}) {
    if (!this.configured()) throw fail("BUSINESS_PROVIDER_NOT_CONFIGURED");
    const recipient = normalizeNumber(to);
    const body = String(text || "").trim();
    if (!body) throw fail("MESSAGE_REQUIRED");
    const response = await this._request("POST", "/messages", {
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { body, preview_url: false }
      }
    });
    const providerMessageId = response?.messages?.[0]?.id ? String(response.messages[0].id) : null;
    if (!providerMessageId) throw fail("PROVIDER_ID_MISSING", "provider did not return a message id");
    const at = nowIso();
    this.receipts.outbound.push({
      providerMessageId: slice(providerMessageId, 200),
      to: recipient,
      correlationId: correlationId ? slice(correlationId, 200) : null,
      at
    });
    this.receipts.processed.push(`out:${providerMessageId}`);
    this.receipts.processed = this.receipts.processed.slice(-MAX_RECEIPTS);
    let evidencePersisted = true;
    let persistenceError = null;
    try {
      await this._persistReceipts();
    } catch (error) {
      // The provider already accepted this send. Do not make callers retry it
      // blindly; report acceptance separately from failed local evidence.
      evidencePersisted = false;
      persistenceError = slice(error?.code || error?.message, 160) || "WHATSAPP_RECEIPT_PERSIST_FAILED";
    }
    const status = this._latestStatus(providerMessageId);
    return {
      providerMessageId,
      ack: status ? { state: status.state, at: status.at } : { state: "ACCEPTED", at },
      delivery: status ? { state: status.state, at: status.at } : null,
      evidencePersisted,
      persistenceError
    };
  }

  _latestStatus(providerMessageId) {
    return this.receipts.statuses
      .filter((row) => row.providerMessageId === String(providerMessageId))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] || null;
  }

  async deliveryStatus({ providerMessageId = null } = {}) {
    const receipt = this._latestStatus(providerMessageId);
    if (!receipt) return { state: null, at: null };
    return { state: receipt.state, at: receipt.at };
  }

  async reconnect() {
    const number = await this._validateNumber();
    return { ...number, linked: true };
  }

  async disconnect() {
    this.lastHealth = null;
    return { disconnected: true };
  }

  async health() {
    if (!this.configured()) {
      return { state: "NOT_CONFIGURED", linked: false, checkedAt: nowIso(), error: "BUSINESS_PROVIDER_NOT_CONFIGURED" };
    }
    try {
      const number = await this._validateNumber();
      return { ...this.lastHealth, number: number.number };
    } catch (error) {
      this.lastHealth = null;
      return { state: "ERROR", linked: false, checkedAt: nowIso(), error: slice(error?.code || error?.message, 160) };
    }
  }

  verifyChallenge({ mode = "", token = "", challenge = "" } = {}) {
    const cfg = this._config();
    if (!cfg.verifyToken) return { verified: false, reason: "VERIFY_TOKEN_NOT_CONFIGURED" };
    const ok = String(mode) === "subscribe" && String(token) === cfg.verifyToken;
    return ok
      ? { verified: true, challenge: String(challenge) }
      : { verified: false, reason: "CHALLENGE_REJECTED" };
  }

  async receiveWebhook({ rawBody = null, headers = {}, body = null } = {}) {
    const cfg = this._config();
    if (!cfg.appSecret) throw fail("WEBHOOK_SECRET_NOT_CONFIGURED");
    const signature =
      headers?.["x-hub-signature-256"] ||
      headers?.["X-Hub-Signature-256"] ||
      headers?.["x-hub-signature"] ||
      "";
    if (!signature) throw fail("WEBHOOK_SIGNATURE_MISSING");
    if (!verifyHmacSha256(rawBody, signature, cfg.appSecret)) {
      throw fail("WEBHOOK_SIGNATURE_INVALID");
    }

    let parsed = body;
    if (!parsed) {
      try {
        parsed = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody || "{}"));
      } catch {
        throw fail("WEBHOOK_PAYLOAD_INVALID");
      }
    }

    const messages = [];
    const statuses = [];
    let phoneNumberId = null;
    const seen = new Set(this.receipts.processed);
    for (const entry of Array.isArray(parsed?.entry) ? parsed.entry : []) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const value = change?.value || {};
        phoneNumberId = value?.metadata?.phone_number_id ? String(value.metadata.phone_number_id) : phoneNumberId;
        const display = value?.metadata?.display_phone_number ? normalizeNumber(value.metadata.display_phone_number) : null;
        for (const message of Array.isArray(value?.messages) ? value.messages : []) {
          const messageId = String(message?.id || "");
          if (!messageId || seen.has(`in:${messageId}`)) continue;
          seen.add(`in:${messageId}`);
          const text =
            message?.text?.body ||
            message?.button?.text ||
            message?.interactive?.button_reply?.title ||
            message?.interactive?.list_reply?.title ||
            null;
          const at = message?.timestamp
            ? new Date(Number(message.timestamp) * 1000).toISOString()
            : nowIso();
          const record = {
            messageId: slice(messageId, 200),
            from: digits(message?.from),
            to: display || cfg.phoneNumberId,
            text: text ? slice(text, 4000) : null,
            type: String(message?.type || "unknown"),
            senderName: value?.contacts?.[0]?.profile?.name || null,
            at
          };
          this.receipts.inbound.push(record);
          this.receipts.processed.push(`in:${messageId}`);
          if (record.text) messages.push(record);
        }
        for (const status of Array.isArray(value?.statuses) ? value.statuses : []) {
          const providerMessageId = String(status?.id || "");
          if (!providerMessageId) continue;
          const state = statusToAck(status?.status);
          const at = status?.timestamp ? new Date(Number(status.timestamp) * 1000).toISOString() : nowIso();
          const record = {
            providerMessageId: slice(providerMessageId, 200),
            state,
            at,
            recipient: digits(status?.recipient_id),
            error: status?.errors?.[0]?.title || null
          };
          this.receipts.statuses.push(record);
          this.receipts.processed.push(`st:${providerMessageId}:${state}:${status?.timestamp || ""}`);
          statuses.push(record);
        }
      }
    }
    this.receipts.processed = this.receipts.processed.slice(-MAX_RECEIPTS);
    await this._persistReceipts();
    return { verified: true, phoneNumberId, messages, statuses };
  }

  async shutdown() {}
}

export function createBusinessWhatsAppAdapter(options = {}) {
  return new BusinessWhatsAppAdapter(options);
}

export default BusinessWhatsAppAdapter;
