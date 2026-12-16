import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");

test("Resend status has one canonical registration and preserves both consumer aliases", () => {
  const registrations = source.match(/app\.get\(['"]\/api\/v1\/email\/status['"]/g) || [];
  assert.equal(registrations.length, 1, "duplicate Express registrations must not shadow one another");
  const start = source.indexOf("app.get('/api/v1/email/status'");
  const end = source.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start, "canonical status handler must be present");
  const handler = source.slice(start, end);
  assert.match(handler, /security\.requireLevel\(2\)/, "retain the existing authorization boundary");
  assert.match(handler, /status:\s*payload/, "preserve the status response alias");
  assert.match(handler, /email:\s*payload/, "preserve the email response alias");
});
