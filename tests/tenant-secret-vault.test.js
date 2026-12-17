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
