export default class OfflineQueueEngine {
    constructor(bus = null) {
        this.bus = bus;
        this.queue = [];
    }

    async enqueue(task) {
        const item = { taskId: "task_" + Date.now() + "_" + this.queue.length, task, timestamp: Date.now() };
        this.queue.push(item);
        if (this.bus) {
            const ack = await this.bus.publish("queue.enqueued", item);
            if (ack?.failedCount > 0 || ack?.success === false) {
                const error = new Error("QUEUE_ENQUEUE_EVENT_NOT_ACKNOWLEDGED");
                error.code = "QUEUE_ENQUEUE_EVENT_NOT_ACKNOWLEDGED";
                throw error;
            }
        }
        return item;
    }

    async flush() {
        const batch = [...this.queue];
        if (!batch.length) return [];
        if (this.bus) {
            const ack = await this.bus.publish("queue.flushed", {
                count: batch.length, taskIds: batch.map((item) => item.taskId), timestamp: Date.now()
            });
            if (ack?.failedCount > 0 || ack?.success === false) {
                const error = new Error("QUEUE_FLUSH_EVENT_NOT_ACKNOWLEDGED");
                error.code = "QUEUE_FLUSH_EVENT_NOT_ACKNOWLEDGED";
                throw error;
            }
        }
        const acknowledged = new Set(batch.map((item) => item.taskId));
        this.queue = this.queue.filter((item) => !acknowledged.has(item.taskId));
        return batch;
    }

  async boot() {
    this.status = 'booting';
    if (typeof this.init === 'function') await this.init();
    this.status = 'booted';
  }
  async ready() { this.status = 'ready'; }
  async shutdown() { this.status = 'shutting_down'; }
  async dispose() { this.status = 'disposed'; }
}