/**
 * ADE AWBULI PROVIDER AUTO-ACTIVATION
 *
 * Community AWBULI messaging must activate automatically when the owner has
 * supplied valid provider requirements. This module detects the presence of
 * credentials (names and presence only — never values), registers the
 * AWBULI_WHATSAPP provider seam, performs the existing syntactic verification,
 * and enables the gate with an explicit system decision trail.
 *
 * Truth boundaries:
 * - Detection is presence-only. It never validates a credential with a network.
 * - Enabling the gate means "requirements are configured and shape-verified".
 * - It never means the provider is live; live status still requires genuine
 *   inbound/outbound tests and the existing session LIVE transition.
 * - An owner SUSPENDED gate is never overridden.
 * - Set ADE_AWBULI_AUTO_PROVIDER_GATE=0 to require explicit owner enablement.
 */

export const AWBULI_PROVIDER_ID = "AWBULI_WHATSAPP";
export const AWBULI_AUTO_ACTOR = "SYSTEM:AWBULI_AUTO_ACTIVATION";

const BUSINESS_REQUIRED = Object.freeze([
  "ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID",
  "ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN",
  "ADE_WHATSAPP_BUSINESS_APP_SECRET"
]);

const BRIDGE_REQUIRED = Object.freeze(["AWBULI_API_URL", "AWBULI_API_KEY"]);

function firstValue(...values) {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text) return text;
  }
  return "";
}

function safeBaseUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * Detect the preferred provider configuration without reading or returning any
 * secret values. Meta Cloud API is preferred; the generic AWBULI bridge is the
 * fallback for owners who already operate an official BSP bridge.
 */
export function detectAwbuliProviderConfiguration(env = process.env) {
  const business = {
    mode: "META_CLOUD_API",
    phoneNumberId: firstValue(
      env.ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID,
      env.ADE_WHATSAPP_PHONE_NUMBER_ID
    ),
    accessToken: firstValue(
      env.ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN,
      env.ADE_WHATSAPP_ACCESS_TOKEN
    ),
    appSecret: firstValue(
      env.ADE_WHATSAPP_BUSINESS_APP_SECRET,
      env.ADE_WHATSAPP_APP_SECRET
    ),
    baseUrl: safeBaseUrl(
      firstValue(env.ADE_WHATSAPP_BUSINESS_API_BASE, "https://graph.facebook.com")
    )
  };
  const businessMissing = BUSINESS_REQUIRED.filter((name) => {
    if (name === BUSINESS_REQUIRED[0]) return !business.phoneNumberId;
    if (name === BUSINESS_REQUIRED[1]) return !business.accessToken;
    return !business.appSecret;
  });
  if (businessMissing.length === 0 && business.baseUrl) {
    return {
      mode: business.mode,
      credentialsPresent: true,
      baseUrl: business.baseUrl,
      credentialNames: [...BUSINESS_REQUIRED],
      missing: []
    };
  }

  const bridge = {
    mode: "AWBULI_BRIDGE",
    url: firstValue(env.AWBULI_API_URL, env.ADE_AWBULI_API_URL),
    key: firstValue(env.AWBULI_API_KEY, env.ADE_AWBULI_API_KEY),
    baseUrl: safeBaseUrl(firstValue(env.AWBULI_API_URL, env.ADE_AWBULI_API_URL))
  };
  const bridgeMissing = BRIDGE_REQUIRED.filter((name, index) =>
    index === 0 ? !bridge.url || !bridge.baseUrl : !bridge.key
  );
  if (bridgeMissing.length === 0) {
    return {
      mode: bridge.mode,
      credentialsPresent: true,
      baseUrl: bridge.baseUrl,
      credentialNames: [...BRIDGE_REQUIRED],
      missing: []
    };
  }

  const businessScore = BUSINESS_REQUIRED.length - businessMissing.length;
  const bridgeScore = BRIDGE_REQUIRED.length - bridgeMissing.length;
  return businessScore >= bridgeScore
    ? {
        mode: business.mode,
        credentialsPresent: false,
        baseUrl: business.baseUrl,
        credentialNames: [...BUSINESS_REQUIRED],
        missing: businessMissing
      }
    : {
        mode: bridge.mode,
        credentialsPresent: false,
        baseUrl: bridge.baseUrl,
        credentialNames: [...BRIDGE_REQUIRED],
        missing: bridgeMissing
      };
}

function result(status, fields = {}) {
  return {
    at: new Date().toISOString(),
    providerId: AWBULI_PROVIDER_ID,
    autoEnabled: false,
    success: false,
    ...fields,
    status
  };
}

/**
 * Idempotently ensure the AWBULI_WHATSAPP provider seam is enabled when the
 * owner has supplied credentials. Safe to call at boot and before every
 * session transition.
 */
export async function ensureAwbuliProviderGate({
  providerGate = null,
  env = process.env,
  tenantScope = "default",
  actor = AWBULI_AUTO_ACTOR
} = {}) {
  if (String(env.ADE_AWBULI_AUTO_PROVIDER_GATE ?? "1").trim() === "0") {
    return result("OPTIONAL", {
      success: true,
      skipped: true,
      state: "NOT_CONFIGURED",
      reason: "AUTO_ACTIVATION_DISABLED"
    });
  }
  if (!providerGate?.get || !providerGate?.register) {
    return result("FAILED — ACTION AVAILABLE", { reason: "PROVIDER_GATE_UNAVAILABLE" });
  }

  const scope = String(tenantScope || "default").slice(0, 80) || "default";
  const configuration = detectAwbuliProviderConfiguration(env);
  let gate = providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: scope });
  if (!gate) {
    try {
      gate = providerGate.register(
        {
          providerId: AWBULI_PROVIDER_ID,
          providerType: "WHATSAPP",
          version: "1",
          capabilities: ["messaging"],
          configRequirements: ["provider base URL"],
          credentialRequirements: configuration.credentialNames,
          executionMode: "PROVIDER_GATED",
          auditIdentity: `provider:${AWBULI_PROVIDER_ID}`
        },
        { actor, tenantScope: scope }
      );
    } catch (error) {
      if (error?.code !== "PROVIDER_GATE_EXISTS") {
        return result("FAILED — ACTION AVAILABLE", {
          state: "NOT_CONFIGURED",
          reason: error?.code || "PROVIDER_REGISTER_FAILED"
        });
      }
      gate = providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: scope });
    }
  }
  if (!gate) {
    return result("FAILED — ACTION AVAILABLE", { reason: "PROVIDER_GATE_NOT_REGISTERED" });
  }
  if (gate.state === "SUSPENDED") {
    return result("WAITING FOR OWNER ACTION", {
      success: true,
      skipped: true,
      state: "SUSPENDED",
      reason: "OWNER_SUSPENDED",
      mode: configuration.mode
    });
  }
  if (!configuration.credentialsPresent) {
    return result("WAITING FOR CREDENTIALS", {
      success: true,
      state: gate.state,
      reason: "CREDENTIALS_MISSING",
      mode: configuration.mode,
      missing: configuration.missing
    });
  }
  if (gate.state === "ENABLED") {
    return result("READY", {
      success: true,
      autoEnabled: true,
      state: "ENABLED",
      mode: configuration.mode,
      reason: "ALREADY_ENABLED"
    });
  }

  try {
    gate = providerGate.configure(AWBULI_PROVIDER_ID, {
      baseUrl: configuration.baseUrl,
      credentialNames: configuration.credentialNames,
      credentialsProvided: true,
      actor,
      tenantScope: scope
    });
    if (gate.state !== "VERIFIED") {
      gate = await providerGate.verify(AWBULI_PROVIDER_ID, { actor, tenantScope: scope });
    }
    if (gate.state !== "VERIFIED") {
      return result("FAILED — ACTION AVAILABLE", {
        state: gate.state,
        mode: configuration.mode,
        reason: gate.lastErrorClass || "PROVIDER_VERIFICATION_FAILED"
      });
    }
    gate = providerGate.enable(AWBULI_PROVIDER_ID, {
      decidedBy: actor,
      reason: "AWBULI provider credentials detected; automatic Community messaging activation after syntactic verification.",
      level: 2,
      tenantScope: scope
    });
    return result("READY", {
      success: gate.state === "ENABLED",
      autoEnabled: gate.state === "ENABLED",
      state: gate.state,
      mode: configuration.mode,
      reason: gate.state === "ENABLED" ? "AUTO_ENABLED" : "PROVIDER_GATE_NOT_ENABLED"
    });
  } catch (error) {
    const current = providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: scope });
    return result("FAILED — ACTION AVAILABLE", {
      state: current?.state || "UNKNOWN",
      mode: configuration.mode,
      reason: error?.code || error?.message || "PROVIDER_ACTIVATION_FAILED"
    });
  }
}

export default ensureAwbuliProviderGate;
