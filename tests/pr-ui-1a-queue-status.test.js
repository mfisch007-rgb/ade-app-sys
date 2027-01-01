import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ade-pr-ui-1a-"));
const previousCwd = process.cwd();
process.chdir(sandbox);
const { app, storageHydration, offlineQueue } = await import("../src/app.js");
const { default: IdentityOnboarding } = await import("../src/kernel/IdentityOnboarding.js");
const stamp = Date.now();
const tenantA = `pr-ui-1a-a-${stamp}`, tenantB = `pr-ui-1a-b-${stamp}`;
let server, baseUrl;
function tokenFor(tenantId) { return IdentityOnboarding.getInstance().issueSession({ subject: `pr-ui-1a-${tenantId}`, tier: "COMMUNITY", level: 1, persona: "OPERATOR", metadata: { tenantId } }).token; }
async function request(url, token) { const response = await fetch(baseUrl + url, { headers: token ? { authorization: `Bearer ${token}` } : {} }); return { status: response.status, body: await response.json().catch(() => ({})) }; }
before(async () => { await storageHydration; assert.equal(offlineQueue.hydrated, true); server = app.listen(0, "127.0.0.1"); await new Promise((resolve) => server.once("listening", resolve)); baseUrl = `http://127.0.0.1:${server.address().port}`; });
after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); process.chdir(previousCwd); fs.rmSync(sandbox, { recursive: true, force: true }); });
test("PR-UI-1A: queue status hydrates, isolates tenants, and requires authentication", async () => {
 const a = await offlineQueue.enqueue({ id: `a-${stamp}` }, { tenantId: tenantA });
 const b = await offlineQueue.enqueue({ id: `b-${stamp}` }, { tenantId: tenantB });
 const failed = await offlineQueue.enqueue({ id: `failed-${stamp}` }, { tenantId: tenantA }); await offlineQueue.fail(failed.taskId, "test DLQ");
 try {
  assert.equal((await request("/api/v1/queue/status")).status, 401);
  const statusA = await request("/api/v1/queue/status?tenantId=" + encodeURIComponent(tenantB), tokenFor(tenantA));
  assert.equal(statusA.status, 200); assert.deepEqual(statusA.body.queue, { tenantId: tenantA, pending: 1, deadLetter: 1, total: 2 });
  const statusB = await request("/api/v1/queue/status", tokenFor(tenantB));
  assert.equal(statusB.status, 200); assert.deepEqual(statusB.body.queue, { tenantId: tenantB, pending: 1, deadLetter: 0, total: 1 });
 } finally { await offlineQueue.acknowledge(a.taskId); await offlineQueue.acknowledge(b.taskId); await offlineQueue.acknowledge(failed.taskId); }
});
