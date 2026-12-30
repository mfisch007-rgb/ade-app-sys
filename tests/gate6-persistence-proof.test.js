import { test } from "node:test";
import assert from "node:assert/strict";
import StorageProvider from "../src/storage/StorageProvider.js";
import ProviderDocumentStorageAdapter from "../src/storage/ProviderDocumentStorageAdapter.js";
import RuntimeConfigStore from "../src/admin/RuntimeConfigStore.js";
import TenantSecretVault from "../src/security/TenantSecretVault.js";
import PaymentService from "../src/payments/PaymentService.js";

class DurableDocumentProvider extends StorageProvider {
  constructor({ dropSection = null } = {}) {
    super();
    this.documents = new Map();
    this.dropSection = dropSection;
  }
  async get(key) {
    const value = this.documents.get(key);
    return value === undefined ? undefined : structuredClone(value);
  }
  async set(key, value) {
    const next = structuredClone(value);
    if (this.dropSection) delete next[this.dropSection];
    this.documents.set(key, next);
  }
  async delete(key) { this.documents.delete(key); }
  async list() { return []; }
  async append() { throw new Error("NOT_USED"); }
  async insertIfAbsent() { throw new Error("NOT_USED"); }
  async transaction() { throw new Error("NOT_USED"); }
}

const env = {
  NODE_ENV: "production",
  ADE_TENANT_SECRET_VAULT_KEY: "gate6-unit-test-encryption-key-32-bytes-minimum"
};
const DOCUMENT_KEY = "runtime-config:admin.json";
const TENANT = "gate6-fresh-instance";

async function freshStore(provider) {
  const adapter = new ProviderDocumentStorageAdapter({
    provider,
    key: DOCUMENT_KEY,
    defaultValue: { settings: {}, ui: {}, channels: {}, policies: {} }
  });
  await adapter.whenHydrated();
  return new RuntimeConfigStore(undefined, adapter);
}

async function configureAgainstDurableProvider(provider) {
  const store = await freshStore(provider);
  const vault = new TenantSecretVault({ store, env });
  const service = new PaymentService({ store, secrets: vault });
  await service.configureAsync({
    tenantScope: TENANT,
    environment: "TEST",
    secretKey: "sk_test_gate6_ephemeral_fixture",
    actor: "gate6-test",
    reason: "fresh instance persistence proof"
  });
  await store.flush();
}

async function inspectWithNewInstances(provider) {
  const store = await freshStore(provider);
  const vault = new TenantSecretVault({ store, env });
  const service = new PaymentService({ store, secrets: vault });
  const vaultSection = await store.readSectionStrictAsync("tenantSecretVault");
  const paymentSection = await store.readSectionStrictAsync("paymentService");
  const vaultRecordPresent = Boolean(vaultSection?.[`ADE_PAYSTACK_${TENANT}`]);
  const paymentConfigPresent = Boolean(paymentSection?.tenants?.[TENANT]);
  const status = await service.statusAsync({ tenantScope: TENANT });
  return {
    vaultRecordPresent,
    paymentConfigPresent,
    configured: status.configured,
    state: status.state,
    customerFacing: status.customerFacing,
    gate6PersistenceConfirmed: vaultRecordPresent && paymentConfigPresent && status.configured
  };
}

test("Gate 6 persistence survives brand-new store, vault and PaymentService instances", async () => {
  const provider = new DurableDocumentProvider();
  await configureAgainstDurableProvider(provider);

  const readback = await inspectWithNewInstances(provider);
  assert.equal(readback.vaultRecordPresent, true);
  assert.equal(readback.paymentConfigPresent, true);
  assert.equal(readback.configured, true);
  assert.equal(readback.gate6PersistenceConfirmed, true);
  assert.equal(readback.state, "DISABLED");
  assert.equal(readback.customerFacing, "OFF");

  const stored = JSON.stringify(provider.documents.get(DOCUMENT_KEY));
  assert.equal(stored.includes("sk_test_gate6_ephemeral_fixture"), false);
});

test("Gate 6 readback fails closed when tenantSecretVault is missing", async () => {
  const provider = new DurableDocumentProvider({ dropSection: "tenantSecretVault" });
  await configureAgainstDurableProvider(provider);
  const readback = await inspectWithNewInstances(provider);
  assert.equal(readback.vaultRecordPresent, false);
  assert.equal(readback.gate6PersistenceConfirmed, false);
  assert.equal(readback.configured, false);
});

test("Gate 6 readback fails closed when paymentService is missing", async () => {
  const provider = new DurableDocumentProvider({ dropSection: "paymentService" });
  await configureAgainstDurableProvider(provider);
  const readback = await inspectWithNewInstances(provider);
  assert.equal(readback.paymentConfigPresent, false);
  assert.equal(readback.gate6PersistenceConfirmed, false);
});

test("RuntimeConfigStore re-reads and re-merges after a Supabase CAS conflict", async () => {
  class ConflictOnceProvider extends DurableDocumentProvider {
    constructor() {
      super();
      this.conflicted = false;
      this.documents.set(DOCUMENT_KEY, { settings: {}, ui: {}, channels: {}, policies: {} });
    }
    async set(key, value) {
      if (!this.conflicted) {
        this.conflicted = true;
        const concurrent = structuredClone(this.documents.get(key) || {});
        concurrent.concurrentWriter = { preserved: true };
        this.documents.set(key, concurrent);
        const error = new Error("SUPABASE_STORAGE_CAS_CONFLICT");
        error.code = "SUPABASE_STORAGE_CAS_CONFLICT";
        throw error;
      }
      return super.set(key, value);
    }
  }

  const provider = new ConflictOnceProvider();
  const store = await freshStore(provider);
  await store.writeSectionAsync("paymentService", { tenants: { [TENANT]: { state: "DISABLED" } } });
  await store.flush();

  const readback = await freshStore(provider);
  const document = readback.read();
  assert.equal(document.concurrentWriter?.preserved, true);
  assert.equal(document.paymentService?.tenants?.[TENANT]?.state, "DISABLED");
});


test("Gate 6 pre-hydration CAS conflict rebases queued vault and payment sections", async () => {
  let releaseInitialRead;
  const initialRead = new Promise((resolve) => { releaseInitialRead = resolve; });

  class DelayedConflictProvider extends StorageProvider {
    constructor() {
      super();
      this.documents = new Map([[DOCUMENT_KEY, {
        settings: {}, ui: {}, channels: {}, policies: {}
      }]]);
      this.readStarted = false;
      this.conflicted = false;
    }
    async get(key) {
      if (!this.readStarted) {
        this.readStarted = true;
        await initialRead;
      }
      const value = this.documents.get(key);
      return value === undefined ? undefined : structuredClone(value);
    }
    async set(key, value) {
      if (!this.conflicted) {
        this.conflicted = true;
        const latest = structuredClone(this.documents.get(key) || {});
        latest.concurrentWriter = { preserved: true };
        this.documents.set(key, latest);
        const error = new Error("SUPABASE_STORAGE_CAS_CONFLICT");
        error.code = "SUPABASE_STORAGE_CAS_CONFLICT";
        throw error;
      }
      this.documents.set(key, structuredClone(value));
    }
    async delete(key) { this.documents.delete(key); }
    async list() { return []; }
    async append() { throw new Error("NOT_USED"); }
    async insertIfAbsent() { throw new Error("NOT_USED"); }
    async transaction() { throw new Error("NOT_USED"); }
  }

  const provider = new DelayedConflictProvider();
  const adapter = new ProviderDocumentStorageAdapter({
    provider,
    key: DOCUMENT_KEY,
    defaultValue: { settings: {}, ui: {}, channels: {}, policies: {} }
  });
  const store = new RuntimeConfigStore(undefined, adapter);

  // Model vault and payment updates queued while the durable document hydrates.
  // No credential or ciphertext fixture is used.
  store.writeSection("tenantSecretVault", {
    ["ADE_PAYSTACK_" + TENANT]: { recordPresent: true }
  });
  store.writeSection("paymentService", {
    tenants: { [TENANT]: { environment: "TEST", state: "DISABLED", verified: false, customerFacing: "OFF" } }
  });

  releaseInitialRead();
  await adapter.whenHydrated();
  await store.flush();
  const writeCompleted = true;

  const freshAdapter = new ProviderDocumentStorageAdapter({
    provider,
    key: DOCUMENT_KEY,
    defaultValue: { settings: {}, ui: {}, channels: {}, policies: {} }
  });
  await freshAdapter.whenHydrated();
  const freshStore = new RuntimeConfigStore(undefined, freshAdapter);
  const vault = await freshStore.readSectionStrictAsync("tenantSecretVault");
  const payment = await freshStore.readSectionStrictAsync("paymentService");
  const freshInstanceReadback = Boolean(
    vault?.["ADE_PAYSTACK_" + TENANT]?.recordPresent &&
    payment?.tenants?.[TENANT]?.environment === "TEST"
  ) ? "CONFIRMED" : "MISSING";

  assert.equal(writeCompleted, true);
  assert.equal(freshInstanceReadback, "CONFIRMED");
  assert.equal(vault?.["ADE_PAYSTACK_" + TENANT]?.recordPresent, true);
  assert.equal(payment?.tenants?.[TENANT]?.state, "DISABLED");
  assert.equal(payment?.tenants?.[TENANT]?.customerFacing, "OFF");
  assert.equal(freshStore.read().concurrentWriter?.preserved, true);
});
