import { test } from "node:test";
import assert from "node:assert/strict";
import DurableStorageProbe from "../src/storage/DurableStorageProbe.js";

function memoryStore() {
  const values = new Map();
  return {
    values,
    async get(key, fallback = null) { return values.has(key) ? structuredClone(values.get(key)) : fallback; },
    async set(key, value) { values.set(key, structuredClone(value)); },
    async delete(key) { values.delete(key); },
    async list(prefix = "") { return [...values.entries()].filter(([key]) => key.startsWith(prefix)).map(([key,value]) => ({key,value:structuredClone(value)})); }
  };
}

test("durable storage probe proves write/read, survival across a deployment, and deletion", async () => {
  const store = memoryStore();
  let id = 0;
  const probe = new DurableStorageProbe({ store, idFactory: () => "probe-id-" + (++id).toString().padStart(4,"0"), now: () => "2026-12-17T12:00:00.000Z" });
  const started = await probe.start({ tenantScope: "tenant-a", buildCommit: "commit-a", deploymentId: "deployment-a" });
  assert.equal(started.immediateReadVerified, true);
  await assert.rejects(
    probe.verify({ tenantScope: "tenant-a", probeId: started.id, buildCommit: "commit-a", deploymentId: "deployment-a" }),
    (error) => error.code === "STORAGE_PROBE_REDEPLOYMENT_NOT_PROVEN"
  );
  const evidence = await probe.verify({ tenantScope: "tenant-a", probeId: started.id, buildCommit: "commit-b", deploymentId: "deployment-b" });
  assert.equal(evidence.writeReadVerified, true);
  assert.equal(evidence.survivedDeployment, true);
  assert.equal(evidence.deleteVerified, true);
  assert.equal(await probe.status({ tenantScope: "tenant-a" }).then(x => x.pending.length), 0);
});

test("durable storage probe cannot be read or verified by another tenant", async () => {
  const store = memoryStore();
  const probe = new DurableStorageProbe({ store, idFactory: () => "probe-id-tenant-test" });
  const started = await probe.start({ tenantScope: "tenant-a", buildCommit: "commit-a", deploymentId: "deployment-a" });
  await assert.rejects(
    probe.verify({ tenantScope: "tenant-b", probeId: started.id, buildCommit: "commit-b", deploymentId: "deployment-b" }),
    /STORAGE_PROBE_NOT_FOUND/
  );
});
