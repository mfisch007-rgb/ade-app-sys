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
  assert.match(route, /secrets\.setSecret\("ADE_UPTIMEROBOT_platform", k\)/, "the key is encrypted in the tenant vault");
  assert.match(route, /delete cur\.apiKey/, "plaintext keys are not retained in runtime config");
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

test("UptimeRobot raw API keys are not stored in the runtime configuration section", () => {
  const start = source.indexOf("app.post('/api/v1/integrations/uptimerobot/configure'");
  const end = source.indexOf("\\n});", start);
  const route = source.slice(start, end);
  assert.match(route, /secrets\.setSecret\("ADE_UPTIMEROBOT_platform"/);
  assert.match(route, /delete cur\.apiKey/);
  assert.match(route, /credentialStorage:"ENCRYPTED_TENANT_VAULT"/);
});
