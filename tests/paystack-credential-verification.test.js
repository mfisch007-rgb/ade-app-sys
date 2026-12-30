import { test } from "node:test";
import assert from "node:assert/strict";
import PaymentService from "../src/payments/PaymentService.js";
import TenantSecretVault from "../src/security/TenantSecretVault.js";

function memoryStore() {
  const sections = new Map();
  return {
    readSection: (key) => sections.get(key),
    writeSection: (key, value) => sections.set(key, structuredClone(value)),
    async writeSectionAsync(key, value) { sections.set(key, structuredClone(value)); },
    async flush() {},
    sections
  };
}

test("Paystack verification authenticates the TEST credential remotely and persists verified state", async () => {
  const store = memoryStore();
  const secrets = { getSecret: (name) => name === "ADE_PAYSTACK_org-a" ? "sk_test_valid" : null };
  let requested = "";
  const service = new PaymentService({
    store, secrets,
    fetchImpl: async (url, options) => {
      requested = url;
      assert.equal(options.method, "GET");
      assert.equal(options.headers.Authorization, "Bearer sk_test_valid");
      return { ok: true, status: 200, async json() { return { status: true, data: [{ name: "Test Bank" }] }; } };
    }
  });
  service.configure({ tenantScope: "org-a", environment: "TEST", actor: "admin", reason: "test setup" });
  const result = await service.verifyAsync({ tenantScope: "org-a", actor: "admin" });
  assert.match(requested, /api\.paystack\.co\/bank\?/);
  assert.equal(result.verified, true);
  assert.equal(result.environment, "TEST");
  const restarted = new PaymentService({ store, secrets });
  assert.equal(restarted.status({ tenantScope: "org-a" }).verified, true);
});

test("Paystack verification never marks a remotely rejected key as verified", async () => {
  const store = memoryStore();
  const secrets = { getSecret: () => "sk_test_invalid" };
  const service = new PaymentService({
    store, secrets,
    fetchImpl: async () => ({ ok: false, status: 401, async json() { return { status: false, message: "Invalid key" }; } })
  });
  service.configure({ tenantScope: "org-b", environment: "TEST", actor: "admin", reason: "test setup" });
  await assert.rejects(service.verifyAsync({ tenantScope: "org-b", actor: "admin" }), /PAYSTACK_CREDENTIAL_VERIFICATION_FAILED/);
  assert.equal(service.status({ tenantScope: "org-b" }).verified, false);
});


test("Paystack tenant credential and verified state survive a fresh service/vault instance", async () => {
  const durable = new Map();
  const store = {
    cache: new Map(),
    readSection(key) { return this.cache.get(key); },
    writeSection(key, value) { const copy = structuredClone(value); this.cache.set(key, copy); durable.set(key, copy); },
    async readSectionStrictAsync(key) {
      const value = durable.get(key);
      if (value === undefined) this.cache.delete(key);
      else this.cache.set(key, structuredClone(value));
      return this.cache.get(key);
    },
    async writeSectionAsync(key, value) {
      const copy = structuredClone(value);
      this.cache.set(key, copy);
      durable.set(key, copy);
    },
    async flush() {}
  };
  const env = { NODE_ENV: "production", ADE_TENANT_SECRET_VAULT_KEY: "unit-test-vault-key-with-at-least-32-bytes" };
  const firstVault = new TenantSecretVault({ store, env });
  const first = new PaymentService({
    store, secrets: firstVault,
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Authorization, "Bearer sk_test_restart_safe");
      return { ok: true, status: 200, async json() { return { status: true, data: [{ name: "Test Bank" }] }; } };
    }
  });
  await first.configureAsync({
    tenantScope: "org-restart", environment: "TEST",
    secretKey: "sk_test_restart_safe", actor: "admin", reason: "restart persistence regression"
  });
  const verified = await first.verifyAsync({ tenantScope: "org-restart", actor: "admin" });
  assert.equal(verified.verified, true);

  const secondVault = new TenantSecretVault({ store, env });
  const second = new PaymentService({ store, secrets: secondVault });
  const status = await second.statusAsync({ tenantScope: "org-restart" });
  assert.equal(status.configured, true);
  assert.equal(status.verified, true);
  assert.equal(status.environment, "TEST");
  assert.equal(status.state, "DISABLED");
  assert.equal(status.customerFacing, "OFF");
  assert.equal(JSON.stringify(durable.get("tenantSecretVault")).includes("sk_test_restart_safe"), false);
});
