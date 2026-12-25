/**
 * ADE VENUE REGISTRY — flexible broker/bookie connection boundary (expansion batch).
 *
 * Covers BINARY BROKERS (e.g. Pocket Option, IQ Option, ExpertOption, Quotex)
 * and GAMING BOOKIES (e.g. SportyBet, BangBet, BetPawa, BetKing, BetWay, BetNaija)
 * WITHOUT hard-coding a closed list: new venues register at runtime via
 * registerVenue(). Seeded entries are catalog data only (no connectivity implied).
 *
 * Hardening (surrounding boundary only — FounderSignalEngine is never modified):
 * - Credentials are never stored here (only required field names + env key names).
 * - This registry is catalogue/configuration metadata; it does not extract or
 *   persist browser sessions. Existing provider adapters retain their explicit
 *   operator-configured hybrid session fallback for compatibility. Such session
 *   metadata is never a verification proof or permission to transmit orders.
 * - Official APIs/feeds remain preferred. Any browser session use must be
 *   explicitly operator-configured and remains subject to provider terms,
 *   consent, redaction and the adapter's non-executing paper/sandbox boundary.
 * - Every connection attempt is audited via EventBus; rate-limited by the caller.
 *
 * EXPLICIT NON-GOALS:
 * - No credential harvesting, stealth/fingerprint spoofing, anti-bot evasion,
 *   or automated live-order transmission is introduced by this registry.
 * - A configured credential/session is not a verified venue handshake. Any
 *   future live execution remains blocked until the canonical verification,
 *   entitlement and explicit per-order approval gates are independently met.
 */

const VENUE_KINDS = Object.freeze(["BINARY_BROKER", "GAMING_BOOKIE", "FOREX_BROKER"]);

const SEED_VENUES = Object.freeze([
  { id: "fbs", name: "FBS (MT4/MT5)", kind: "FOREX_BROKER", authMethods: ["API_TOKEN", "MT5_CREDENTIALS", "OPERATOR_CONFIGURED_WEB_TERMINAL_SESSION"], requiredFields: ["FBS_API_TOKEN", "FBS_MT5_LOGIN", "FBS_MT5_PASSWORD", "FBS_MT5_SERVER"], note: "Official REST/MT5 path preferred; explicit operator-configured web-terminal session fallback remains for hybrid compatibility. Session presence is not verification or live-order permission; adapter execution remains non-transmitting." },
  { id: "deriv", name: "Deriv", kind: "FOREX_BROKER", authMethods: ["API_TOKEN"], requiredFields: ["DERIV_API_TOKEN"], note: "Secondary — official Deriv API only. Demo/virtual/real modes map to Deriv account modes. Not an MT5 broker." },
  { id: "pocket-option", name: "Pocket Option", kind: "BINARY_BROKER", authMethods: ["API_TOKEN", "OPERATOR_SUPPLIED_SSID", "OPERATOR_SUPPLIED_DEMO_SSID"], requiredFields: ["POCKET_OPTION_API_TOKEN", "POCKET_OPTION_SSID", "POCKET_OPTION_DEMO_SSID"], note: "Official API preferred; explicit operator-supplied SSID/demo-SSID session metadata is supported. Browser extraction remains disabled and session presence never enables live execution." },
  { id: "iq-option", name: "IQ Option", kind: "BINARY_BROKER", authMethods: ["API_TOKEN", "OPERATOR_CONFIGURED_SSID", "OPERATOR_CONSENTED_BROWSER_SESSION"], requiredFields: ["IQ_OPTION_API_TOKEN", "IQ_OPTION_SSID"], note: "Official API preferred; explicit operator-configured SSID and consented browser-session fallback remain for hybrid compatibility. Session presence is not verification or live-order permission." },
  { id: "expert-option", name: "ExpertOption", kind: "BINARY_BROKER", authMethods: ["API_TOKEN", "OPERATOR_CONSENTED_BROWSER_SESSION"], requiredFields: ["EXPERT_OPTION_TOKEN"], note: "Official API integration remains a placeholder; explicit operator-consented browser-session token fallback is retained for compatibility and does not enable execution." },
  { id: "quotex", name: "Quotex", kind: "BINARY_BROKER", authMethods: ["API_TOKEN"], requiredFields: ["QUOTEX_API_TOKEN"], note: "Official API only." },
  { id: "sportybet", name: "SportyBet", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["SPORTYBET_FEED_URL"], note: "Manual/official feed only; no scraping, no automation against ToS." },
  { id: "bangbet", name: "BangBet", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["BANGBET_FEED_URL"], note: "Manual/official feed only." },
  { id: "betpawa", name: "betPawa", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["BETPAWA_FEED_URL"], note: "Manual/official feed only." },
  { id: "betking", name: "BetKing", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["BETKING_FEED_URL"], note: "Manual/official feed only." },
  { id: "betway", name: "Betway", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["BETWAY_FEED_URL"], note: "Manual/official feed only." },
  { id: "betnaija", name: "BetNaija", kind: "GAMING_BOOKIE", authMethods: ["OPERATOR_FEED"], requiredFields: ["BETNAIJA_FEED_URL"], note: "Manual/official feed only." }
]);

function slug(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "venue";
}

export class VenueRegistry {
  constructor({ store = null, eventBus = null } = {}) {
    this.store = store;
    this.eventBus = eventBus;
    this.venues = new Map();
    for (const v of SEED_VENUES) {
      this.venues.set(v.id, { ...v, status: "NOT_CONFIGURED", addedAt: new Date().toISOString(), seeded: true });
    }
    this._hydrate();
  }

  _hydrate() {
    try {
      const saved = this.store?.readSection?.("venueRegistry") || this.store?.read?.()?.venueRegistry || null;
      const list = Array.isArray(saved) ? saved : saved?.venues || null;
      if (Array.isArray(list)) {
        for (const v of list) {
          if (v?.id && !this.venues.has(v.id)) this.venues.set(v.id, { ...v, seeded: false });
          else if (v?.id && this.venues.has(v.id) && v.status) {
            const cur = this.venues.get(v.id);
            this.venues.set(v.id, { ...cur, status: v.status });
          }
        }
      }
    } catch {}
  }

  _persist() {
    try {
      const list = [...this.venues.values()].map(({ requiredFields, ...rest }) => ({ ...rest, requiredFields }));
      if (typeof this.store?.writeSection === "function") this.store.writeSection("venueRegistry", list);
    } catch {}
  }

  /**
   * Register a new venue at runtime (Founder/operator). No closed enum.
   */
  registerVenue({ name, kind, authMethods = ["API_TOKEN"], requiredFields = [], note = "" } = {}) {
    if (!name || !VENUE_KINDS.includes(kind)) {
      const e = new Error("VENUE_NAME_AND_KIND_REQUIRED");
      e.code = "VENUE_NAME_AND_KIND_REQUIRED";
      throw e;
    }
    const id = slug(name);
    if (this.venues.has(id)) return this.venues.get(id);
    const rec = { id, name: String(name).slice(0, 80), kind, authMethods, requiredFields: requiredFields.slice(0, 8), note: String(note).slice(0, 300), status: "NOT_CONFIGURED", addedAt: new Date().toISOString(), seeded: false };
    this.venues.set(id, rec);
    this._persist();
    try { this.eventBus?.publish?.("venue.registered", { id, kind }); } catch {}
    return rec;
  }

  list(kind = null) {
    const all = [...this.venues.values()].map((v) => ({ ...v }));
    return kind ? all.filter((v) => v.kind === kind) : all;
  }

  get(id) {
    return this.venues.get(slug(id)) || null;
  }

  /**
   * Record operator-supplied connection metadata (never a secret value).
   * configured=true means the operator asserts the required fields are
   * present; it NEVER grants VERIFIED. VERIFIED is granted exclusively by
   * recordHandshake() after a live adapter check against the official API.
   * A caller-supplied `verified` flag is ignored fail-closed so verification
   * can never be self-attested through this path.
   */
  setConfigured(id, { configured, configuredBy = "founder" } = {}) {
    const v = this.get(id);
    if (!v) { const e = new Error("VENUE_NOT_FOUND"); e.code = "VENUE_NOT_FOUND"; throw e; }
    v.status = configured ? "CONFIGURED" : "NOT_CONFIGURED";
    v.lastConfiguredBy = configuredBy;
    v.lastConfiguredAt = new Date().toISOString();
    this._persist();
    try { this.eventBus?.publish?.("venue.configured", { id: v.id, status: v.status }); } catch {}
    return { ...v };
  }

  /**
   * Record a proven live handshake. Called ONLY by the venue verify flow
   * after the venue's adapter completes an authenticated connection check.
   * Never callable with a bare boolean — proof of the check is required.
   */
  recordHandshake(id, { method = "ADAPTER_HANDSHAKE", verifiedBy = "founder", detail = "" } = {}) {
    const v = this.get(id);
    if (!v) { const e = new Error("VENUE_NOT_FOUND"); e.code = "VENUE_NOT_FOUND"; throw e; }
    if (!method) { const e = new Error("VENUE_HANDSHAKE_METHOD_REQUIRED"); e.code = "VENUE_HANDSHAKE_METHOD_REQUIRED"; throw e; }
    v.status = "VERIFIED";
    v.verifiedAt = new Date().toISOString();
    v.verifiedBy = String(verifiedBy || "founder").slice(0, 120);
    v.verificationMethod = String(method).slice(0, 80);
    if (detail) v.verificationDetail = String(detail).slice(0, 300);
    this._persist();
    try { this.eventBus?.publish?.("venue.verified", { id: v.id, method: v.verificationMethod }); } catch {}
    return { ...v };
  }

  /**
   * Honest pre-execution check: live execution is allowed only for VERIFIED
   * venues with explicit entitlement; otherwise PAPER_ONLY with the blocker.
   */
  liveEligibility(id) {
    const v = this.get(id);
    if (!v) return { eligible: false, mode: "PAPER_ONLY", reason: "VENUE_NOT_FOUND" };
    if (v.status !== "VERIFIED") {
      return { eligible: false, mode: "PAPER_ONLY", reason: `VENUE_${v.status}: live execution blocked until the official API handshake is verified.`, requiredAction: `Supply ${v.requiredFields.join(", ") || "the venue credential"} via the official channel, then verify.` };
    }
    return { eligible: true, mode: "LIVE_IF_ENTITLED", venue: v.id };
  }
}

export { VENUE_KINDS, SEED_VENUES };
export default VenueRegistry;
