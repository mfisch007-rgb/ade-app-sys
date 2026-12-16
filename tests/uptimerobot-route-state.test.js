import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("UptimeRobot configuration does not falsely advance lastVerified", () => {
  const start = source.indexOf("app.post('/api/v1/integrations/uptimerobot/configure'");
  const end = source.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = source.slice(start, end);
  assert.doesNotMatch(route, /lastVerified\s*=/, "configuration is not verification");
  assert.match(route, /verificationInvalidated/);
  assert.match(route, /if \(!k\) \{ if \(cur\.apiKey\) verificationInvalidated = true;/, "removing a key must invalidate prior verification");
  assert.match(route, /delete cur\.lastVerified/);
});

test("UptimeRobot successful API verification awaits durable persistence", () => {
  const start = source.indexOf("app.post('/api/v1/integrations/uptimerobot/verify'");
  const end = source.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = source.slice(start, end);
  assert.match(route, /await runtimeConfig\.writeSectionAsync\("uptimeRobot", cfg\)/);
  assert.match(route, /await runtimeConfig\.flush\(\)/);
  assert.match(route, /alertDeliveryVerified:false/);
});
