import { test } from "node:test";
import assert from "node:assert/strict";
import { WhatsAppNumberRegistry } from "../src/ingestion/WhatsAppNumberRegistry.js";
import { WhatsAppSessionService } from "../src/awbuli/WhatsAppSessionService.js";
import CommercialEntitlement from "../src/commerce/CommercialEntitlement.js";
import { createAwbuliMessagingEntitlementCheck } from "../src/commerce/AwbuliMessagingEntitlement.js";

const LINKED_NUMBER = "+2348022222222";

function memoryStore() {
  const sections = new Map();
  return {
    sections,
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => { sections.set(name, value); }
  };
}

function fakeAdapter() {
  return {
    async startPairing() {
      return { started: true, pairingRef: "ref", code: "AB-1234-CD", qr: null };
    },
    async confirmPairing() {
      return { linked: true, number: LINKED_NUMBER, sessionRef: "s", deviceRef: "d" };
    },
    async getSession() {
      return { linked: true, number: LINKED_NUMBER, sessionRef: "s", deviceRef: "d" };
    },
    async verifyInboundTest() {
      return { verified: false };
    },
    async sendText() {
      return { providerMessageId: "wamid-1", ack: { state: "DELIVERED" } };
    },
    async reconnect() {
      return { linked: true, number: LINKED_NUMBER, sessionRef: "s", deviceRef: "d" };
    },
    async disconnect() {
      return { disconnected: true };
    },
    async health() {
      return { state: "CONNECTED", linked: true };
    }
  };
}

function edition(editionName) {
  return {
    getEdition: () => editionName,
    getEditionBadge: () => ({ edition: editionName })
  };
}

function setup(entitlements, { accountId = null } = {}) {
  const store = memoryStore();
  const numbers = new WhatsAppNumberRegistry({ store });
  const added = numbers.addNumber({ number: LINKED_NUMBER, tenantScope: "tenant-a" });
  numbers.verifyNumber(added.id, { evidenceRef: "test" });
  const sessions = new WhatsAppSessionService({
    store,
    numberRegistry: numbers,
    adapter: fakeAdapter(),
    entitlements
  });
  return { sessions, numberId: added.id, accountId };
}

test("AWBULI messaging authority includes Community without granting unrelated paid gates", async () => {
  const community = createAwbuliMessagingEntitlementCheck({
    commercialEntitlement: new CommercialEntitlement({ editionPolicy: edition("COMMUNITY") })
  });
  const allowed = await community({ tenantScope: "tenant-a", accountId: "operator-1" });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.tier, "COMMUNITY");

  const trial = createAwbuliMessagingEntitlementCheck({
    commercialEntitlement: new CommercialEntitlement({ editionPolicy: edition("PILOT") })
  });
  const trialAllowed = await trial({ tenantScope: "tenant-a", accountId: "operator-1" });
  assert.equal(trialAllowed.allowed, true);
  assert.equal(trialAllowed.tier, "TRIAL");

  const lens = new CommercialEntitlement({ editionPolicy: edition("COMMUNITY") });
  assert.equal(lens.check({ capability: "messaging" }).allowed, true);
  assert.equal(lens.check({ capability: "automation" }).allowed, false);
  assert.equal(lens.check({ capability: "integrations" }).allowed, false);
});

test("AWBULI messaging authority fails closed without an authority or on errors", async () => {
  const missing = createAwbuliMessagingEntitlementCheck({ commercialEntitlement: null });
  assert.deepEqual(
    await missing({ tenantScope: "tenant-a" }),
    {
      allowed: false,
      reason: "ENTITLEMENT_AUTHORITY_UNAVAILABLE",
      capability: "messaging",
      source: "NONE"
    }
  );

  const broken = createAwbuliMessagingEntitlementCheck({
    commercialEntitlement: {
      resolveRuntimeTier: async () => { throw new Error("boom"); },
      check: () => ({ allowed: true })
    }
  });
  const result = await broken({ tenantScope: "tenant-a" });
  assert.equal(result.allowed, false);
  assert.equal(result.reason, "ENTITLEMENT_CHECK_FAILED");
});

test("session creation is denied when messaging entitlement is denied", async () => {
  const denied = setup({
    check: async () => ({ allowed: false, reason: "COMMUNITY_MESSAGING_DISABLED", tier: "COMMUNITY" })
  });
  await assert.rejects(
    () => denied.sessions.create({
      numberId: denied.numberId,
      tenantScope: "tenant-a",
      method: "PHONE_NUMBER",
      phoneNumber: LINKED_NUMBER,
      accountId: "operator-1"
    }),
    (error) => error.code === "NOT_ENTITLED"
  );
  assert.deepEqual(denied.sessions.list(), []);
});

test("session creation fails closed when no entitlement authority is configured", async () => {
  const none = setup(null);
  await assert.rejects(
    () => none.sessions.create({
      numberId: none.numberId,
      tenantScope: "tenant-a",
      method: "PHONE_NUMBER",
      phoneNumber: LINKED_NUMBER
    }),
    (error) => error.code === "NOT_ENTITLED" && String(error.message).includes("ENTITLEMENT_AUTHORITY_UNAVAILABLE")
  );
  assert.deepEqual(none.sessions.list(), []);
});

test("entitled session can pair but confirmation re-checks entitlement", async () => {
  let allow = true;
  const ctx = setup({
    check: async () => (allow
      ? { allowed: true, tier: "TRIAL", source: "TEST" }
      : { allowed: false, reason: "TRIAL_EXPIRED", tier: "COMMUNITY" })
  });
  const created = await ctx.sessions.create({
    numberId: ctx.numberId,
    tenantScope: "tenant-a",
    method: "PHONE_NUMBER",
    phoneNumber: LINKED_NUMBER,
    accountId: "operator-1"
  });
  assert.equal(created.session.state, "VERIFYING");
  allow = false;
  await assert.rejects(
    () => ctx.sessions.confirmPairing(created.session.id, { tenantScope: "tenant-a", accountId: "operator-1" }),
    (error) => error.code === "NOT_ENTITLED"
  );
});

test("cross-tenant session access is rejected", async () => {
  const ctx = setup({ check: async () => ({ allowed: true, tier: "TRIAL" }) });
  const created = await ctx.sessions.create({
    numberId: ctx.numberId,
    tenantScope: "tenant-a",
    method: "PHONE_NUMBER",
    phoneNumber: LINKED_NUMBER
  });
  assert.throws(
    () => ctx.sessions.get(created.session.id, { tenantScope: "tenant-b" }),
    (error) => error.code === "SESSION_NOT_FOUND"
  );
});
