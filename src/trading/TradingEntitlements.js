/**
 * ADE TRADING ENTITLEMENTS — Founder-gated selective access (expansion batch).
 *
 * Founder/Admin dashboard grants selective users selective options:
 *   trading only | gaming only | both | none
 * with a few clicks. Enforcement is surrounding (never inside
 * FounderSignalEngine). Durable via RuntimeConfigStore section
 * "tradingEntitlements" so Supabase durability applies automatically.
 *
 * Granular capabilities (additive, preserves legacy trading/gaming bools):
 *   binaryRegular, binaryOtc, forex, gaming
 * Record shape: { userId, trading: bool, gaming: bool,
 *   capabilities: {BINARY_REGULAR, BINARY_OTC, FOREX, GAMING},
 *   modes: {DEMO,PAPER,SANDBOX,LIVE} per capability (entitlement), grantedBy, grantedAt }
 */

export class TradingEntitlements {
  constructor({ store = null, eventBus = null } = {}) {
    this.store = store;
    this.eventBus = eventBus;
    this.lastPersistError = null;
  }

  #normalize(sec) {
    if (Array.isArray(sec)) {
      const map = {};
      for (const row of sec) if (row?.userId) map[row.userId] = row;
      return map;
    }
    return sec && typeof sec === "object" ? sec : {};
  }

  _all() {
    try {
      const sec = this.store?.readSection?.("tradingEntitlements") ?? this.store?.read?.()?.tradingEntitlements ?? {};
      return this.#normalize(sec);
    } catch {
      return {};
    }
  }

  // Mutation reads must not fall back to an empty snapshot: writing that
  // would erase grants whenever the backing read fails. Let the error surface.
  _allOrThrow() {
    const sec = this.store?.readSection?.("tradingEntitlements") ?? this.store?.read?.()?.tradingEntitlements ?? {};
    return this.#normalize(sec);
  }

  async _allFresh() {
    if (typeof this.store?.readSectionStrictAsync === "function") {
      return this.#normalize(await this.store.readSectionStrictAsync("tradingEntitlements"));
    }
    if (typeof this.store?.readSectionAsync === "function") {
      return this.#normalize(await this.store.readSectionAsync("tradingEntitlements"));
    }
    return this._all();
  }

  _save(map) {
    try {
      if (typeof this.store?.writeSection === "function") this.store.writeSection("tradingEntitlements", map);
      else if (typeof this.store?.write === "function") {
        for (const [k, v] of Object.entries(map)) this.store.write("tradingEntitlements", k, v);
      }
      this.lastPersistError = null;
    } catch (error) {
      this.lastPersistError = error;
      throw error;
    }
  }

  async _saveAsync(map) {
    try {
      if (typeof this.store?.writeSectionAsync === "function") await this.store.writeSectionAsync("tradingEntitlements", map);
      else this._save(map);
      this.lastPersistError = null;
    } catch (error) {
      this.lastPersistError = error;
      throw error;
    }
  }

  static SCOPES = Object.freeze(["trading.binary", "trading.forex", "gaming.capabilities", "trading_and_gaming.all"]);

  #record(userId, { trading = false, gaming = false, capabilities = null, modes = null, scopes = null, grantedBy = "founder" } = {}) {
    const id = String(userId || "").trim().slice(0, 120);
    if (!id) { const e = new Error("USER_ID_REQUIRED"); e.code = "USER_ID_REQUIRED"; throw e; }
    const caps = capabilities && typeof capabilities === "object"
      ? {
          BINARY_REGULAR: Boolean(capabilities.BINARY_REGULAR ?? capabilities.binaryRegular ?? trading),
          BINARY_OTC: Boolean(capabilities.BINARY_OTC ?? capabilities.binaryOtc ?? trading),
          FOREX: Boolean(capabilities.FOREX ?? capabilities.forex ?? trading),
          GAMING: Boolean(capabilities.GAMING ?? capabilities.gaming ?? gaming),
        }
      : { BINARY_REGULAR: Boolean(trading), BINARY_OTC: Boolean(trading), FOREX: Boolean(trading), GAMING: Boolean(gaming) };
    const normModes = modes && typeof modes === "object" ? modes : null;
    const legacyScopes = [...(Boolean(trading) || caps.BINARY_REGULAR || caps.BINARY_OTC ? ["trading.binary"] : []), ...(Boolean(trading) || caps.FOREX ? ["trading.forex"] : []), ...(Boolean(gaming) || caps.GAMING ? ["gaming.capabilities"] : [])];
    const normalizedScopes = Array.isArray(scopes) ? [...new Set(scopes.map((scope) => String(scope).trim()).filter((scope) => TradingEntitlements.SCOPES.includes(scope)))] : legacyScopes;
    return { id, caps, normModes, record: { userId: id, trading: Boolean(trading) || caps.BINARY_REGULAR || caps.BINARY_OTC || caps.FOREX || normalizedScopes.includes("trading.binary") || normalizedScopes.includes("trading.forex") || normalizedScopes.includes("trading_and_gaming.all"), gaming: Boolean(gaming) || caps.GAMING || normalizedScopes.includes("gaming.capabilities") || normalizedScopes.includes("trading_and_gaming.all"), capabilities: caps, scopes: normalizedScopes, modes: normModes, grantedBy, grantedAt: new Date().toISOString() } };
  }

  #keyFor(map, id) {
    return Object.keys(map).find((k) => k.toLowerCase() === id.toLowerCase()) || id;
  }

  #publishGranted(record) {
    try {
      this.eventBus?.publish?.("trading.entitlement.granted", {
        userId: record.userId,
        trading: record.trading,
        gaming: record.gaming,
        capabilities: record.capabilities
      });
    } catch {}
  }

  #publishRevoked(userId, revokedBy) {
    try {
      this.eventBus?.publish?.("trading.entitlement.revoked", { userId, revokedBy });
    } catch {}
  }

  /**
   * Grant/replace entitlement. Caller (route) must enforce L2 Founder/Admin.
   * Supports legacy {trading,gaming} and granular {capabilities: {BINARY_REGULAR, BINARY_OTC, FOREX, GAMING}}.
   */
  grant(userId, options = {}) {
    const { id, record } = this.#record(userId, options);
    const map = this._allOrThrow();
    const key = this.#keyFor(map, id);
    map[key] = { ...record, userId: key };
    this._save(map);
    this.#publishGranted(map[key]);
    return map[key];
  }

  async grantAsync(userId, options = {}) {
    const { id, record } = this.#record(userId, options);
    const map = await this._allFresh();
    const key = this.#keyFor(map, id);
    map[key] = { ...record, userId: key };
    await this._saveAsync(map);
    this.#publishGranted(map[key]);
    return map[key];
  }

  revoke(userId, { revokedBy = "founder" } = {}) {
    const id = String(userId || "").trim();
    const map = this._allOrThrow();
    const key = Object.keys(map).find((k) => k.toLowerCase() === id.toLowerCase()) || id;
    if (!map[key]) return null;
    delete map[key];
    this._save(map);
    this.#publishRevoked(key, revokedBy);
    return { userId: key, revoked: true };
  }

  async grantScopeAsync(userId, scope, { grantedBy = "founder" } = {}) {
    const value = String(scope || "").trim();
    if (!TradingEntitlements.SCOPES.includes(value)) { const e = new Error("INVALID_SCOPE"); e.code = "INVALID_SCOPE"; throw e; }
    const map = await this._allFresh(); const id = String(userId || "").trim().slice(0, 120);
    if (!id) { const e = new Error("USER_ID_REQUIRED"); e.code = "USER_ID_REQUIRED"; throw e; }
    const key = this.#keyFor(map, id);
    const existing = map[key] || { userId: key, trading: false, gaming: false, capabilities: { BINARY_REGULAR: false, BINARY_OTC: false, FOREX: false, GAMING: false }, scopes: [] };
    const scopes = [...new Set([...(existing.scopes || []), value])];
    if (value === "trading_and_gaming.all") for (const item of ["trading.binary", "trading.forex", "gaming.capabilities"]) if (!scopes.includes(item)) scopes.push(item);
    const caps = { ...(existing.capabilities || {}) };
    if (value === "trading.binary" || value === "trading_and_gaming.all") caps.BINARY_REGULAR = caps.BINARY_OTC = true;
    if (value === "trading.forex" || value === "trading_and_gaming.all") caps.FOREX = true;
    if (value === "gaming.capabilities" || value === "trading_and_gaming.all") caps.GAMING = true;
    const record = { ...existing, userId: key, scopes, capabilities: caps, trading: Boolean(caps.BINARY_REGULAR || caps.BINARY_OTC || caps.FOREX), gaming: Boolean(caps.GAMING), grantedBy, grantedAt: new Date().toISOString() };
    map[key] = record; await this._saveAsync(map); this.#publishGranted(record); return record;
  }

  async revokeScopeAsync(userId, scope, { revokedBy = "founder" } = {}) {
    const value = String(scope || "").trim();
    if (!TradingEntitlements.SCOPES.includes(value)) { const e = new Error("INVALID_SCOPE"); e.code = "INVALID_SCOPE"; throw e; }
    const map = await this._allFresh(); const id = String(userId || "").trim();
    const key = Object.keys(map).find((candidate) => candidate.toLowerCase() === id.toLowerCase()) || id;
    if (!map[key]) return null;
    const scopes = (map[key].scopes || []).filter((item) => item !== value);
    if (value === "trading_and_gaming.all") scopes.splice(0, scopes.length);
    const caps = { ...(map[key].capabilities || {}) };
    if (value === "trading.binary" || value === "trading_and_gaming.all") caps.BINARY_REGULAR = caps.BINARY_OTC = false;
    if (value === "trading.forex" || value === "trading_and_gaming.all") caps.FOREX = false;
    if (value === "gaming.capabilities" || value === "trading_and_gaming.all") caps.GAMING = false;
    map[key] = { ...map[key], scopes, capabilities: caps, trading: Boolean(caps.BINARY_REGULAR || caps.BINARY_OTC || caps.FOREX), gaming: Boolean(caps.GAMING), revokedBy, revokedAt: new Date().toISOString() };
    await this._saveAsync(map); this.#publishRevoked(key, revokedBy); return { userId: key, scope: value, revoked: true, scopes };
  }

  hasScope(userId, scope) {
    const rec = this.get(userId); const scopes = Array.isArray(rec.scopes) ? rec.scopes : [];
    if (scopes.includes("trading_and_gaming.all") || scopes.includes(scope)) return true;
    if (scopes.length === 0) {
      if (scope === "trading.binary") return Boolean(rec.trading || rec.capabilities?.BINARY_REGULAR || rec.capabilities?.BINARY_OTC);
      if (scope === "trading.forex") return Boolean(rec.trading || rec.capabilities?.FOREX);
      if (scope === "gaming.capabilities") return Boolean(rec.gaming || rec.capabilities?.GAMING);
    }
    return false;
  }

  async revokeAsync(userId, { revokedBy = "founder" } = {}) {
    const id = String(userId || "").trim();
    const map = await this._allFresh();
    const key = Object.keys(map).find((k) => k.toLowerCase() === id.toLowerCase()) || id;
    if (!map[key]) return null;
    delete map[key];
    await this._saveAsync(map);
    this.#publishRevoked(key, revokedBy);
    return { userId: key, revoked: true };
  }

  async refresh() {
    if (typeof this.store?.readSectionStrictAsync === "function") {
      await this.store.readSectionStrictAsync("tradingEntitlements");
    } else if (typeof this.store?.readSectionAsync === "function") {
      await this.store.readSectionAsync("tradingEntitlements");
    }
    return this._all();
  }

  _resolveKey(userId) {
    // Alias-aware: callers may pass a single id OR a candidate array
    // [personId, username, ...] because grants are recorded under the string
    // the Founder typed (usually the username) while sessions present the
    // opaque person id first. First case-insensitive hit wins; miss stays
    // fail-closed (default deny record).
    const candidates = Array.isArray(userId) ? userId : [userId];
    const map = this._all();
    for (const candidate of candidates) {
      const raw = String(candidate || "").trim();
      if (!raw) continue;
      if (map[raw]) return raw;
      const lower = raw.toLowerCase();
      for (const k of Object.keys(map)) {
        if (k.toLowerCase() === lower) return k;
      }
    }
    const first = String(candidates.find((c) => String(c || "").trim()) || "").trim();
    return first;
  }

  get(userId) {
    const key = this._resolveKey(userId);
    const rec = key ? this._all()[key] : null;
    if (rec) {
      // backfill capabilities for legacy records
      if (!rec.capabilities) rec.capabilities = { BINARY_REGULAR: Boolean(rec.trading), BINARY_OTC: Boolean(rec.trading), FOREX: Boolean(rec.trading), GAMING: Boolean(rec.gaming) };
      if (!Array.isArray(rec.scopes)) rec.scopes = [...(rec.trading ? ["trading.binary", "trading.forex"] : []), ...(rec.gaming ? ["gaming.capabilities"] : [])];
      return rec;
    }
    const label = Array.isArray(userId)
      ? String(userId.find((c) => String(c || "").trim()) || "")
      : String(userId || "");
    return { userId: label, trading: false, gaming: false, capabilities: { BINARY_REGULAR: false, BINARY_OTC: false, FOREX: false, GAMING: false }, modes: null };
  }

  list() {
    return Object.values(this._all()).map(r=> this.get(r.userId));
  }

  can(userId, feature) {
    const rec = this.get(userId);
    const f = String(feature||"").toUpperCase();
    if (f === "TRADING") return rec.trading === true;
    if (f === "GAMING") return rec.gaming === true;
    if (f === "BINARY_REGULAR" || f === "BINARY-REGULAR") return Boolean(rec.capabilities?.BINARY_REGULAR);
    if (f === "BINARY_OTC" || f === "BINARY-OTC") return Boolean(rec.capabilities?.BINARY_OTC);
    if (f === "FOREX") return this.hasScope(userId, "trading.forex") || Boolean(rec.capabilities?.FOREX);
    if (f === "TRADING.BINARY") return this.hasScope(userId, "trading.binary");
    if (f === "TRADING.FOREX") return this.hasScope(userId, "trading.forex");
    if (f === "GAMING.CAPABILITIES") return this.hasScope(userId, "gaming.capabilities");
    if (f === "TRADING_AND_GAMING.ALL") return this.hasScope(userId, "trading_and_gaming.all");
    // legacy trading maps to forex+binary; preserve
    return false;
  }
}

export default TradingEntitlements;
