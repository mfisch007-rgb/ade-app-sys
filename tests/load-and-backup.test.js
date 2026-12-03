import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import OfflineQueueEngine from "../kernel/engine/OfflineQueueEngine.js";
import { ProductionLoadHarness } from "../src/testing/ProductionLoadHarness.js";
import { RuntimeConfigStore } from "../src/admin/RuntimeConfigStore.js";

test("offline queue preserves every task under concurrent enqueue and flush", async () => {
  const events = [];
  const bus = {
    publish: async (topic, payload) => { events.push({ topic, payload }); }
  };
  const queue = new OfflineQueueEngine(bus);
  const tasks = Array.from({ length: 250 }, (_, index) => ({ index }));
  const enqueued = await Promise.all(tasks.map((task) => queue.enqueue(task)));
  assert.equal(queue.queue.length, 250);
  assert.equal(new Set(enqueued.map((row) => row.taskId)).size > 0, true);
  const flushed = await queue.flush();
  assert.equal(flushed.length, 250);
  assert.deepEqual(flushed.map((row) => row.task.index).sort((a, b) => a - b), tasks.map((row) => row.index));
  assert.equal(queue.queue.length, 0);
  assert.equal(events.filter((row) => row.topic === "queue.enqueued").length, 250);
  assert.equal(events.filter((row) => row.topic === "queue.flushed").length, 1);
});

test("production load harness bounds concurrency and completes without loss", async () => {
  let active = 0;
  let peak = 0;
  let executed = 0;
  const engine = {
    async executeAutonomousWorkflow() {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      executed += 1;
      return { ok: true };
    }
  };
  const harness = new ProductionLoadHarness({
    kernel: { container: { resolve: () => engine } },
    observatory: null,
    logger: { info: () => {}, error: () => {} }
  });
  const report = await harness.runStressSuite({ totalWorkflows: 200, maxConcurrency: 25 });
  assert.equal(report.totalExecuted, 200);
  assert.equal(report.errorCount, 0);
  assert.equal(executed, 200);
  assert.ok(report.peakConcurrency <= 25);
  assert.ok(report.peakConcurrency > 1);
  assert.ok(report.throughputPerSec >= 0);
  assert.equal(harness.activeWorkers.size, 0);
});

test("runtime configuration backup restores all sections without loss", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ade-backup-"));
  const file = path.join(dir, "admin.json");
  const backup = path.join(dir, "admin.backup.json");
  try {
    const store = new RuntimeConfigStore(file);
    store.writeSection("settings", { edition: "COMMUNITY", owner: "founder" });
    store.writeSection("whatsappSessions", {
      "WAS-1": { id: "WAS-1", state: "LIVE", tenantScope: "tenant-a" }
    });
    store.writeSection("providerGates", {
      "tenant-a::AWBULI_WHATSAPP": { providerId: "AWBULI_WHATSAPP", state: "ENABLED" }
    });
    fs.copyFileSync(file, backup);

    store.writeSection("settings", { edition: "PROFESSIONAL", owner: "founder" });
    assert.equal(store.readSection("settings").edition, "PROFESSIONAL");

    fs.copyFileSync(backup, file);
    const restored = new RuntimeConfigStore(file);
    assert.deepEqual(restored.readSection("settings"), { edition: "COMMUNITY", owner: "founder" });
    assert.equal(restored.readSection("whatsappSessions")["WAS-1"].state, "LIVE");
    assert.equal(restored.readSection("providerGates")["tenant-a::AWBULI_WHATSAPP"].state, "ENABLED");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
