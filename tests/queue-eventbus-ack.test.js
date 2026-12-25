import { test } from "node:test";
import assert from "node:assert/strict";
import OfflineQueueEngine from "../kernel/engine/OfflineQueueEngine.js";
import TaskQueueEngine from "../kernel/workflow/TaskQueueEngine.js";
import EnterpriseEventBus from "../src/kernel/EnterpriseEventBus.js";

test("canonical EventBus retries a failed subscriber and acknowledges successful delivery", async () => {
  const bus = new EnterpriseEventBus();
  let attempts = 0;
  bus.subscribe("contract.retry", async () => { attempts += 1; if (attempts === 1) throw new Error("transient"); });
  const ack = await bus.publish("contract.retry", { id: "one" }, {}, 1);
  assert.equal(ack.failedCount, 0);
  assert.equal(ack.deliveredCount, 1);
  assert.equal(attempts, 2);
  assert.equal(bus.getMetrics().retried, 1);
});

test("failed EventBus subscriber is recorded in the canonical in-memory DLQ", async () => {
  const bus = new EnterpriseEventBus();
  bus.subscribe("contract.fail", async () => { throw new Error("subscriber offline"); });
  const ack = await bus.publish("contract.fail", { id: "two" }, {}, 1);
  assert.equal(ack.failedCount, 1);
  assert.equal(ack.success, false);
  assert.equal(bus.dlq.length, 1);
  assert.equal(bus.dlq[0].attempts, 2);
});

test("OfflineQueueEngine retains enqueued work when the canonical event acknowledgement fails", async () => {
  const bus = new EnterpriseEventBus();
  bus.subscribe("queue.enqueued", async () => { throw new Error("subscriber offline"); });
  const queue = new OfflineQueueEngine(bus);
  await assert.rejects(() => queue.enqueue({ id: "task-a" }), { code: "QUEUE_ENQUEUE_EVENT_NOT_ACKNOWLEDGED" });
  assert.equal(queue.queue.length, 1);
  assert.equal(queue.queue[0].task.id, "task-a");
});

test("OfflineQueueEngine does not clear a batch until queue.flushed subscribers acknowledge", async () => {
  const bus = new EnterpriseEventBus();
  const queue = new OfflineQueueEngine(bus);
  await queue.enqueue({ id: "task-b" });
  const unsubscribe = bus.subscribe("queue.flushed", async () => { throw new Error("worker unavailable"); });
  await assert.rejects(() => queue.flush(), { code: "QUEUE_FLUSH_EVENT_NOT_ACKNOWLEDGED" });
  assert.equal(queue.queue.length, 1);
  unsubscribe();
  const flushed = await queue.flush();
  assert.equal(flushed.length, 1);
  assert.equal(queue.queue.length, 0);
});

test("TaskQueueEngine bounds retries and retains a dead letter until explicit acknowledgement", () => {
  const queue = new TaskQueueEngine(2);
  queue.enqueue({ id: "task-c", payload: "safe" });
  const processed = queue.process(() => { throw new Error("worker failed"); });
  assert.deepEqual(processed, []);
  assert.equal(queue.queue.length, 0);
  assert.equal(queue.getDLQ().length, 1);
  assert.equal(queue.getDLQ()[0].retries, 2);
  const ack = queue.acknowledgeDLQ("task-c");
  assert.equal(ack.acknowledged, true);
  assert.equal(queue.getDLQ().length, 0);
  assert.equal(queue.acknowledgeDLQ("missing").acknowledged, false);
});
