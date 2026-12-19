import crypto from "node:crypto";
import { authRateLimit } from "../security/RateLimiter.js";
import { validateRoleInvitation } from "../identity/RoleInvitationAuthority.js";
import { ACCESS_PRODUCTS } from "../commerce/AccessAdministration.js";

function parseBearer(req) {
  const header = String(req.get("authorization") || "");
  if (header.startsWith("Bearer ")) {
    const token = header.slice(7);
    if (token) return token;
  }
  // Single-authority fallback: SameSite=Lax session cookie set at login/PIN.
  try {
    const fromCookie = String(req.cookies?.[SESSION_COOKIE_NAME] || req.headers?.["x-ade-token"] || "").trim();
    if (fromCookie) return fromCookie;
  } catch {}
  return null;
}

const SESSION_COOKIE_NAME = "ade_token";

export function registerIdentityRoutes({
  app,
  identity,
  workforce,
  announcements,
  accessAdministration = null,
  commercialEntitlement = null,
  auditStore,
  runtimeMode = "COMMUNITY",
  requireDurableStorage = null,
  accountableOfficerRegistry = null
} = {}) {
  if (!app || !workforce) {
    throw new Error("registerIdentityRoutes requires app and workforce.");
  }
  const gate = typeof requireDurableStorage === "function" ? requireDurableStorage : (req, res, next) => next();

  const isStorageFailure = (error) => {
    const code = String(error?.message || "");
    return (
      code === "WORKFORCE_STORAGE_UNAVAILABLE" ||
      code === "WORKFORCE_STORE_CORRUPT" ||
      code === "STORAGE_READ_FAILED" ||
      code === "STORAGE_WRITE_FAILED"
    );
  };
  const storageUnavailable = (res) =>
    res.status(503).json({
      success: false,
      error: "AUTH_STORAGE_UNAVAILABLE",
      message:
        "Authentication storage is unavailable. Sign-in is blocked to prevent false credential failures while identity state cannot be verified."
    });

  const elevatedRoles = ["FOUNDER", "ADMIN", "OPERATOR"];

  // Single-authority session cookies: PIN elevation atomically swaps the
  // session cookie set so a base and an elevated session never coexist.
  // SameSite=Lax on every session cookie; logout purges all of them.
  const SESSION_COOKIE = "ade_token";
  const ELEVATED_COOKIE = "ade_elevated";
  const cookieOpts = (maxAgeMs) => ({
    httpOnly: true,
    sameSite: "lax",
    secure: String(process.env.VERCEL_ENV || process.env.NODE_ENV || "").toLowerCase() === "production",
    path: "/",
    ...(Number.isFinite(maxAgeMs) && maxAgeMs > 0 ? { maxAge: Math.floor(maxAgeMs) } : {})
  });
  const setSessionCookies = (res, session, { pinVerified = false } = {}) => {
    try {
      const maxAgeMs = Number(session?.expiresIn) > 0 ? Number(session.expiresIn) * 1000 : null;
      res.cookie(SESSION_COOKIE, session.token, cookieOpts(maxAgeMs));
      if (pinVerified) res.cookie(ELEVATED_COOKIE, "1", cookieOpts(maxAgeMs));
      else res.clearCookie(ELEVATED_COOKIE, { path: "/" });
    } catch {}
  };
  const clearSessionCookies = (res) => {
    try {
      res.clearCookie(SESSION_COOKIE, { path: "/" });
      res.clearCookie(ELEVATED_COOKIE, { path: "/" });
    } catch {}
  };

  function issueWorkforceSession(person, { pinVerified = false, levelOverride = null } = {}) {
    const level = levelOverride ?? person.level;
    return identity.issueSession({
      subject: person.username,
      tier: "COMMUNITY",
      level,
      persona: "WORKFORCE",
      edition: runtimeMode,
      metadata: {
        role: person.role,
        personId: person.id,
        pinVerified: Boolean(pinVerified)
      }
    });
  }

  async function loadAuthenticated(req, res, next) {
    const token = parseBearer(req);
    if (!token) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    let claims;
    try {
      claims = identity.verifySession(token);
    } catch (error) {
      return res.status(401).json({ success: false, error: error.message });
    }
    const persona = String(claims.persona || "").toUpperCase();
    const legacyAdmin = persona === "ADMIN" && Number(claims.level) >= 2;
    if (persona !== "WORKFORCE") {
      if (!legacyAdmin) {
        return res.status(401).json({ success: false, error: "WORKFORCE_SESSION_REQUIRED" });
      }
      req.token = token;
      req.claims = { ...claims, pinVerified: true };
      req.person = {
        id: null,
        username: String(claims.sub || "admin"),
        fullName: "Legacy Administrator",
        role: "ADMIN",
        level: Number(claims.level) || 2,
        status: "ACTIVE",
        accessExpiryAt: null
      };
      req.workforceToken = token;
      return next();
    }
    const personId = claims.personId || claims.sub;
    let person;
    try {
      person = await workforce.getPersonRecord(personId);
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      // Shared bridge fallback: the opaque person id can be missing (tokens
      // that carry only the username subject) or stale (record re-created).
      // Fall back to exact username lookup before declaring the miss, so a
      // valid Founder identity still resolves after reload-like reconstruction.
      if (claims.sub) {
        try {
          const byName = await workforce.getPersonByUsername(claims.sub);
          if (byName) person = byName;
          else return res.status(401).json({ success: false, error: "PERSON_NOT_FOUND" });
        } catch (fallbackError) {
          if (isStorageFailure(fallbackError)) return storageUnavailable(res);
          return res.status(401).json({ success: false, error: "PERSON_NOT_FOUND" });
        }
      } else {
        return res.status(401).json({ success: false, error: "PERSON_NOT_FOUND" });
      }
    }
    if (person.status !== "ACTIVE") {
      return res.status(403).json({ success: false, error: "ACCOUNT_NOT_ACTIVE", status: person.status });
    }
    if (person.accessExpiryAt && Date.now() > person.accessExpiryAt) {
      return res.status(403).json({ success: false, error: "ACCESS_EXPIRED" });
    }
    req.token = token;
    req.claims = claims;
    req.person = person;
    req.workforceToken = token;
    return next();
  }

  function requireElevatedPin(req, res, next) {
    if (req.claims?.pinVerified !== true) {
      return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED" });
    }
    return next();
  }

  async function requireVerifiedFounder(req, res, next) {
    try {
      const actor = req.person;
      if (!actor || actor.id == null || String(actor.username || "") !== "founder" ||
          String(actor.role || "").toUpperCase() !== "FOUNDER" ||
          String(actor.status || "").toUpperCase() !== "ACTIVE" ||
          req.claims?.pinVerified !== true) {
        return res.status(403).json({ success: false, error: "FOUNDER_ONLY" });
      }
      const liveFounder = await workforce.getPersonByUsername("founder");
      if (!liveFounder || String(liveFounder.username || "") !== "founder" ||
          String(liveFounder.role || "").toUpperCase() !== "FOUNDER" ||
          String(liveFounder.status || "").toUpperCase() !== "ACTIVE" ||
          String(liveFounder.id) !== String(actor.id)) {
        return res.status(403).json({ success: false, error: "FOUNDER_IDENTITY_MISMATCH" });
      }
      req.person = liveFounder;
      return next();
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      return res.status(403).json({ success: false, error: "FOUNDER_ONLY" });
    }
  }

  async function requireWorkforceAdmin(req, res, next) {
    const token = parseBearer(req);
    if (!token) {
      return res.status(401).json({ success: false, error: "Authentication required" });
    }
    let claims;
    try {
      claims = identity.verifySession(token);
    } catch (error) {
      return res.status(401).json({ success: false, error: error.message });
    }
    const legacyAdmin =
      String(claims.persona || "").toUpperCase() === "ADMIN" &&
      Number(claims.level) >= 2;
    if (legacyAdmin) {
      req.claims = claims;
      // Synthesize the same legacy person record as loadAuthenticated so
      // downstream handlers (createdBy username, actor id) behave exactly
      // as they did before workforce-mutating routes were admin-guarded.
      req.person = {
        id: null,
        username: String(claims.sub || "admin"),
        fullName: "Legacy Administrator",
        role: "ADMIN",
        level: Number(claims.level) || 2,
        status: "ACTIVE",
        accessExpiryAt: null
      };
      return next();
    }
    if (String(claims.persona || "").toUpperCase() !== "WORKFORCE") {
      return res.status(403).json({ success: false, error: "INSUFFICIENT_AUTHORIZATION" });
    }
    const personId = claims.personId || claims.sub;
    let person;
    try {
      person = await workforce.getPersonRecord(personId);
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      return res.status(403).json({ success: false, error: "INSUFFICIENT_AUTHORIZATION" });
    }
    if (person.status !== "ACTIVE") {
      return res.status(403).json({ success: false, error: "ACCOUNT_NOT_ACTIVE" });
    }
    if (Number(person.accessExpiryAt) > 0 && Date.now() > Number(person.accessExpiryAt)) {
      return res.status(403).json({ success: false, error: "ACCESS_EXPIRED" });
    }
    if (claims.pinVerified !== true) {
      return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED" });
    }
    if (!elevatedRoles.includes(person.role)) {
      return res.status(403).json({ success: false, error: "INSUFFICIENT_AUTHORIZATION" });
    }
    req.claims = claims;
    req.person = person;
    return next();
  }

  const routeError = (res, error, fallback = "REQUEST_FAILED") => {
    if (isStorageFailure(error)) return storageUnavailable(res);
    const statusMap = {
      PERSON_NOT_FOUND: 404,
      INVALID_PASSWORD: 400,
      INVALID_PIN: 400,
      INVALID_USERNAME: 400,
      INVALID_FULL_NAME: 400,
      USERNAME_TAKEN: 409,
      CURRENT_PASSWORD_INVALID: 401,
      RECOVERY_FAILED: 401,
      ACCOUNT_NOT_ACTIVE: 403,
      FOUNDER_PROTECTED: 403,
      FOUNDER_ALREADY_PROVISIONED: 409,
      INVALID_ROLE: 400,
      INVALID_STATUS: 400,
      INVALID_EXPIRY: 400,
      EXPIRY_MUST_BE_FUTURE: 400,
      INVALID_INVITE_WINDOW: 400,
      INVITATION_INVALID: 403,
      INVITATION_EXPIRED: 403,
      INVALID_AGENT_NAME: 400,
      INVALID_AGENT_PURPOSE: 400,
      INVALID_AGENT_STATUS: 400,
      AGENT_NOT_FOUND: 404,
      ANNOUNCEMENT_NOT_FOUND: 404,
      ANNOUNCEMENT_TITLE_REQUIRED: 400,
      ANNOUNCEMENT_IMAGE_INVALID: 400,
      ANNOUNCEMENT_IMAGE_TOO_LARGE: 413,
      ANNOUNCEMENT_CONTACT_INVALID: 400,
      ANNOUNCEMENT_LINK_INVALID: 400,
      ANNOUNCEMENT_EXPIRY_INVALID: 400,
      USE_SELF_SERVICE_CHANGE: 400,
      SELF_MANAGEMENT_FORBIDDEN: 403,
      LAST_ADMIN_PROTECTED: 403,
      ELEVATED_PIN_REQUIRED: 403,
      INSUFFICIENT_AUTHORIZATION: 403,
      ACCOUNT_REQUIRED: 400,
      ACCOUNT_NOT_FOUND: 404,
      ACCESS_PRODUCT_INVALID: 400,
      ACCESS_TIER_INVALID: 400,
      ACCESS_TIER_NOT_PERMITTED: 403,
      ACCESS_WINDOW_INVALID: 400,
      TRIAL_WINDOW_INVALID: 400,
      ACCESS_WINDOW_EXCEEDED: 409,
      TRIAL_WINDOW_EXCEEDED: 409,
      ACCESS_GRANT_NOT_FOUND: 404,
      ACCESS_GRANT_NOT_ACTIVE: 409,
      ACCESS_GRANT_ALREADY_REVOKED: 409,
      ACCESS_GRANT_SUPERSEDED: 409,
      SELF_GRANT_FORBIDDEN: 403,
      FOUNDER_ACCESS_INHERENT: 403,
      REASON_REQUIRED: 400,
      APPROVAL_IDENTITY_REQUIRED: 400,
      ACCESS_STORAGE_UNAVAILABLE: 503,
      ACCESS_STORE_CORRUPT: 503,
      WORKFORCE_STORAGE_UNAVAILABLE: 503,
      WORKFORCE_STORE_CORRUPT: 503,
      STORAGE_READ_FAILED: 503,
      STORAGE_WRITE_FAILED: 503
    };
    const code = error?.message || fallback;
    const status = statusMap[code] ?? 400;
    return res.status(status).json({ success: false, error: code });
  };

  const accessTenant = (req) => {
    const raw = String(
      req.person?.tenantId ||
      req.claims?.tenantId ||
      req.claims?.tid ||
      req.identity?.tenantId ||
      req.identity?.tid ||
      req.tenantId ||
      "default"
    );
    return (raw === "default_tenant" ? "default" : raw).slice(0, 80);
  };
  const accessActor = (req) => ({
    id: req.person?.id ?? null,
    username: req.person?.username || req.identity?.subject || req.claims?.sub || "admin",
    role: req.person?.role || req.claims?.role
  });
  const requireAccessAdministration = (res) => {
    if (!accessAdministration) {
      res.status(503).json({
        success: false,
        error: "ACCESS_ADMINISTRATION_UNAVAILABLE",
        message: "Access administration is unavailable on this runtime."
      });
      return false;
    }
    return true;
  };
  const resolveAccountTarget = async (value) => {
    const raw = String(value || "").trim().slice(0, 120);
    if (!raw) throw new Error("ACCOUNT_REQUIRED");
    let person = null;
    try {
      person = await workforce.getPersonRecord(raw);
    } catch (error) {
      if (isStorageFailure(error)) throw error;
      if (error?.message !== "PERSON_NOT_FOUND") throw error;
    }
    if (!person) person = await workforce.getPersonByUsername(raw);
    if (!person) throw new Error("ACCOUNT_NOT_FOUND");
    if (person.status !== "ACTIVE") throw new Error("ACCOUNT_NOT_ACTIVE");
    return {
      id: person.id,
      username: person.username,
      fullName: person.fullName,
      role: person.role
    };
  };

  app.post("/api/v1/account/login", gate, authRateLimit(), async (req, res) => {
    try {
      const { username, password } = req.body || {};
      const person = await workforce.authenticate(username, password);
      if (!person) {
        return res.status(401).json({ success: false, error: "INVALID_CREDENTIALS" });
      }
      const session = issueWorkforceSession(person);
      setSessionCookies(res, session, { pinVerified: false });
      return res.status(200).json({
        success: true,
        token: session.token,
        expiresIn: session.expiresIn,
        expiresAt: session.expiresAt,
        identity: session.identity,
        person
      });
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      return res.status(500).json({ success: false, error: "LOGIN_FAILED" });
    }
  });

  app.post("/api/v1/account/pin", loadAuthenticated, async (req, res) => {
    try {
      const { pin } = req.body || {};
      // Per-user workforce PIN only. Legacy/bootstrap ADMIN sessions carry no
      // workforce person record (id null) and must never reach verifyPin —
      // previously this threw and surfaced as an opaque 500. Truthful 403.
      if (!req.person || req.person.id == null) {
        return res.status(403).json({
          success: false,
          error: "WORKFORCE_SESSION_REQUIRED",
          message: "Workforce sign-in required — authenticate with username and password first, then verify the Founder PIN."
        });
      }
      const valid = await workforce.verifyPin(req.person.id, pin, { tenantId: req.person.tenantId });
      if (!valid) {
        return res.status(403).json({ success: false, error: "INVALID_PIN" });
      }
      // Single live session: the presented base token is revoked as the
      // elevated token is issued, so elevation never leaves two valid
      // sessions behind. Failure to revoke never blocks elevation itself.
      try {
        if (req.token) identity.revokeSession(req.token);
      } catch {}
      const session = issueWorkforceSession(req.person, { pinVerified: true });
      // Atomic elevation: 'ade_token' (elevated session claims) is maintained
      // alongside 'ade_elevated' (elevation marker) in the same response so
      // base claims remain resolvable across page switches without a logout
      // loop. Single live token: the presented base token is revoked.
      setSessionCookies(res, session, { pinVerified: true });
      // Atomic claims sync: return the redacted person + elevated claims so
      // clients can persist the token and sync role/level/pinVerified in one
      // step instead of racing a second session round-trip (prevents 401/403
      // boots on stale BASE claims). Never leaks hashes (getPerson redacts).
      let elevatedPerson = null;
      try {
        elevatedPerson = await workforce.getPerson(req.person.id);
      } catch {
        elevatedPerson = null;
      }
      return res.status(200).json({
        success: true,
        elevated: true,
        token: session.token,
        expiresIn: session.expiresIn,
        expiresAt: session.expiresAt,
        identity: session.identity,
        person: elevatedPerson,
        claims: {
          role: elevatedPerson?.role ?? req.person.role,
          level: elevatedPerson?.level ?? req.person.level,
          persona: "WORKFORCE",
          edition: runtimeMode,
          pinVerified: true
        }
      });
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      return res.status(500).json({ success: false, error: "PIN_VERIFICATION_FAILED" });
    }
  });

  app.get("/api/v1/account/session", loadAuthenticated, async (req, res) => {
    try {
      const persona = String(req.claims?.persona || "").toUpperCase();
      const person =
        req.person?.id === null &&
        persona === "ADMIN" &&
        Number(req.claims?.level) >= 2
          ? {
              id: null,
              username: String(req.claims.sub || "admin"),
              fullName: "Legacy Administrator",
              role: "ADMIN",
              level: Number(req.claims.level) || 2,
              status: "ACTIVE",
              accessExpiryAt: null
            }
          : await workforce.getPerson(req.person.id);
      return res.json({
        success: true,
        person,
        claims: {
          role: req.claims.role,
          level: req.claims.level,
          persona: req.claims.persona,
          edition: req.claims.edition,
          pinVerified: req.claims.pinVerified === true
        },
        expiresAt: req.claims.exp * 1000
      });
    } catch (error) {
      if (isStorageFailure(error)) return storageUnavailable(res);
      return res.status(500).json({ success: false, error: "SESSION_READ_FAILED" });
    }
  });

  app.get("/api/v1/account/access", loadAuthenticated, async (req, res) => {
    if (!requireAccessAdministration(res)) return;
    try {
      const accountId = String(req.person.id || req.person.username);
      const tenantScope = accessTenant(req);
      const grants = await accessAdministration.list({ tenantScope, accountId, limit: 500 });
      const effective = {};
      for (const product of ACCESS_PRODUCTS) {
        const access = await accessAdministration.effectiveAccess({
          tenantScope,
          accountId,
          product
        });
        const runtime = commercialEntitlement
          ? await commercialEntitlement.resolveRuntimeTier({ tenantScope, accountId, product })
          : null;
        effective[product] = {
          ...access,
          runtimeTier: runtime?.tier || access.tier,
          runtimeSource: runtime?.source || access.via,
          runtimeGrantId: runtime?.grantId || access.grantId || null
        };
      }
      return res.json({ success: true, tenantScope, grants, effective });
    } catch (error) {
      return routeError(res, error, "ACCOUNT_ACCESS_READ_FAILED");
    }
  });

  app.post("/api/v1/account/logout", loadAuthenticated, (req, res) => {
    try {
      identity.revokeSession(req.token);
    } catch {}
    // Purge every session cookie so no stale token survives client-side.
    clearSessionCookies(res);
    return res.json({ success: true, status: "SESSION_REVOKED" });
  });

  app.post("/api/v1/account/change-password", loadAuthenticated, gate, async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      await workforce.changePassword(req.person.id, currentPassword, newPassword);
      return res.json({ success: true, status: "PASSWORD_CHANGED" });
    } catch (error) {
      return routeError(res, error, "PASSWORD_CHANGE_FAILED");
    }
  });

  app.post("/api/v1/account/change-pin", loadAuthenticated, gate, async (req, res) => {
    try {
      const { currentPassword, newPin } = req.body || {};
      await workforce.changePin(req.person.id, currentPassword, newPin);
      return res.json({ success: true, status: "PIN_CHANGED" });
    } catch (error) {
      return routeError(res, error, "PIN_CHANGE_FAILED");
    }
  });

  app.post("/api/v1/account/recovery-codes/rotate", loadAuthenticated, requireElevatedPin, gate, async (req, res) => {
    try {
      const result = await workforce.rotateRecoveryCodes(req.person.id, req.person.id);
      return res.json({ success: true, status: "RECOVERY_CODES_ROTATED", ...result });
    } catch (error) {
      return routeError(res, error, "RECOVERY_CODES_FAILED");
    }
  });

  app.post("/api/v1/account/forgot-password", authRateLimit(), gate, async (req, res) => {
    try {
      const { username, recoveryCode, newPassword } = req.body || {};
      await workforce.recoverPassword(username, recoveryCode, newPassword);
      return res.json({ success: true, status: "PASSWORD_RECOVERED" });
    } catch (error) {
      return routeError(res, error, "RECOVERY_FAILED");
    }
  });

  app.post("/api/v1/account/accept-invitation", authRateLimit(), gate, async (req, res) => {
    try {
      const result = await workforce.acceptInvitation(req.body || {});
      return res.status(201).json({ success: true, person: result, status: "INVITATION_ACCEPTED" });
    } catch (error) {
      return routeError(res, error, "INVITATION_ACCEPT_FAILED");
    }
  });

  // Role-class invitation claims (INV-FOUNDER … INV-PARTNER): validated
  // server-side with expiry and optional tenant enforcement. Validation NEVER
  // grants a role, issues a session, or returns a token — it confirms the
  // claim so onboarding can route to the correct provisioning path
  // (workforce invitation acceptance / partner or pilot intake). The browser
  // may remember the claim for UX, but it is explicitly non-authoritative.
  app.post("/api/v1/onboarding/claim", authRateLimit(), async (req, res) => {
    try {
      const { code, tenant } = req.body || {};
      const result = validateRoleInvitation(code, { tenant });
      if (!result.ok) {
        return res.status(result.status).json({
          success: false,
          error: result.error,
          ...(result.expiresAt ? { expiresAt: result.expiresAt } : {})
        });
      }
      return res.status(200).json({
        success: true,
        validated: true,
        authority: "server",
        grantsAccess: false,
        claim: result.claim,
        note: "Validation confirms the claim only. Roles are provisioned by ADE operators through the workforce invitation flow."
      });
    } catch (error) {
      return res.status(400).json({ success: false, error: "INVITATION_CLAIM_FAILED" });
    }
  });

  app.get("/api/v1/workforce", requireWorkforceAdmin, async (req, res) => {
    const tenantScope = req.person?.tenantId || null;
    const [persons, agents] = await Promise.all([
      workforce.listPersons({ tenantId: tenantScope }),
      workforce.listAgents({ tenantId: tenantScope })
    ]);
    return res.json({ success: true, persons, agents, stats: workforce.stats({ tenantId: tenantScope }), tenantScope });
  });

  const founderOfficerGuards = [loadAuthenticated, requireElevatedPin, requireVerifiedFounder, gate];
  app.get("/api/v1/workforce/accountable-officers", ...founderOfficerGuards, async (_req, res) => {
    if (!accountableOfficerRegistry) return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_REGISTRY_UNAVAILABLE" });
    try {
      const state = await accountableOfficerRegistry.list();
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, ...state });
    } catch {
      return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_STORAGE_UNAVAILABLE" });
    }
  });

  app.post("/api/v1/workforce/accountable-officers/grant", ...founderOfficerGuards, async (req, res) => {
    if (!accountableOfficerRegistry) return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_REGISTRY_UNAVAILABLE" });
    try {
      const personId = String(req.body?.personId || "").trim();
      if (!personId) return res.status(400).json({ success: false, error: "ACCOUNTABLE_OFFICER_ID_REQUIRED" });
      const target = await workforce.getPersonRecord(personId);
      if (String(target.status || "").toUpperCase() !== "ACTIVE") return res.status(409).json({ success: false, error: "ACCOUNTABLE_OFFICER_MUST_BE_ACTIVE" });
      const state = await accountableOfficerRegistry.grant(personId, { id: req.person.id, username: req.person.username });
      return res.status(201).json({ success: true, ...state });
    } catch (error) {
      const code = String(error?.message || "");
      if (code === "PERSON_NOT_FOUND") return res.status(404).json({ success: false, error: code });
      if (code === "ACCOUNTABLE_OFFICER_ID_INVALID") return res.status(400).json({ success: false, error: code });
      return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_STORAGE_UNAVAILABLE" });
    }
  });

  app.post("/api/v1/workforce/accountable-officers/revoke", ...founderOfficerGuards, async (req, res) => {
    if (!accountableOfficerRegistry) return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_REGISTRY_UNAVAILABLE" });
    try {
      const personId = String(req.body?.personId || "").trim();
      if (!personId) return res.status(400).json({ success: false, error: "ACCOUNTABLE_OFFICER_ID_REQUIRED" });
      const state = await accountableOfficerRegistry.revoke(personId, { id: req.person.id, username: req.person.username });
      return res.json({ success: true, ...state });
    } catch (error) {
      const code = String(error?.message || "");
      if (code === "ACCOUNTABLE_OFFICER_ID_INVALID") return res.status(400).json({ success: false, error: code });
      if (code === "ACCOUNTABLE_OFFICER_BOOTSTRAP_PROTECTED" || code === "ACCOUNTABLE_OFFICER_NOT_GRANTED") return res.status(409).json({ success: false, error: code });
      return res.status(503).json({ success: false, error: "ACCOUNTABLE_OFFICER_STORAGE_UNAVAILABLE" });
    }
  });

  app.get("/api/v1/admin/access/grants", requireWorkforceAdmin, async (req, res) => {
    if (!requireAccessAdministration(res)) return;
    try {
      const tenantScope = accessTenant(req);
      const accountQuery = req.query.account ? String(req.query.account).trim() : null;
      const account = accountQuery ? await resolveAccountTarget(accountQuery) : null;
      const grants = await accessAdministration.list({
        tenantScope,
        accountId: account?.id || null,
        product: req.query.product || null,
        status: req.query.status || null,
        limit: req.query.limit
      });
      return res.json({
        success: true,
        tenantScope,
        grants,
        summary: await accessAdministration.summary({ tenantScope })
      });
    } catch (error) {
      return routeError(res, error, "ACCESS_LIST_FAILED");
    }
  });

  app.post("/api/v1/admin/access/grants", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    if (!requireAccessAdministration(res)) return;
    try {
      const body = req.body || {};
      const account = await resolveAccountTarget(body.account || body.accountId || body.username);
      const grant = await accessAdministration.grant({
        tenantScope: accessTenant(req),
        account,
        product: body.product,
        tier: body.tier,
        days: body.days,
        actor: accessActor(req),
        reason: body.reason
      });
      return res.status(201).json({ success: true, grant });
    } catch (error) {
      return routeError(res, error, "ACCESS_GRANT_FAILED");
    }
  });

  app.post("/api/v1/admin/access/grants/:id/extend", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    if (!requireAccessAdministration(res)) return;
    try {
      const body = req.body || {};
      const grant = await accessAdministration.extend({
        tenantScope: accessTenant(req),
        grantId: req.params.id,
        days: body.days,
        actor: accessActor(req),
        reason: body.reason
      });
      return res.json({ success: true, grant });
    } catch (error) {
      return routeError(res, error, "ACCESS_EXTEND_FAILED");
    }
  });

  app.post("/api/v1/admin/access/grants/:id/revoke", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    if (!requireAccessAdministration(res)) return;
    try {
      const body = req.body || {};
      const grant = await accessAdministration.revoke({
        tenantScope: accessTenant(req),
        grantId: req.params.id,
        actor: accessActor(req),
        reason: body.reason
      });
      return res.json({ success: true, grant });
    } catch (error) {
      return routeError(res, error, "ACCESS_REVOKE_FAILED");
    }
  });

  const provisionFounder = async (req, res) => {
    try {
      const person = await workforce.provisionFounder(req.body || {});
      return res.status(201).json({ success: true, person, status: "FOUNDER_PROVISIONED" });
    } catch (error) {
      return routeError(res, error, "FOUNDER_PROVISION_FAILED");
    }
  };

  app.post("/api/v1/workforce/provision-founder", gate, async (req, res) => {
    try {
      const count = await workforce.personCount();
      // Bootstrap is complete: subsequent/provision attempts are ordinary
      // authenticated admin actions. Delegate to the canonical guard and
      // respond only from its continuation or its denial path. No timer race.
      if (count > 0) {
        return requireWorkforceAdmin(req, res, () => provisionFounder(req, res));
      }
      const production = String(runtimeMode || "").toUpperCase() === "PRODUCTION" ||
        process.env.VERCEL_ENV === "production" ||
        process.env.NODE_ENV === "production";
      if (production) {
        const expected = String(process.env.ADE_BOOTSTRAP_SECRET || "");
        if (!expected) {
          return res.status(503).json({
            success: false,
            error: "BOOTSTRAP_SECRET_NOT_CONFIGURED",
            message: "Founder bootstrap is disabled until ADE_BOOTSTRAP_SECRET is configured."
          });
        }
        const supplied = String(req.get("x-ade-bootstrap-secret") || req.body?.bootstrapSecret || "");
        const a = Buffer.from(supplied);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          return res.status(401).json({
            success: false,
            error: "BOOTSTRAP_SECRET_INVALID",
            message: "Founder bootstrap requires the configured bootstrap secret."
          });
        }
      }
      return provisionFounder(req, res);
    } catch (error) {
      return routeError(res, error, "FOUNDER_PROVISION_FAILED");
    }
  });

  app.post("/api/v1/workforce/invite", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const result = await workforce.invite({
        ...(req.body || {}),
        createdBy: req.person.username,
        actor: req.person,
        tenantId: req.person.tenantId
      });
      return res.status(201).json({ success: true, ...result, status: "INVITATION_ISSUED" });
    } catch (error) {
      return routeError(res, error, "INVITATION_FAILED");
    }
  });

  const personAction = (fn, fallback) => async (req, res) => {
    try {
      const person = await workforce.getPersonRecord(req.params.id);
      const result = await fn(req, person);
      return res.json({ success: true, person: result });
    } catch (error) {
      return routeError(res, error, fallback);
    }
  };

  const withActor = (fn) => (req, person, extra = {}) =>
    fn(person, req.body || {}, req.person || null, extra);

  app.post("/api/v1/workforce/:id/promote", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, body, actorId) => workforce.changeRole(person.id, body.role, actorId)),
      "PROMOTE_FAILED"
    ));

  app.post("/api/v1/workforce/:id/demote", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, body, actorId) => workforce.changeRole(person.id, body.role, actorId)),
      "DEMOTE_FAILED"
    ));

  app.post("/api/v1/workforce/:id/suspend", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, _body, actorId) => workforce.setStatus(person.id, "SUSPENDED", actorId)),
      "SUSPEND_FAILED"
    ));

  app.post("/api/v1/workforce/:id/revoke", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, _body, actorId) => workforce.setStatus(person.id, "REVOKED", actorId)),
      "REVOKE_FAILED"
    ));

  app.post("/api/v1/workforce/:id/activate", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, _body, actorId) => workforce.setStatus(person.id, "ACTIVE", actorId)),
      "ACTIVATE_FAILED"
    ));

  app.patch("/api/v1/workforce/:id/expiry", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, body, actorId) => workforce.setExpiry(person.id, body.accessExpiryAt ?? null, actorId)),
      "EXPIRY_FAILED"
    ));

  app.post("/api/v1/workforce/:id/reset-password", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, body, actorId) => workforce.resetPassword(person.id, actorId, body.newPassword)),
      "PASSWORD_RESET_FAILED"
    ));

  app.post("/api/v1/workforce/:id/reset-pin", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate,
    personAction(
      withActor((person, body, actorId) => workforce.imposePin(person.id, actorId, body.newPin)),
      "PIN_RESET_FAILED"
    ));

  app.get("/api/v1/workforce/agents", requireWorkforceAdmin, async (req, res) => {
    return res.json({ success: true, agents: await workforce.listAgents() });
  });

  app.post("/api/v1/workforce/agents", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const agent = await workforce.createAgent({
        ...(req.body || {}),
        createdBy: req.person.username
      });
      return res.status(201).json({ success: true, agent });
    } catch (error) {
      return routeError(res, error, "AGENT_CREATE_FAILED");
    }
  });

  app.patch("/api/v1/workforce/agents/:id", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const agent = await workforce.updateAgent(req.params.id, req.body || {}, req.person.id);
      return res.json({ success: true, agent });
    } catch (error) {
      return routeError(res, error, "AGENT_UPDATE_FAILED");
    }
  });

  app.get("/api/v1/audit", requireWorkforceAdmin, async (req, res) => {
    try {
      const requested = Number(req.query.limit ?? 100);
      const limit = Number.isFinite(requested)
        ? Math.min(500, Math.max(1, Math.floor(requested)))
        : 100;
      const type = String(req.query.type || "").trim();
      let entries = auditStore ? await auditStore.query(limit) : [];
      if (typeof auditStore?.lastError === "function" && auditStore.lastError()) {
        return res.status(503).json({ success: false, error: "AUDIT_STORAGE_UNAVAILABLE" });
      }
      if (type) {
        entries = entries.filter((e) => {
          const candidate = e.payload?.type ?? e.type ?? e.topic;
          return candidate === type;
        });
      }
      return res.json({ success: true, count: entries.length, entries });
    } catch (error) {
      return res.status(503).json({ success: false, error: "AUDIT_STORAGE_UNAVAILABLE" });
    }
  });

  app.get("/api/v1/announcements", async (req, res) => {
    try {
      const items = await announcements.list();
      return res.json({ success: true, count: items.length, announcements: items });
    } catch (error) {
      return res.status(500).json({ success: false, error: "ANNOUNCEMENTS_READ_FAILED" });
    }
  });

  app.get("/api/v1/announcements/admin", requireWorkforceAdmin, async (req, res) => {
    try {
      const items = await announcements.list(true);
      return res.json({ success: true, stats: await announcements.stats(), announcements: items });
    } catch (error) {
      return res.status(500).json({ success: false, error: "ANNOUNCEMENTS_ADMIN_READ_FAILED" });
    }
  });

  app.post("/api/v1/announcements", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const entry = await announcements.create({
        ...(req.body || {}),
        createdBy: req.person.username
      });
      return res.status(201).json({ success: true, announcement: entry });
    } catch (error) {
      return routeError(res, error, "ANNOUNCEMENT_CREATE_FAILED");
    }
  });

  app.patch("/api/v1/announcements/:id", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const entry = await announcements.update(req.params.id, req.body || {}, req.person.id);
      return res.json({ success: true, announcement: entry });
    } catch (error) {
      return routeError(res, error, "ANNOUNCEMENT_UPDATE_FAILED");
    }
  });

  app.delete("/api/v1/announcements/:id", loadAuthenticated, requireElevatedPin, requireWorkforceAdmin, gate, async (req, res) => {
    try {
      const result = await announcements.remove(req.params.id, req.person.id);
      return res.json({ success: true, ...result });
    } catch (error) {
      return routeError(res, error, "ANNOUNCEMENT_REMOVE_FAILED");
    }
  });
}

export default registerIdentityRoutes;