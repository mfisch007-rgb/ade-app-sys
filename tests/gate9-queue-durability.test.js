import { test } from "node:test";
import assert from "node:assert/strict";
import OfflineQueueEngine from "../kernel/engine/OfflineQueueEngine.js";

class MemoryStorageProvider {
  constructor() { this.values = new Map(); }
  async get(key, defaultValue = null) {
    return this.values.has(key) ? structuredClone(this.values.get(key)) : defaultValue;
  }
  async set(key, value) {
    this.values.set(key, structuredClone(value));
    return value;
  }
  async delete(key) { return this.values.delete(key); }
  async list(prefix = "") {
    return [...this.values.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => ({ key, value: structuredClone(value) }));
  }
}

test("Gate 9: pending canonical queue tasks survive instance recreation and acknowledged tasks stay cleared", async () => {
  const storageProvider = new MemoryStorageProvider();
  const storageKey = "ade:gate9:test:restart-recovery";
  const payload = {
    id: "gate9-task-unique-20270101",
    tenantScope: "gate9-test-tenant",
    payload: { operation: "durability-check", sequence: 1 }
  };

  const instanceA = new OfflineQueueEngine(null, { storageProvider, storageKey });
  const enqueued = await instanceA.enqueue(payload);
  const persisted = await storageProvider.get(storageKey, []);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].taskId, enqueued.taskId);
  assert.deepEqual(persisted[0].task, payload);
  await instanceA.dispose();

  const instanceB = new OfflineQueueEngine(null, { storageProvider, storageKey });
  await instanceB.hydrate();
  assert.equal(instanceB.queue.length, 1);
  assert.equal(instanceB.queue[0].taskId, enqueued.taskId);
  assert.deepEqual(instanceB.queue[0].task, payload);

  const acknowledgement = await instanceB.acknowledge(enqueued.taskId);
  assert.equal(acknowledgement.acknowledged, true);
  assert.deepEqual(await storageProvider.get(storageKey, []), []);
  await instanceB.dispose();

  const instanceC = new OfflineQueueEngine(null, { storageProvider, storageKey });
  await instanceC.load();
  assert.equal(instanceC.queue.length, 0);
});

test("Gate 9: fail and retry transitions are persisted through the existing storage provider", async () => {
  const storageProvider = new MemoryStorageProvider();
  const storageKey = "ade:gate9:test:failure-retry";
  const queue = new OfflineQueueEngine(null, { storageProvider, storageKey });
  const item = await queue.enqueue({ id: "gate9-retry-task", payload: { safe: true } });

  assert.equal((await queue.fail(item.taskId, new Error("temporary worker failure"))).failed, true);
  let persisted = await storageProvider.get(storageKey, []);
  assert.equal(persisted[0].status, "FAILED");
  assert.equal(persisted[0].lastError, "temporary worker failure");

  assert.equal((await queue.retry(item.taskId)).retried, true);
  persisted = await storageProvider.get(storageKey, []);
  assert.equal(persisted[0].status, "PENDING");
  assert.equal(persisted[0].attempts, 1);
  assert.equal(persisted[0].lastError, null);
});
