class TaskQueueEngine {
  constructor(maxRetries = 3) {
    this.queue = [];
    this.deadLetterQueue = [];
    this.maxRetries = Number.isInteger(maxRetries) && maxRetries > 0 ? maxRetries : 3;
  }
  enqueue(task) { this.queue.push({ ...task, retries: 0, enqueuedAt: Date.now() }); }
  // Preserve the existing synchronous handler contract. Only a normal return
  // acknowledges a task; failures are retried a bounded number of times.
  process(handler) {
    if (typeof handler !== "function") throw new TypeError("TASK_HANDLER_REQUIRED");
    const processed = [];
    while (this.queue.length > 0) {
      const task = this.queue.shift();
      try {
        handler(task);
        processed.push({ id: task.id, status: "COMPLETED" });
      } catch (err) {
        task.retries += 1;
        if (task.retries >= this.maxRetries) {
          this.deadLetterQueue.push({ ...task, error: String(err?.message || err).slice(0, 500), failedAt: Date.now(), state: "DEAD_LETTERED" });
        } else this.queue.push(task);
      }
    }
    return processed;
  }
  getDLQ() { return this.deadLetterQueue.map((task) => ({ ...task })); }
  acknowledgeDLQ(taskId) {
    const index = this.deadLetterQueue.findIndex((task) => String(task.id) === String(taskId));
    if (index < 0) return { acknowledged: false, reason: "DLQ_TASK_NOT_FOUND" };
    const [task] = this.deadLetterQueue.splice(index, 1);
    return { acknowledged: true, task: { ...task }, acknowledgedAt: Date.now() };
  }
}
module.exports = TaskQueueEngine;
