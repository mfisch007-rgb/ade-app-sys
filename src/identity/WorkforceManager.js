import crypto from "node:crypto";
import bcrypt from "bcryptjs";

const STORE_KEY = "ade:workforce:v1";
export const FOUNDER_BOOTSTRAP_KEY = "ade:workforce:founder-bootstrap:v1";
const BCRYPT_ROUNDS = 10;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;
const PIN_PATTERN = /^\d{6}$/;
const PASSWORD_MIN = 8;
const RECOVERY_CODE_COUNT = 5;
const RECOVERY_CODE_LENGTH = 10;
const INVITE_CODE_LENGTH = 12;
const INVITE_CODE_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz";

export const WORKFORCE_ROLES = Object.freeze({
  FOUNDER: 3,
  ADMIN: 2,
  OPERATOR: 2,
  ANALYST: 1,
  VIEWER: 1
});

export const WIZARD_ROLE = "OPERATOR";
export const DEFAULT_INVITE_WINDOW_DAYS = 7;

const ROLE_AUTHORITY = Object.freeze({
  FOUNDER: 4,
  ADMIN: 3,
  OPERATOR: 2,
  ANALYST: 1,
  VIEWER: 0
});

function authorityOf(role) {
  return ROLE_AUTHORITY[String(role || "").toUpperCase()] ?? -1;
}

export function roleLevel(role) {
  return WORKFORCE_ROLES[String(role || "").toUpperCase()] ?? 1;
}

export function isValidRole(role) {
  return Object.prototype.hasOwnProperty.call(WORKFORCE_ROLES, String(role || "").toUpperCase());
}

function hash(value) {
  return bcrypt.hashSync(String(value), BCRYPT_ROUNDS);
}

function verify(value, hashValue) {
  if (!hashValue) return false;
  try {
    return bcrypt.compareSync(String(value), hashValue);
  } catch {
    return false;
  }
}

function generateCode(length, alphabet) {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function workforceId(seq) {
  return `WRF-${String(seq).padStart(5, "0")}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

function hasPersons(state) {
  return Boolean(state && typeof state === "object" && state.persons && typeof state.persons === "object" && Object.keys(state.persons).length > 0);
}

function redact(person) {
  const inv = person.invitation || null;
    return {
      id: person.id,
      username: person.username,
      fullName: person.fullName,
      role: person.role,
      level: person.level,
      status: person.status,
      invitationPending: Boolean(inv),
      invitationCreatedAt: inv?.createdAt ?? null,
      invitationExpiresAt: typeof inv?.expiresAt === "number" ? new Date(inv.expiresAt).toISOString() : (inv?.expiresAt ?? null),
      invitationRemainingMs: typeof inv?.expiresAt === "number" ? Math.max(0, inv.expiresAt - Date.now()) : null,
      accessExpiryAt: person.accessExpiryAt ?? null,
      credentialVersion: person.credentialVersion,
      lastLoginAt: person.lastLoginAt ?? null,
      createdAt: person.createdAt,
      createdBy: person.createdBy ?? null,
      tenantId: person.tenantId ?? null,
      agentsGranted: Array.isArray(person.agentsGranted) ? person.agentsGranted : []
    };
}

export class WorkforceManager {
  constructor({ store, eventBus = null } = {}) {
    if (!store) {
      throw new Error("WorkforceManager requires a StorageProvider.");
    }
    this.store = store;
    this.eventBus = eventBus;
    this.#state = null;
    this.#ready = null;
  }

  #state = null;
  #ready = null;
  #provisionQueue = Promise.resolve();

  #audit(type, payload = {}) {
    try {
      this.eventBus?.publish?.("SECURITY_EVENT", { type, ...payload });
    } catch {}
  }

  #assertDurableStore() {
    if (
      typeof this.store?.isDurable === "function" &&
      this.store.isDurable() === false
    ) {
      throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
    }
  }

  async initialize() {
    if (this.#ready) return this.#ready;
    const pending = (async () => {
      this.#assertDurableStore();
      let state;
      try {
        state = await this.store.get(STORE_KEY, null);
      } catch {
        throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
      }
      if (!hasPersons(state)) {
        const recovered = await this.#recoverFounderBootstrap(state);
        if (recovered) state = recovered;
      }
      if (state === null) {
        state = { persons: {}, agents: {}, seq: 0 };
      }
      if (
        typeof state !== "object" ||
        typeof state.persons !== "object" ||
        typeof state.agents !== "object"
      ) {
        throw new Error("WORKFORCE_STORE_CORRUPT");
      }
      this.#state = state;
      return this;
    })();
    // A transient first read must not permanently poison this manager instance.
    // Share the in-flight initialisation across concurrent callers, but clear
    // only the rejected promise so the next request can retry the canonical
    // store. Successful initialisation remains cached as before.
    const ready = pending.catch((error) => {
      if (this.#ready === ready) this.#ready = null;
      throw error;
    });
    this.#ready = ready;
    return ready;
  }

  whenReady() {
    return this.#ready || this.initialize();
  }

  async #recoverFounderBootstrap(state) {
    if (hasPersons(state)) return state;
    let claim;
    try {
      claim = await this.store.get(FOUNDER_BOOTSTRAP_KEY, null);
    } catch {
      return state;
    }
    const claimed = claim?.state;
    if (!hasPersons(claimed)) return state;
    const founders = Object.values(claimed.persons).filter((p) => p?.role === "FOUNDER");
    if (founders.length !== 1) return state;
    try {
      await this.store.set(STORE_KEY, claimed);
    } catch {
      throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
    }
    this.#audit("WORKFORCE_FOUNDER_BOOTSTRAP_RECOVERED", { personId: founders[0].id });
    return claimed;
  }

  async #refreshState() {
    this.#assertDurableStore();
    let fresh;
    try {
      fresh = await this.store.get(STORE_KEY, null);
    } catch {
      throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
    }
    if (!hasPersons(fresh)) {
      const recovered = await this.#recoverFounderBootstrap(fresh);
      if (recovered) fresh = recovered;
    }
    if (fresh === null) return;
    if (
      typeof fresh !== "object" ||
      typeof fresh.persons !== "object" ||
      typeof fresh.agents !== "object"
    ) {
      throw new Error("WORKFORCE_STORE_CORRUPT");
    }
    this.#state = fresh;
  }

  async #ensureFreshState() {
    await this.whenReady();
    await this.#refreshState();
  }

  async #persist() {
    this.#assertDurableStore();
    try {
      await this.store.set(STORE_KEY, this.#state);
    } catch {
      // The in-memory record was mutated before the write. Restore from the
      // authoritative store when possible so a failed write never leaves a
      // phantom role/status change visible to the rest of the process.
      try {
        const fresh = await this.store.get(STORE_KEY, null);
        if (
          fresh &&
          typeof fresh === "object" &&
          typeof fresh.persons === "object" &&
          typeof fresh.agents === "object"
        ) {
          this.#state = fresh;
        }
      } catch {}
      throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
    }
  }

  #nextId() {
    this.#state.seq += 1;
    return workforceId(this.#state.seq);
  }

  #getPerson(id) {
    const person = this.#state.persons[id];
    if (!person) throw new Error("PERSON_NOT_FOUND");
    return person;
  }

  #effectiveStatus(person) {
    if (person.status !== "ACTIVE") return person.status;
    if (person.accessExpiryAt && Date.now() > person.accessExpiryAt) {
      return "EXPIRED";
    }
    return "ACTIVE";
  }

  #assertUsernameAvailable(username) {
    const normalized = String(username || "").trim().toLowerCase();
    if (!USERNAME_PATTERN.test(normalized)) {
      throw new Error("INVALID_USERNAME");
    }
    const exists = Object.values(this.#state.persons).some(
      (p) => p.username && p.username.toLowerCase() === normalized
    );
    if (exists) throw new Error("USERNAME_TAKEN");
    return normalized;
  }

  #assertPasswordStrength(password) {
    if (typeof password !== "string" || password.length < PASSWORD_MIN) {
      throw new Error("INVALID_PASSWORD");
    }
  }

  #assertPinFormat(pin) {
    if (typeof pin !== "string" || !PIN_PATTERN.test(pin)) {
      throw new Error("INVALID_PIN");
    }
  }

  #assertFullName(fullName) {
    if (typeof fullName !== "string" || fullName.trim().length < 2) {
      throw new Error("INVALID_FULL_NAME");
    }
  }

  #resolveActor(actor) {
    if (!actor) return null;
    if (typeof actor === "object") {
      return {
        id: actor.id ?? null,
        username: actor.username ?? null,
        role: String(actor.role || "").toUpperCase(),
        level: Number(actor.level) || roleLevel(actor.role),
        tenantId: actor.tenantId ?? null
      };
    }
    return this.#getPerson(actor);
  }

  #assertInviteAuthority(actor, role) {
    if (!actor) return;
    const actorAuthority = authorityOf(actor.role);
    const requestedAuthority = authorityOf(role);
    if (actorAuthority < ROLE_AUTHORITY.OPERATOR || requestedAuthority >= actorAuthority) {
      throw new Error("INSUFFICIENT_AUTHORIZATION");
    }
  }

  #assertCanManage(actor, target, { newRole = null } = {}) {
    if (target?.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    if (!actor) return;
    if (target && target.id === actor.id) throw new Error("SELF_MANAGEMENT_FORBIDDEN");
    const actorAuthority = authorityOf(actor.role);
    const targetAuthority = authorityOf(target?.role);
    if (actorAuthority < ROLE_AUTHORITY.ADMIN || targetAuthority > actorAuthority) {
      throw new Error("INSUFFICIENT_AUTHORIZATION");
    }
    if (newRole && authorityOf(newRole) >= actorAuthority) {
      throw new Error("INSUFFICIENT_AUTHORIZATION");
    }
    const actorTenant = this.#tenantOf(actor);
    const targetTenant = this.#tenantOf(target);
    if (actorTenant && targetTenant && actorTenant !== targetTenant) {
      throw new Error("CROSS_TENANT_FORBIDDEN");
    }
  }

  #assertLastAdminProtected(actor, target, { nextRole, nextStatus, nextExpiry } = {}) {
    if (!target || target.role !== "ADMIN" || this.#effectiveStatus(target) !== "ACTIVE") return;
    if (actor?.role === "FOUNDER") return;
    const staysAdmin = nextRole === undefined || nextRole === "ADMIN";
    const staysActive = nextStatus === undefined || nextStatus === "ACTIVE";
    const noExpiry = nextExpiry === undefined || nextExpiry === null;
    if (staysAdmin && staysActive && noExpiry) return;
    const activeAdmins = Object.values(this.#state.persons).filter(
      (person) => person.role === "ADMIN" && this.#effectiveStatus(person) === "ACTIVE"
    );
    if (activeAdmins.length <= 1) throw new Error("LAST_ADMIN_PROTECTED");
  }

  #tenantOf(person) {
    return String(person && person.tenantId ? person.tenantId : "").trim() || null;
  }

  #assertTenantScope(person, tenantId) {
    if (!tenantId) return;
    if (!person || this.#tenantOf(person) !== String(tenantId)) {
      throw new Error("CROSS_TENANT_FORBIDDEN");
    }
  }

  #filterByTenant(persons, tenantId) {
    if (!tenantId) return persons;
    return persons.filter((p) => this.#tenantOf(p) === String(tenantId));
  }

  async listPersons(context = {}) {
    await this.#ensureFreshState();
    return Object.values(this.#state.persons)
      .filter((p) => this.#filterByTenant([p], context.tenantId).length > 0)
      .map(redact)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.username.localeCompare(b.username));
  }

  async getPerson(id, context = {}) {
    await this.#ensureFreshState();
    const person = this.#getPerson(id);
    this.#assertTenantScope(person, context.tenantId);
    return redact(person);
  }

  async getPersonRecord(id, context = {}) {
    await this.#ensureFreshState();
    const person = this.#getPerson(id);
    this.#assertTenantScope(person, context.tenantId);
    return { ...person };
  }

  async getPersonByUsername(username, context = {}) {
    await this.#ensureFreshState();
    const normalized = String(username || "").trim().toLowerCase();
    const person = Object.values(this.#state.persons).find(
      (p) => p.username && p.username.toLowerCase() === normalized
    );
    if (!person) return null;
    this.#assertTenantScope(person, context.tenantId);
    return { ...person };
  }

  async personCount(context = {}) {
    await this.#ensureFreshState();
    return Object.values(this.#state.persons).filter((p) => this.#filterByTenant([p], context.tenantId).length > 0).length;
  }

  async provisionFounder({ fullName, username, password, pin } = {}) {
    // In-process serialization plus an atomic create-if-absent claim prevents
    // two instances from both observing an empty workforce and creating a
    // Founder. The claim holds the full bootstrap document so a crash between
    // claim and canonical persistence is recoverable on the next read.
    const run = this.#provisionQueue.then(async () => {
      await this.#ensureFreshState();
      if (Object.keys(this.#state.persons).length > 0) {
        throw new Error("FOUNDER_ALREADY_PROVISIONED");
      }
      this.#assertFullName(fullName);
      const normalizedUsername = this.#assertUsernameAvailable(username);
      this.#assertPasswordStrength(password);
      this.#assertPinFormat(pin);
      const nextSeq = Number(this.#state.seq || 0) + 1;
      const id = workforceId(nextSeq);
      const now = new Date().toISOString();
      const founder = {
        id,
        username: normalizedUsername,
        fullName: fullName.trim(),
        role: "FOUNDER",
        level: roleLevel("FOUNDER"),
        status: "ACTIVE",
        tenantId: null,
        passwordHash: hash(password),
        pinHash: hash(pin),
        recoveryHashes: [],
        invitation: null,
        accessExpiryAt: null,
        credentialVersion: 1,
        createdAt: now,
        createdBy: null,
        lastLoginAt: null,
        updatedAt: now,
        note: "Founder"
      };
      const candidate = {
        persons: { ...this.#state.persons, [id]: founder },
        agents: { ...this.#state.agents },
        seq: nextSeq
      };

      let claimResult = null;
      let atomic = typeof this.store.insertIfAbsent === "function";
      if (atomic) {
        try {
          claimResult = await this.store.insertIfAbsent(FOUNDER_BOOTSTRAP_KEY, {
            version: 1,
            personId: id,
            claimedAt: now,
            state: candidate
          });
        } catch (error) {
          if (/insertIfAbsent\(\) not implemented/.test(String(error?.message || ""))) {
            atomic = false;
          } else {
            throw error;
          }
        }
      }

      if (atomic) {
        if (!claimResult?.claimed) {
          await this.#refreshState();
          if (Object.keys(this.#state.persons).length > 0) {
            throw new Error("FOUNDER_ALREADY_PROVISIONED");
          }
          const claimedState = claimResult?.value?.state;
          if (hasPersons(claimedState)) {
            try {
              await this.store.set(STORE_KEY, claimedState);
              this.#state = claimedState;
            } catch {
              throw new Error("WORKFORCE_STORAGE_UNAVAILABLE");
            }
          }
          throw new Error("FOUNDER_ALREADY_PROVISIONED");
        }
        this.#state = candidate;
      } else {
        this.#state.persons[id] = founder;
        this.#state.seq = nextSeq;
      }

      try {
        await this.#persist();
      } catch (error) {
        if (atomic) this.#state = { persons: {}, agents: {}, seq: 0 };
        throw error;
      }
      this.#audit("WORKFORCE_FOUNDER_PROVISIONED", { personId: id });
      return redact(this.#state.persons[id]);
    });
    this.#provisionQueue = run.then(() => {}, () => {});
    return run;
  }

  async invite({ fullName, role = "OPERATOR", expiresInDays = DEFAULT_INVITE_WINDOW_DAYS, createdBy = null, actor = null } = {}) {
    await this.#ensureFreshState();
    this.#assertFullName(fullName);
    const normalizedRole = String(role || "").toUpperCase();
    if (!isValidRole(normalizedRole) || normalizedRole === "FOUNDER") {
      throw new Error("INVALID_ROLE");
    }
    const actorRecord = this.#resolveActor(actor);
    this.#assertInviteAuthority(actorRecord, normalizedRole);
    const days = Number(expiresInDays);
    if (!Number.isFinite(days) || days <= 0 || days > 90) {
      throw new Error("INVALID_INVITE_WINDOW");
    }
    const code = generateCode(INVITE_CODE_LENGTH, INVITE_CODE_ALPHABET);
    const id = this.#nextId();
    const now = new Date().toISOString();
    const expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;
    this.#state.persons[id] = {
      id,
      username: null,
      fullName: fullName.trim(),
        role: normalizedRole,
        level: roleLevel(normalizedRole),
        status: "INVITED",
        tenantId: actorRecord?.tenantId ?? null,
        passwordHash: null,
      pinHash: null,
      recoveryHashes: [],
      invitation: {
        codeHash: hash(code),
        createdAt: now,
        expiresAt
      },
      accessExpiryAt: null,
      credentialVersion: 1,
      createdAt: now,
      createdBy: createdBy || actorRecord?.username || null,
      lastLoginAt: null,
      updatedAt: now,
      note: "Invited"
    };
    await this.#persist();
    this.#audit("WORKFORCE_INVITATION_ISSUED", { personId: id, role: normalizedRole });
    return { person: redact(this.#state.persons[id]), inviteCode: code };
  }

  async acceptInvitation({ code, fullName, username, password, pin } = {}) {
    await this.#ensureFreshState();
    if (!code) throw new Error("INVITATION_CODE_REQUIRED");
    this.#assertFullName(fullName);
    const normalizedUsername = this.#assertUsernameAvailable(username);
    this.#assertPasswordStrength(password);
    this.#assertPinFormat(pin);
    const person = Object.values(this.#state.persons).find(
      (p) => p.status === "INVITED" && p.invitation && verify(code, p.invitation.codeHash)
    );
    if (!person) throw new Error("INVITATION_INVALID");
    if (person.invitation.expiresAt && Date.now() > person.invitation.expiresAt) {
      throw new Error("INVITATION_EXPIRED");
    }
    const now = new Date().toISOString();
    person.username = normalizedUsername;
    person.fullName = fullName.trim();
    person.passwordHash = hash(password);
    person.pinHash = hash(pin);
    person.recoveryHashes = [];
    person.invitation = null;
    person.status = "ACTIVE";
    person.credentialVersion += 1;
    person.updatedAt = now;
    person.note = "Accepted invitation";
    await this.#persist();
    this.#audit("WORKFORCE_INVITATION_ACCEPTED", { personId: person.id, role: person.role });
    return redact(person);
  }

  async authenticate(username, password, context = {}) {
    await this.#ensureFreshState();
    const normalized = String(username || "").trim().toLowerCase();
    let storedId = null;
    let stored = null;
    for (const [id, p] of Object.entries(this.#state.persons)) {
      if (p.username && p.username.toLowerCase() === normalized) {
        if (context.tenantId && this.#tenantOf(p) !== String(context.tenantId)) continue;
        storedId = id;
        stored = p;
        break;
      }
    }
    if (!stored) {
      this.#audit("AUTHENTICATION_FAILED", { username: String(username || "") });
      return null;
    }
    if (this.#effectiveStatus(stored) !== "ACTIVE") {
      this.#audit("AUTHENTICATION_FAILED", { subject: stored.username, reason: "ACCOUNT_NOT_ACTIVE" });
      return null;
    }
    if (!verify(password, stored.passwordHash)) {
      this.#audit("AUTHENTICATION_FAILED", { subject: stored.username, reason: "INVALID_PASSWORD" });
      return null;
    }
    stored.lastLoginAt = new Date().toISOString();
    stored.updatedAt = stored.lastLoginAt;
    await this.#persist();
    this.#audit("WORKFORCE_LOGIN", { subject: stored.username, role: stored.role, personId: stored.id });
    return redact(stored);
  }

  async verifyPin(personId, pin, context = {}) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    let tenantOk = true;
    try {
      this.#assertTenantScope(person, context.tenantId);
    } catch {
      tenantOk = false;
    }
    if (!tenantOk) return false;
    if (this.#effectiveStatus(person) !== "ACTIVE") return false;
    const valid = verify(pin, person.pinHash);
    if (!valid) {
      this.#audit("PIN_VERIFICATION_FAILED", { subject: person.username });
    } else {
      person.lastPinAt = new Date().toISOString();
      person.updatedAt = person.lastPinAt;
      await this.#persist();
    }
    return valid;
  }

  async verifyRecoveryCode(username, code) {
    await this.#ensureFreshState();
    const normalized = String(username || "").trim().toLowerCase();
    const person = Object.values(this.#state.persons).find(
      (p) => p.username && p.username.toLowerCase() === normalized
    );
    if (!person) return false;
    if (this.#effectiveStatus(person) !== "ACTIVE") return false;
    return verify(code, person.recoveryHashes.find((c) => verify(code, c)) || null);
  }

  async rotateRecoveryCodes(personId, actorId = null) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    if (actorId && actorId !== person.id) {
      const actor = this.#getPerson(actorId);
      if (!["FOUNDER", "ADMIN", "OPERATOR"].includes(actor.role)) {
        throw new Error("INSUFFICIENT_AUTHORIZATION");
      }
      const actorTenant = this.#tenantOf(actor);
      const personTenant = this.#tenantOf(person);
      if (actorTenant && personTenant && actorTenant !== personTenant) {
        throw new Error("CROSS_TENANT_FORBIDDEN");
      }
    }
    const codes = [];
    const hashes = [];
    for (let i = 0; i < RECOVERY_CODE_COUNT; i += 1) {
      const code = generateCode(RECOVERY_CODE_LENGTH, INVITE_CODE_ALPHABET);
      codes.push(code);
      hashes.push(hash(code));
    }
    person.recoveryHashes = hashes;
    person.credentialVersion += 1;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("RECOVERY_CODES_ROTATED", { subject: person.username });
    return { codes };
  }

  async changePassword(personId, currentPassword, newPassword) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    if (!verify(currentPassword, person.passwordHash)) {
      throw new Error("CURRENT_PASSWORD_INVALID");
    }
    this.#assertPasswordStrength(newPassword);
    person.passwordHash = hash(newPassword);
    person.credentialVersion += 1;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("PASSWORD_CHANGED", { subject: person.username });
    return true;
  }

  async changePin(personId, currentPassword, newPin) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    if (!verify(currentPassword, person.passwordHash)) {
      throw new Error("CURRENT_PASSWORD_INVALID");
    }
    this.#assertPinFormat(newPin);
    person.pinHash = hash(newPin);
    person.credentialVersion += 1;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("PIN_CHANGED", { subject: person.username });
    return true;
  }

  async imposePin(personId, actorId, newPin) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    const actor = this.#resolveActor(actorId);
    if (person.id === (actor?.id ?? null)) {
      throw new Error("USE_SELF_SERVICE_CHANGE");
    }
    if (person.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    this.#assertCanManage(actor, person);
    this.#assertPinFormat(newPin);
    person.pinHash = hash(newPin);
    person.credentialVersion += 1;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("PIN_IMPOSED_BY_ADMIN", { subject: person.username, by: actor?.username ?? null });
    return true;
  }

  async resetPassword(personId, actorId, newPassword) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    const actor = this.#resolveActor(actorId);
    if (person.id === (actor?.id ?? null)) {
      throw new Error("USE_SELF_SERVICE_CHANGE");
    }
    if (person.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    this.#assertCanManage(actor, person);
    this.#assertPasswordStrength(newPassword);
    person.passwordHash = hash(newPassword);
    person.credentialVersion += 1;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("PASSWORD_RESET_BY_ADMIN", { subject: person.username, by: actor?.username ?? null });
    return true;
  }

  async recoverPassword(username, recoveryCode, newPassword) {
    await this.#ensureFreshState();
    const person = Object.values(this.#state.persons).find(
      (p) => p.username && String(username || "").trim().toLowerCase() === p.username.toLowerCase()
    );
    if (!person) throw new Error("RECOVERY_FAILED");
    if (this.#effectiveStatus(person) !== "ACTIVE") throw new Error("ACCOUNT_NOT_ACTIVE");
    this.#assertPasswordStrength(newPassword);
    const stored = this.#getPerson(person.id);
    const idx = stored.recoveryHashes.findIndex((c) => verify(recoveryCode, c));
    if (idx === -1) throw new Error("RECOVERY_FAILED");
    stored.recoveryHashes.splice(idx, 1);
    stored.passwordHash = hash(newPassword);
    stored.credentialVersion += 1;
    stored.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("PASSWORD_RECOVERED", { subject: person.username });
    return true;
  }

  async changeRole(personId, newRole, actorId) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    const actor = this.#resolveActor(actorId);
    if (person.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    const normalizedRole = String(newRole || "").toUpperCase();
    if (!isValidRole(normalizedRole) || normalizedRole === "FOUNDER") {
      throw new Error("INVALID_ROLE");
    }
    this.#assertCanManage(actor, person, { newRole: normalizedRole });
    this.#assertLastAdminProtected(actor, person, { nextRole: normalizedRole });
    person.role = normalizedRole;
    person.level = roleLevel(normalizedRole);
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("WORKFORCE_ROLE_CHANGED", { subject: person.username, role: normalizedRole, by: actor?.username ?? null });
    return redact(person);
  }

  async setStatus(personId, status, actorId) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    const actor = this.#resolveActor(actorId);
    if (person.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    if (!["ACTIVE", "SUSPENDED", "REVOKED"].includes(status)) {
      throw new Error("INVALID_STATUS");
    }
    this.#assertCanManage(actor, person);
    this.#assertLastAdminProtected(actor, person, { nextStatus: status });
    person.status = status;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("WORKFORCE_STATUS_CHANGED", { subject: person.username, status, by: actor?.username ?? null });
    return redact(person);
  }

  async setExpiry(personId, accessExpiryAt, actorId) {
    await this.#ensureFreshState();
    const person = this.#getPerson(personId);
    const actor = this.#resolveActor(actorId);
    if (person.role === "FOUNDER") throw new Error("FOUNDER_PROTECTED");
    let expiry = null;
    if (accessExpiryAt === null) {
      expiry = null;
    } else {
      const t = new Date(accessExpiryAt).getTime();
      if (!Number.isFinite(t)) throw new Error("INVALID_EXPIRY");
      if (t <= Date.now()) throw new Error("EXPIRY_MUST_BE_FUTURE");
      expiry = t;
    }
    this.#assertCanManage(actor, person);
    this.#assertLastAdminProtected(actor, person, { nextExpiry: expiry });
    person.accessExpiryAt = expiry;
    person.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("ACCESS_EXPIRY_SET", { subject: person.username, accessExpiryAt: person.accessExpiryAt, by: actor?.username ?? null });
    return redact(person);
  }

  async createAgent({ name, purpose, createdBy = null, tenantId = null } = {}) {
    await this.#ensureFreshState();
    if (typeof name !== "string" || name.trim().length < 2) {
      throw new Error("INVALID_AGENT_NAME");
    }
    if (typeof purpose !== "string" || purpose.trim().length < 3) {
      throw new Error("INVALID_AGENT_PURPOSE");
    }
    const id = this.#nextId();
    const now = new Date().toISOString();
    this.#state.agents[id] = {
      id,
      name: name.trim(),
        purpose: purpose.trim(),
        status: "ACTIVE",
        tenantId: tenantId || null,
        createdAt: now,
      createdBy: createdBy || null,
      lastUsedAt: null
    };
    await this.#persist();
    this.#audit("AGENT_IDENTITY_CREATED", { agentId: id, name: this.#state.agents[id].name });
    return { ...this.#state.agents[id] };
  }

  async updateAgent(agentId, patch, actorId = null, context = {}) {
    await this.#ensureFreshState();
    const agent = this.#state.agents[agentId];
    if (!agent) throw new Error("AGENT_NOT_FOUND");
    this.#assertTenantScope(agent, context.tenantId);
    if (typeof patch.name === "string" && patch.name.trim().length >= 2) {
      agent.name = patch.name.trim();
    }
    if (patch.purpose !== undefined) {
      if (typeof patch.purpose !== "string" || patch.purpose.trim().length < 3) {
        throw new Error("INVALID_AGENT_PURPOSE");
      }
      agent.purpose = patch.purpose.trim();
    }
    if (patch.status !== undefined) {
      if (!["ACTIVE", "SUSPENDED"].includes(patch.status)) {
        throw new Error("INVALID_AGENT_STATUS");
      }
      agent.status = patch.status;
    }
    agent.updatedAt = new Date().toISOString();
    await this.#persist();
    this.#audit("AGENT_IDENTITY_UPDATED", { agentId, by: actorId });
    return { ...agent };
  }

  async markAgentUsed(agentId, context = {}) {
    await this.#ensureFreshState();
    const agent = this.#state.agents[agentId];
    if (!agent) return null;
    this.#assertTenantScope(agent, context.tenantId);
    agent.lastUsedAt = new Date().toISOString();
    await this.#persist();
    return { ...agent };
  }

  async listAgents(context = {}) {
    await this.#ensureFreshState();
    return Object.values(this.#state.agents)
      .filter((a) => this.#filterByTenant([a], context.tenantId).length > 0)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  stats(context = {}) {
    const persons = Object.values(this.#state?.persons || {}).filter((p) =>
      this.#filterByTenant([p], context.tenantId).length > 0
    );
    const agents = Object.values(this.#state?.agents || {}).filter((a) =>
      this.#filterByTenant([a], context.tenantId).length > 0
    );
    return {
      total: persons.length,
      active: persons.filter((p) => p.status === "ACTIVE").length,
      invited: persons.filter((p) => p.status === "INVITED").length,
      suspended: persons.filter((p) => p.status === "SUSPENDED").length,
      revoked: persons.filter((p) => p.status === "REVOKED").length,
      expired: persons.filter((p) => this.#effectiveStatus(p) === "EXPIRED").length,
      agents: agents.length,
      founderProvisioned: persons.some((p) => p.role === "FOUNDER")
    };
  }
}

export default WorkforceManager;