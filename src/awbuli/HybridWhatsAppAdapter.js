import { WHATSAPP_CONNECTIONS } from "./WhatsAppSessionService.js";
import { BaileysWhatsAppAdapter } from "./BaileysWhatsAppAdapter.js";
import { BusinessWhatsAppAdapter } from "./BusinessWhatsAppAdapter.js";

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

function connectionOf(input = {}) {
  if (input.connection === undefined || input.connection === null || input.connection === "") return null;
  const value = String(input.connection).trim().toUpperCase();
  return Object.values(WHATSAPP_CONNECTIONS).includes(value) ? value : WHATSAPP_CONNECTIONS.BUSINESS_API;
}

export class HybridWhatsAppAdapter {
  constructor({ mobile = null, business = null } = {}) {
    this.mobile = mobile;
    this.business = business;
  }

  selectionDiagnostics() {
    const status = this.configurationStatus();
    const metaConfigured = status.BUSINESS_API?.configured === true;
    const mobileEnabled = status.MOBILE?.enabled === true;
    const missingConfigKeys = [];
    const business = status.BUSINESS_API || {};
    if (!business.hasPhoneNumberId) missingConfigKeys.push("ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID");
    if (!business.hasAccessToken) missingConfigKeys.push("ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN");
    if (!business.hasAppSecret) missingConfigKeys.push("ADE_WHATSAPP_BUSINESS_APP_SECRET");
    if (!business.hasVerifyToken) missingConfigKeys.push("ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN");
    const connection = metaConfigured ? WHATSAPP_CONNECTIONS.BUSINESS_API
      : mobileEnabled ? WHATSAPP_CONNECTIONS.MOBILE : null;
    return {
      mode: metaConfigured ? "META_CLOUD_API" : mobileEnabled ? "LINKED_DEVICES_UNOFFICIAL" : "CONFIGURATION_REQUIRED",
      selectedProvider: metaConfigured ? "META_CLOUD_API" : mobileEnabled ? "BAILEYS_LINKED_DEVICES" : null,
      connection,
      fallbackAvailable: metaConfigured ? mobileEnabled : false,
      nextAction: metaConfigured ? "VERIFY_META_WEBHOOK_AND_COMPLETE_REAL_MESSAGE_TEST"
        : mobileEnabled ? "PAIR_LINKED_DEVICE_ON_PERSISTENT_WORKER"
          : "CONFIGURE_META_CREDENTIALS_OR_ENABLE_LINKED_DEVICES",
      missingConfigKeys: metaConfigured ? [] : missingConfigKeys,
      requiresPersistentWorker: connection === WHATSAPP_CONNECTIONS.MOBILE,
      providerExecutionClaim: "NOT_VERIFIED_BY_CONFIGURATION_ALONE"
    };
  }

  async selectProvider() {
    const configured = this.selectionDiagnostics();
    if (configured.connection !== WHATSAPP_CONNECTIONS.BUSINESS_API) return configured;

    let health = null;
    try { health = await this.business?.health?.(); }
    catch (error) { health = { state: "ERROR", linked: false, error: error?.code || "META_HEALTH_CHECK_FAILED" }; }

    if (health?.linked === true && (!health.state || String(health.state).toUpperCase() === "CONNECTED")) {
      return { ...configured, providerHealth: health.state, healthChecked: true };
    }

    const mobileEnabled = this.configurationStatus().MOBILE?.enabled === true;
    if (mobileEnabled) {
      return {
        ...configured,
        mode: "LINKED_DEVICES_UNOFFICIAL",
        selectedProvider: "BAILEYS_LINKED_DEVICES",
        connection: WHATSAPP_CONNECTIONS.MOBILE,
        fallbackAvailable: false,
        nextAction: "PAIR_LINKED_DEVICE_ON_PERSISTENT_WORKER",
        requiresPersistentWorker: true,
        metaHealth: { state: health?.state || "UNKNOWN", linked: health?.linked === true, error: health?.error || null },
        healthChecked: true
      };
    }
    return {
      ...configured,
      mode: "META_CLOUD_API_UNHEALTHY",
      selectedProvider: null,
      connection: null,
      nextAction: "RESTORE_META_PROVIDER_HEALTH_OR_ENABLE_LINKED_DEVICES",
      requiresPersistentWorker: false,
      metaHealth: { state: health?.state || "UNKNOWN", linked: health?.linked === true, error: health?.error || null },
      healthChecked: true
    };
  }

  async _resolve(connection) {
    let selected = connection;
    if (!selected) {
      const choice = await this.selectProvider();
      // Preserve the historical Business API default as a safe probe path.
      // With no provider configured its adapter still returns NOT_CONFIGURED;
      // session creation remains blocked by the canonical service diagnostics.
      selected = choice.connection || WHATSAPP_CONNECTIONS.BUSINESS_API;
    }
    if (selected === WHATSAPP_CONNECTIONS.BUSINESS_API) {
      if (!this.business) throw fail("BUSINESS_ADAPTER_UNAVAILABLE");
      return this.business;
    }
    if (!this.mobile) throw fail("MOBILE_ADAPTER_UNAVAILABLE");
    return this.mobile;
  }

  configurationStatus() {
    return {
      MOBILE: this.mobile?.configurationStatus?.() || { enabled: false },
      BUSINESS_API: this.business?.configurationStatus?.() || { configured: false }
    };
  }

  async startPairing(input = {}) {
    return (await this._resolve(connectionOf(input))).startPairing(input);
  }

  async confirmPairing(input = {}) {
    return (await this._resolve(connectionOf(input))).confirmPairing(input);
  }

  async getSession(input = {}) {
    return (await this._resolve(connectionOf(input))).getSession(input);
  }

  async prepareInboundTest(input = {}) {
    const adapter = await this._resolve(connectionOf(input));
    if (typeof adapter.prepareInboundTest !== "function") return { ready: false };
    return adapter.prepareInboundTest(input);
  }

  async verifyInboundTest(input = {}) {
    return (await this._resolve(connectionOf(input))).verifyInboundTest(input);
  }

  async sendText(input = {}) {
    return (await this._resolve(connectionOf(input))).sendText(input);
  }

  async deliveryStatus(input = {}) {
    const adapter = await this._resolve(connectionOf(input));
    if (typeof adapter.deliveryStatus !== "function") return { state: null, at: null };
    return adapter.deliveryStatus(input);
  }

  async reconnect(input = {}) {
    return (await this._resolve(connectionOf(input))).reconnect(input);
  }

  async disconnect(input = {}) {
    return (await this._resolve(connectionOf(input))).disconnect(input);
  }

  async health(input = {}) {
    return (await this._resolve(connectionOf(input))).health(input);
  }

  verifyChallenge(input = {}) {
    if (!this.business?.verifyChallenge) return { verified: false, reason: "BUSINESS_ADAPTER_UNAVAILABLE" };
    return this.business.verifyChallenge(input);
  }

  async receiveWebhook(input = {}) {
    if (!this.business) throw fail("BUSINESS_ADAPTER_UNAVAILABLE");
    return this.business.receiveWebhook(input);
  }

  async shutdown() {
    await Promise.allSettled([this.mobile?.shutdown?.(), this.business?.shutdown?.()]);
  }
}

export function createHybridWhatsAppAdapter({ store = null, env = process.env, ...rest } = {}) {
  return new HybridWhatsAppAdapter({
    mobile: new BaileysWhatsAppAdapter({ env, ...rest }),
    business: new BusinessWhatsAppAdapter({ store, env, fetchImpl: rest.fetchImpl })
  });
}

export default HybridWhatsAppAdapter;
