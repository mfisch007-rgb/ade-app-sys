import { test } from "node:test";
import assert from "node:assert/strict";
import { HybridWhatsAppAdapter } from "../src/awbuli/HybridWhatsAppAdapter.js";
import { WhatsAppSessionService } from "../src/awbuli/WhatsAppSessionService.js";
import { BusinessWhatsAppAdapter } from "../src/awbuli/BusinessWhatsAppAdapter.js";

const metaReady = { configured: true, hasPhoneNumberId: true, hasAccessToken: true, hasAppSecret: true, hasVerifyToken: true };
const metaMissing = { configured: false, hasPhoneNumberId: false, hasAccessToken: false, hasAppSecret: false, hasVerifyToken: false };

function adapters({ meta = metaReady, mobile = true } = {}) {
  const calls = [];
  const business = {
    configurationStatus: () => meta,
    health: async () => ({ state: "CONNECTED", linked: true }),
    receiveWebhook: async () => { calls.push("webhook"); return { verified: true }; }
  };
  const phone = {
    configurationStatus: () => ({ enabled: mobile, official: false }),
    health: async () => ({ state: "CONNECTED", linked: true })
  };
  return { hybrid: new HybridWhatsAppAdapter({ business, mobile: phone }), calls };
}

test("Meta is selected only when configured and its provider health check succeeds", async () => {
  const { hybrid } = adapters({ meta: metaReady, mobile: true });
  const selection = await hybrid.selectProvider();
  assert.equal(selection.mode, "META_CLOUD_API");
  assert.equal(selection.selectedProvider, "META_CLOUD_API");
  assert.equal(selection.connection, "BUSINESS_API");
  assert.equal(selection.fallbackAvailable, true);
  assert.equal(selection.requiresPersistentWorker, false);
  assert.equal(selection.healthChecked, true);
  assert.equal(selection.providerHealth, "CONNECTED");
  assert.deepEqual(selection.missingConfigKeys, []);
});

test("Linked Devices is selected only when Meta is incomplete and mobile is explicitly enabled", () => {
  const { hybrid } = adapters({ meta: metaMissing, mobile: true });
  const selection = hybrid.selectionDiagnostics();
  assert.equal(selection.mode, "LINKED_DEVICES_UNOFFICIAL");
  assert.equal(selection.selectedProvider, "BAILEYS_LINKED_DEVICES");
  assert.equal(selection.connection, "MOBILE");
  assert.equal(selection.requiresPersistentWorker, true);
  assert.ok(selection.missingConfigKeys.includes("ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN"));
});

test("missing provider configuration is diagnosed without claiming a selected/live provider", () => {
  const { hybrid } = adapters({ meta: metaMissing, mobile: false });
  const selection = hybrid.selectionDiagnostics();
  assert.equal(selection.mode, "CONFIGURATION_REQUIRED");
  assert.equal(selection.selectedProvider, null);
  assert.equal(selection.connection, null);
  assert.equal(selection.fallbackAvailable, false);
  assert.equal(selection.providerExecutionClaim, "NOT_VERIFIED_BY_CONFIGURATION_ALONE");
});

test("an unhealthy configured Meta adapter falls back only to explicitly enabled Linked Devices", async () => {
  const hybrid = new HybridWhatsAppAdapter({
    business: { configurationStatus: () => metaReady, health: async () => ({ state: "ERROR", linked: false, error: "provider timeout" }) },
    mobile: { configurationStatus: () => ({ enabled: true, official: false }), health: async () => ({ state: "DISCONNECTED", linked: false }) }
  });
  const selection = await hybrid.selectProvider();
  assert.equal(selection.mode, "LINKED_DEVICES_UNOFFICIAL");
  assert.equal(selection.selectedProvider, "BAILEYS_LINKED_DEVICES");
  assert.equal(selection.connection, "MOBILE");
  assert.equal(selection.metaHealth.state, "ERROR");
  assert.equal(selection.requiresPersistentWorker, true);
});

test("unhealthy Meta with no enabled fallback is not auto-selected", async () => {
  const hybrid = new HybridWhatsAppAdapter({
    business: { configurationStatus: () => metaReady, health: async () => ({ state: "ERROR", linked: false }) },
    mobile: { configurationStatus: () => ({ enabled: false }) }
  });
  const selection = await hybrid.selectProvider();
  assert.equal(selection.mode, "META_CLOUD_API_UNHEALTHY");
  assert.equal(selection.connection, null);
  assert.equal(selection.selectedProvider, null);
  assert.equal(selection.nextAction, "RESTORE_META_PROVIDER_HEALTH_OR_ENABLE_LINKED_DEVICES");
});

test("explicit connection selection is preserved rather than silently overridden", async () => {
  const calls = [];
  const hybrid = new HybridWhatsAppAdapter({
    business: { configurationStatus: () => metaReady, health: async () => { calls.push("meta"); return { linked: true }; } },
    mobile: { configurationStatus: () => ({ enabled: true }), health: async () => { calls.push("mobile"); return { linked: true }; } }
  });
  await hybrid.health({ connection: "MOBILE" });
  assert.deepEqual(calls, ["mobile"]);
});

test("provider webhook handling remains fail-closed when the signature is absent", async () => {
  const adapter = new BusinessWhatsAppAdapter({ env: {}, store: null });
  await assert.rejects(
    () => adapter.receiveWebhook({ rawBody: JSON.stringify({ object: "whatsapp_business_account", entry: [] }), headers: {} }),
    (error) => ["WEBHOOK_SECRET_NOT_CONFIGURED", "WEBHOOK_SIGNATURE_MISSING"].includes(error.code)
  );
});

test("canonical session service exposes selector diagnostics without creating another session authority", async () => {
  const { hybrid } = adapters({ meta: metaMissing, mobile: true });
  const sessions = new WhatsAppSessionService({ adapter: hybrid });
  const status = await sessions.configurationStatus();
  assert.equal(status.mode, "LINKED_DEVICES_UNOFFICIAL");
  assert.equal(status.selectedProvider, "BAILEYS_LINKED_DEVICES");
  assert.equal(status.requiresPersistentWorker, true);
  assert.equal(status.activeSessions, 0);
});
