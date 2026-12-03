import { WHATSAPP_CONNECTIONS } from "./WhatsAppSessionService.js";
import { BaileysWhatsAppAdapter } from "./BaileysWhatsAppAdapter.js";
import { BusinessWhatsAppAdapter } from "./BusinessWhatsAppAdapter.js";

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

function connectionOf(input = {}) {
  const value = String(input.connection || WHATSAPP_CONNECTIONS.BUSINESS_API).trim().toUpperCase();
  return Object.values(WHATSAPP_CONNECTIONS).includes(value) ? value : WHATSAPP_CONNECTIONS.BUSINESS_API;
}

export class HybridWhatsAppAdapter {
  constructor({ mobile = null, business = null } = {}) {
    this.mobile = mobile;
    this.business = business;
  }

  _resolve(connection) {
    if (connection === WHATSAPP_CONNECTIONS.BUSINESS_API) {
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
    return this._resolve(connectionOf(input)).startPairing(input);
  }

  async confirmPairing(input = {}) {
    return this._resolve(connectionOf(input)).confirmPairing(input);
  }

  async getSession(input = {}) {
    return this._resolve(connectionOf(input)).getSession(input);
  }

  async prepareInboundTest(input = {}) {
    const adapter = this._resolve(connectionOf(input));
    if (typeof adapter.prepareInboundTest !== "function") return { ready: false };
    return adapter.prepareInboundTest(input);
  }

  async verifyInboundTest(input = {}) {
    return this._resolve(connectionOf(input)).verifyInboundTest(input);
  }

  async sendText(input = {}) {
    return this._resolve(connectionOf(input)).sendText(input);
  }

  async deliveryStatus(input = {}) {
    const adapter = this._resolve(connectionOf(input));
    if (typeof adapter.deliveryStatus !== "function") return { state: null, at: null };
    return adapter.deliveryStatus(input);
  }

  async reconnect(input = {}) {
    return this._resolve(connectionOf(input)).reconnect(input);
  }

  async disconnect(input = {}) {
    return this._resolve(connectionOf(input)).disconnect(input);
  }

  async health(input = {}) {
    return this._resolve(connectionOf(input)).health(input);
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
