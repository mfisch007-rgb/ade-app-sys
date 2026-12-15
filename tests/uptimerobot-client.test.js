import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyUptimeRobotMonitor } from "../src/monitoring/UptimeRobotClient.js";
const endpoint = "https://ade-apex-community.vercel.app/api/v1/health";
test("UptimeRobot verification requires a real matching monitor from the v3 API", async () => {
  let requested;
  const result = await verifyUptimeRobotMonitor({ apiKey: "test-key", monitorId: "123", endpoint,
    fetchImpl: async (url, options) => { requested = { url, options }; return new Response(JSON.stringify({ data: [{ id: 123, url: endpoint, status: "UP", interval: 300 }] }), { status: 200 }); }
  });
  assert.equal(requested.url, "https://api.uptimerobot.com/v3/monitors?limit=200");
  assert.equal(requested.options.headers.Authorization, "Bearer test-key");
  assert.deepEqual(result, { id: "123", url: endpoint, status: "UP", interval: 300 });
});
test("UptimeRobot verification rejects a monitor pointed at another URL", async () => {
  await assert.rejects(verifyUptimeRobotMonitor({ apiKey: "test-key", monitorId: "123", endpoint,
    fetchImpl: async () => new Response(JSON.stringify({ data: [{ id: 123, url: "https://example.com" }] }), { status: 200 })
  }), (error) => error.code === "UPTIMEROBOT_MONITOR_NOT_FOUND");
});
test("UptimeRobot verification requires a monitor ID", async () => {
  await assert.rejects(verifyUptimeRobotMonitor({ apiKey: "test-key", monitorId: "", endpoint }),
    (error) => error.code === "UPTIMEROBOT_MONITOR_ID_REQUIRED");
});
test("UptimeRobot verification rejects provider API failures", async () => {
  await assert.rejects(verifyUptimeRobotMonitor({ apiKey: "test-key", monitorId: "123", endpoint,
    fetchImpl: async () => new Response("denied", { status: 401 })
  }), (error) => error.code === "UPTIMEROBOT_API_REJECTED");
});
