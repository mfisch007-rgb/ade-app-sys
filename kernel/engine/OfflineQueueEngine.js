export default class OfflineQueueEngine {
    constructor(bus = null, options = {}) {
        // Preserve the original (bus) constructor while also allowing a
        // provider-only first argument or a provider/options second argument.
        if (bus && typeof bus.publish !== "function" && typeof bus.get === "function" && typeof bus.set === "function") {
            options = { ...(options && typeof options === "object" ? options : {}), storageProvider: bus };
            bus = null;
        }

        if (options && typeof options.get === "function" && typeof options.set === "function") {
            options = { storageProvider: options };
        }

        this.bus = bus;
        this.storageProvider = options?.storageProvider || null;
        this.storageKey = String(options?.storageKey || "ade:kernel:offline-queue:v1:default");

        if (this.storageProvider && (
            typeof this.storageProvider.get !== "function" ||
            typeof this.storageProvider.set !== "function"
        )) {
            throw new TypeError("OFFLINE_QUEUE_STORAGE_PROVIDER_INVALID");
        }

        this.queue = [];
        this.hydrated = false;
        this.mutationTail = Promise.resolve();
    }

    #mutate(operation) {
        const pending = this.mutationTail.then(operation);
        this.mutationTail = pending.catch(() => {});
        return pending;
    }

    async #persist(queue = this.queue) {
        if (!this.storageProvider) return;
        await this.storageProvider.set(this.storageKey, queue);
    }

    #normalizeItem(item) {
        return {
            ...item,
            status: item.status || "PENDING",
            attempts: Number.isInteger(item.attempts) && item.attempts >= 0 ? item.attempts : 0
        };
    }

    async hydrate() {
        if (!this.storageProvider) {
            this.hydrated = true;
            return this.queue;
        }

        const stored = await this.storageProvider.get(this.storageKey, []);
        if (stored !== null && stored !== undefined && !Array.isArray(stored)) {
            throw new Error("OFFLINE_QUEUE_STORAGE_STATE_INVALID");
        }
        this.queue = (Array.isArray(stored) ? stored : []).map((item) => this.#normalizeItem(item));
        this.hydrated = true;
        return this.queue;
    }

    async load() {
        return this.hydrate();
    }

    getTenantStatus(tenantId) {
        const scope = String(tenantId || "").trim();
        const tasks = this.queue.filter((item) => scope && item?.tenantId === scope);
        const pending = tasks.filter((item) => String(item.status || "PENDING").toUpperCase() === "PENDING").length;
        const deadLetter = tasks.filter((item) => ["FAILED", "DEAD_LETTER", "DLQ"].includes(String(item.status || "").toUpperCase())).length;
        return { tenantId: scope, pending, deadLetter, total: tasks.length };
    }

    async enqueue(task, options = {}) {
        return this.#mutate(async () => {
        const item = {
            taskId: "task_" + Date.now() + "_" + this.queue.length,
            task,
            timestamp: Date.now(),
            status: "PENDING",
            attempts: 0,
            ...((typeof options?.tenantId === "string" && options.tenantId.trim()) || (typeof task?.tenantId === "string" && task.tenantId.trim()) ? { tenantId: String(options?.tenantId || task.tenantId).trim().slice(0, 80) } : {})
        };
        const next = [...this.queue, item];
        await this.#persist(next);
        this.queue = next;

        if (this.bus) {
            const ack = await this.bus.publish("queue.enqueued", item);
            if (ack?.failedCount > 0 || ack?.success === false) {
                const error = new Error("QUEUE_ENQUEUE_EVENT_NOT_ACKNOWLEDGED");
                error.code = "QUEUE_ENQUEUE_EVENT_NOT_ACKNOWLEDGED";
                throw error;
            }
        }
        return item;
        });
    }

    async acknowledge(taskId) {
        return this.#mutate(async () => {
        const next = this.queue.filter((item) => String(item.taskId) !== String(taskId));
        const acknowledged = next.length !== this.queue.length;
        if (acknowledged) {
            await this.#persist(next);
            this.queue = next;
        }
        return { acknowledged, taskId: String(taskId) };
        });
    }

    async fail(taskId, error) {
        return this.#mutate(async () => {
        const next = this.queue.map((item) => String(item.taskId) === String(taskId)
            ? {
                ...item,
                status: "FAILED",
                lastError: String(error?.message || error || "TASK_FAILED").slice(0, 500),
                failedAt: Date.now()
            }
            : item);
        const changed = next.some((item, index) => item !== this.queue[index]);
        if (changed) {
            await this.#persist(next);
            this.queue = next;
        }
        return { failed: changed, taskId: String(taskId) };
        });
    }

    async retry(taskId) {
        return this.#mutate(async () => {
        const next = this.queue.map((item) => String(item.taskId) === String(taskId)
            ? {
                ...item,
                status: "PENDING",
                attempts: (Number.isInteger(item.attempts) ? item.attempts : 0) + 1,
                lastError: null,
                failedAt: null,
                retriedAt: Date.now()
            }
            : item);
        const changed = next.some((item, index) => item !== this.queue[index]);
        if (changed) {
            await this.#persist(next);
            this.queue = next;
        }
        return { retried: changed, taskId: String(taskId) };
        });
    }

    async flush() {
        return this.#mutate(async () => {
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
        const next = this.queue.filter((item) => !acknowledged.has(item.taskId));
        await this.#persist(next);
        this.queue = next;
        return batch;
        });
    }

    async dispose() {
        await this.#persist(this.queue);
        this.status = 'disposed';
    }

  async boot() {
    this.status = 'booting';
    if (typeof this.init === 'function') await this.init();
    this.status = 'booted';
  }
  async ready() { this.status = 'ready'; }
  async shutdown() { this.status = 'shutting_down'; }
}
