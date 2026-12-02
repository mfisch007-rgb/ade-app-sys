/**
 * AWBULI WhatsApp entitlement authority.
 *
 * The commercial tier snapshot is evidence, never authorisation. This adapter
 * resolves the runtime tier for the real tenant/account, then asks the
 * canonical CommercialEntitlement gate for an explicit decision. Missing or
 * inconsistent entitlement data fails closed.
 */

export const AWBULI_MESSAGING_CAPABILITY = "messaging";
export const AWBULI_MESSAGING_PRODUCT = "AWBULI";

function denied(reason, extra = {}) {
  return {
    allowed: false,
    reason: reason || "NOT_ENTITLED",
    capability: AWBULI_MESSAGING_CAPABILITY,
    ...extra
  };
}

export function createAwbuliMessagingEntitlementCheck({ commercialEntitlement = null } = {}) {
  return async function checkAwbuliMessagingEntitlement({
    tenantScope = "default",
    accountId = null
  } = {}) {
    if (
      !commercialEntitlement ||
      typeof commercialEntitlement.resolveRuntimeTier !== "function" ||
      typeof commercialEntitlement.check !== "function"
    ) {
      return denied("ENTITLEMENT_AUTHORITY_UNAVAILABLE", { source: "NONE" });
    }

    const scope = String(tenantScope || "default");
    try {
      const resolved = await commercialEntitlement.resolveRuntimeTier({
        tenantScope: scope,
        accountId: accountId || null,
        product: AWBULI_MESSAGING_PRODUCT,
        capability: AWBULI_MESSAGING_CAPABILITY
      });
      const decision = commercialEntitlement.check({
        tenantScope: scope,
        capability: AWBULI_MESSAGING_CAPABILITY,
        tier: resolved?.tier
      });

      if (decision?.allowed !== true) {
        return denied(decision?.reason || "NOT_ENTITLED", {
          tier: decision?.tier || resolved?.tier || null,
          baseTier: decision?.baseTier || null,
          source: resolved?.source || "EDITION_POLICY",
          upgrade: decision?.upgrade || null,
          grantId: resolved?.grantId || null
        });
      }

      return {
        allowed: true,
        reason: null,
        capability: AWBULI_MESSAGING_CAPABILITY,
        tier: decision.tier || resolved?.tier || null,
        baseTier: decision.baseTier || null,
        source: resolved?.source || "EDITION_POLICY",
        grantId: resolved?.grantId || null,
        note: "Explicit commercial entitlement decision for AWBULI messaging."
      };
    } catch (error) {
      return denied("ENTITLEMENT_CHECK_FAILED", {
        source: "ERROR",
        detail: String(error?.code || error?.message || "ENTITLEMENT_CHECK_FAILED").slice(0, 160)
      });
    }
  };
}

export default createAwbuliMessagingEntitlementCheck;
