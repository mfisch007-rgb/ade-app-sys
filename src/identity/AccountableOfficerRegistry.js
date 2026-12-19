/**
 * Canonical PROCARTA accountable-officer allowlist.
 * Environment IDs are immutable bootstrap floor; Founder grants are persisted
 * in runtimeConfig.settings and survive process restarts.
 */
const SETTING_KEY = "procartaAccountableOfficerIds";

function cleanIds(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter((value) => value.length > 0 && value.length <= 128))];
}

export function isProcartaApprovalAllowed({ approverId, submittedById, liveLevel, accountableOfficerIds } = {}) {
  const id = String(approverId || "").trim();
  const submitter = String(submittedById || "").trim();
  const level = Number(liveLevel);
  const allowed = new Set(cleanIds(accountableOfficerIds));
  return Boolean(id && submitter && id !== submitter && Number.isFinite(level) && level >= 2 && allowed.has(id));
}

export class AccountableOfficerRegistry {
  constructor({ runtimeConfig, eventBus = null, env = process.env } = {}) {
    if (!runtimeConfig) throw new Error("AccountableOfficerRegistry requires runtimeConfig.");
    this.runtimeConfig = runtimeConfig;
    this.eventBus = eventBus;
    this.env = env;
  }

  bootstrapIds() {
    return cleanIds(String(this.env.PROCARTA_ACCOUNTABLE_OFFICER_IDS || "").split(","));
  }

  async list() {
    const settings = await this.runtimeConfig.readSectionStrictAsync("settings");
    const grantedIds = cleanIds(settings?.[SETTING_KEY]);
    const bootstrapIds = this.bootstrapIds();
    return { bootstrapIds, grantedIds, effectiveIds: cleanIds([...bootstrapIds, ...grantedIds]) };
  }

  async isAllowed(personId) {
    const state = await this.list();
    return state.effectiveIds.includes(String(personId || "").trim());
  }

  async grant(personId, actor) {
    const id = String(personId || "").trim();
    if (!id || id.length > 128) throw new Error("ACCOUNTABLE_OFFICER_ID_INVALID");
    const state = await this.list();
    if (state.bootstrapIds.includes(id) || state.grantedIds.includes(id)) return state;
    await this.runtimeConfig.writeAsync("settings", SETTING_KEY, [...state.grantedIds, id]);
    await this.runtimeConfig.flush();
    this.#audit("PROCARTA_ACCOUNTABLE_OFFICER_GRANTED", id, actor);
    return this.list();
  }

  async revoke(personId, actor) {
    const id = String(personId || "").trim();
    if (!id || id.length > 128) throw new Error("ACCOUNTABLE_OFFICER_ID_INVALID");
    const state = await this.list();
    if (state.bootstrapIds.includes(id)) throw new Error("ACCOUNTABLE_OFFICER_BOOTSTRAP_PROTECTED");
    if (!state.grantedIds.includes(id)) throw new Error("ACCOUNTABLE_OFFICER_NOT_GRANTED");
    await this.runtimeConfig.writeAsync("settings", SETTING_KEY, state.grantedIds.filter((candidate) => candidate !== id));
    await this.runtimeConfig.flush();
    this.#audit("PROCARTA_ACCOUNTABLE_OFFICER_REVOKED", id, actor);
    return this.list();
  }

  #audit(type, officerId, actor) {
    if (!this.eventBus || typeof this.eventBus.publish !== "function") {
      throw new Error("ACCOUNTABLE_OFFICER_AUDIT_UNAVAILABLE");
    }
    this.eventBus.publish("SECURITY_EVENT", {
      type, officerId, actorId: String(actor?.id || ""),
      actorUsername: String(actor?.username || ""), at: new Date().toISOString()
    });
  }
}

export default AccountableOfficerRegistry;
