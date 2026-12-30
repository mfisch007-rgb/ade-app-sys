import { test } from "node:test";
import assert from "node:assert/strict";
import TenantSecretVault from "../src/security/TenantSecretVault.js";

function store() {
  let section = {};
  return { readSection() { return structuredClone(section); }, writeSection(_name, value) { section = structuredClone(value); }, snapshot() { return structuredClone(section); } };
}

test("TenantSecretVault persists only authenticated ciphertext and decrypts for the owning key", () => {
  const backing = store();
  const env = { ADE_TENANT_SECRET_VAULT_KEY: "unit-test-vault-key-with-at-least-32-bytes" };
  const vault = new TenantSecretVault({ store: backing, env });
  vault.setSecret("ADE_PAYSTACK_tenant-a", "sk_test_sensitive_value");
  const saved = JSON.stringify(backing.snapshot());
  assert.equal(saved.includes("sk_test_sensitive_value"), false);
  assert.equal(vault.getSecret("ADE_PAYSTACK_tenant-a"), "sk_test_sensitive_value");
  assert.equal(vault.getSecret("ADE_PAYSTACK_tenant-b"), null);
  const wrong = new TenantSecretVault({ store: backing, env: { ADE_TENANT_SECRET_VAULT_KEY: "different-vault-key-also-over-32-bytes" } });
  assert.throws(() => wrong.getSecret("ADE_PAYSTACK_tenant-a"), /TENANT_SECRET_DECRYPT_FAILED/);
});

test("TenantSecretVault refuses plaintext persistence without a dedicated encryption key", () => {
  const vault = new TenantSecretVault({ store: store(), env: { NODE_ENV: "production" } });
  assert.throws(() => vault.setSecret("ADE_PAYSTACK_tenant-a", "sk_test_sensitive"), /TENANT_SECRET_VAULT_KEY_REQUIRED/);
});

test("TenantSecretVault deletes a secret without leaving its plaintext or ciphertext record", () => {
  const backing = store();
  const env = { ADE_TENANT_SECRET_VAULT_KEY: "unit-test-vault-key-with-at-least-32-bytes" };
  const vault = new TenantSecretVault({ store: backing, env });
  vault.setSecret("ADE_UPTIMEROBOT_platform", "uptime-secret-value");
  assert.equal(vault.getSecret("ADE_UPTIMEROBOT_platform"), "uptime-secret-value");
  assert.equal(vault.deleteSecret("ADE_UPTIMEROBOT_platform"), true);
  assert.equal(vault.getSecret("ADE_UPTIMEROBOT_platform"), null);
  assert.equal(vault.deleteSecret("ADE_UPTIMEROBOT_platform"), false);
});


test("TenantSecretVault async write and fresh-instance read survive a durable-store refresh", async () => {
  const durable = new Map();
  const store = {
    cache: new Map(),
    readSection(name) { return this.cache.get(name); },
    writeSection(name, value) { const copy = structuredClone(value); this.cache.set(name, copy); durable.set(name, copy); },
    async readSectionStrictAsync(name) {
      const value = durable.get(name);
      if (value === undefined) this.cache.delete(name);
      else this.cache.set(name, structuredClone(value));
      return this.cache.get(name);
    },
    async writeSectionAsync(name, value) {
      const copy = structuredClone(value);
      this.cache.set(name, copy);
      durable.set(name, copy);
    },
    async flush() {}
  };
  const env = { NODE_ENV: "production", ADE_TENANT_SECRET_VAULT_KEY: "unit-test-vault-key-with-at-least-32-bytes" };
  const first = new TenantSecretVault({ store, env });
  await first.setSecretAsync("ADE_PAYSTACK_org-g6", "sk_test_do_not_expose");
  const second = new TenantSecretVault({ store, env });
  assert.equal(await second.getSecretAsync("ADE_PAYSTACK_org-g6"), "sk_test_do_not_expose");
  assert.equal(JSON.stringify(durable.get("tenantSecretVault")).includes("sk_test_do_not_expose"), false);
  assert.equal(await second.getSecretAsync("ADE_PAYSTACK_other-org"), null);
});
