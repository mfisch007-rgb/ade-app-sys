import { test } from "node:test";
import assert from "node:assert/strict";
import PaymentService from "../src/payments/PaymentService.js";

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
