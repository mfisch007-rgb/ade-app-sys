import { test } from "node:test";
import assert from "node:assert/strict";
import { ProviderGate } from "../src/ingestion/ProviderGate.js";
import {
  AWBULI_PROVIDER_ID,
  detectAwbuliProviderConfiguration,
  ensureAwbuliProviderGate
} from "../src/awbuli/AwbuliProviderActivation.js";
import { BaileysWhatsAppAdapter } from "../src/awbuli/BaileysWhatsAppAdapter.js";
import { HybridWhatsAppAdapter } from "../src/awbuli/HybridWhatsAppAdapter.js";

function memoryStore() {
  const sections = new Map();
  return {
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => { sections.set(name, value); }
  };
}

function gate() {
  return new ProviderGate({ store: memoryStore() });
}

function businessEnv(extra = {}) {
  return {
    ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID: "1234567890",
    ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN: "test-token",
    ADE_WHATSAPP_BUSINESS_APP_SECRET: "test-secret",
    ...extra
  };
}

test("AWBULI auto-activation registers, verifies and enables with provider credentials", async () => {
  const providerGate = gate();
  const outcome = await ensureAwbuliProviderGate({
    providerGate,
    env: businessEnv(),
    tenantScope: "tenant-a"
  });
  assert.equal(outcome.success, true);
  assert.equal(outcome.autoEnabled, true);
  assert.equal(outcome.state, "ENABLED");
  assert.equal(outcome.mode, "META_CLOUD_API");
  const saved = providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: "tenant-a" });
  assert.equal(saved.state, "ENABLED");
  assert.equal(saved.configPresent.credentials, true);
  assert.deepEqual(saved.configPresent.credentialNames, [
    "ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID",
    "ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN",
    "ADE_WHATSAPP_BUSINESS_APP_SECRET"
  ]);
  assert.equal(saved.enabledBy.decidedBy, "SYSTEM:AWBULI_AUTO_ACTIVATION");
});

test("AWBULI auto-activation reports missing credentials without inventing a live state", async () => {
  const providerGate = gate();
  const outcome = await ensureAwbuliProviderGate({ providerGate, env: {}, tenantScope: "tenant-a" });
  assert.equal(outcome.success, true);
  assert.equal(outcome.autoEnabled, false);
  assert.equal(outcome.status, "WAITING FOR CREDENTIALS");
  assert.ok(outcome.missing.includes("ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN"));
  const saved = providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: "tenant-a" });
  assert.equal(saved.state, "NOT_CONFIGURED");
});

test("AWBULI auto-activation never overrides an owner suspension", async () => {
  const providerGate = gate();
  await ensureAwbuliProviderGate({ providerGate, env: businessEnv(), tenantScope: "tenant-a" });
  providerGate.suspend(AWBULI_PROVIDER_ID, {
    decidedBy: "OWNER",
    reason: "review",
    level: 2,
    tenantScope: "tenant-a"
  });
  const outcome = await ensureAwbuliProviderGate({
    providerGate,
    env: businessEnv(),
    tenantScope: "tenant-a"
  });
  assert.equal(outcome.status, "WAITING FOR OWNER ACTION");
  assert.equal(outcome.reason, "OWNER_SUSPENDED");
  assert.equal(providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: "tenant-a" }).state, "SUSPENDED");
});

test("AWBULI auto-activation can be explicitly disabled", async () => {
  const providerGate = gate();
  const outcome = await ensureAwbuliProviderGate({
    providerGate,
    env: businessEnv({ ADE_AWBULI_AUTO_PROVIDER_GATE: "0" }),
    tenantScope: "tenant-a"
  });
  assert.equal(outcome.skipped, true);
  assert.equal(outcome.reason, "AUTO_ACTIVATION_DISABLED");
  assert.equal(providerGate.get(AWBULI_PROVIDER_ID, { tenantScope: "tenant-a" }), null);
});

test("provider detection prefers Meta and never returns secret values", () => {
  const configuration = detectAwbuliProviderConfiguration(businessEnv());
  assert.equal(configuration.mode, "META_CLOUD_API");
  assert.equal(configuration.credentialsPresent, true);
  assert.equal(configuration.baseUrl, "https://graph.facebook.com");
  assert.equal(JSON.stringify(configuration).includes("test-token"), false);
  assert.equal(JSON.stringify(configuration).includes("test-secret"), false);

  const bridge = detectAwbuliProviderConfiguration({
    AWBULI_API_URL: "https://bridge.example.test/api?token=hidden",
    AWBULI_API_KEY: "bridge-key"
  });
  assert.equal(bridge.mode, "AWBULI_BRIDGE");
  assert.equal(bridge.baseUrl, "https://bridge.example.test/api");
  assert.equal(JSON.stringify(bridge).includes("hidden"), false);
  assert.equal(JSON.stringify(bridge).includes("bridge-key"), false);
});

test("Baileys is opt-in and Hybrid defaults to the official Business API", async () => {
  const disabled = new BaileysWhatsAppAdapter({ env: {}, authRoot: "unused" });
  assert.equal(disabled.enabled(), false);
  const enabled = new BaileysWhatsAppAdapter({
    env: { ADE_WHATSAPP_MOBILE_ENABLED: "1" },
    authRoot: "unused"
  });
  assert.equal(enabled.enabled(), true);

  const calls = [];
  const hybrid = new HybridWhatsAppAdapter({
    mobile: { health: async () => { calls.push("mobile"); return { linked: true }; } },
    business: { health: async () => { calls.push("business"); return { linked: true, official: true }; } }
  });
  const health = await hybrid.health();
  assert.equal(health.official, true);
  assert.deepEqual(calls, ["business"]);
});
