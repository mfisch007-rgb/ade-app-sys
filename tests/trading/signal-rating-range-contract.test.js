import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const appPath = fileURLToPath(new URL("../../src/app.js", import.meta.url));
const founderPath = fileURLToPath(new URL("../../public/founder.html", import.meta.url));
const app = fs.readFileSync(appPath, "utf8");
const founder = fs.readFileSync(founderPath, "utf8");

test("trading analysis enforces both minimum and maximum confidence thresholds", () => {
  assert.match(app, /maxConfidencePercent\s*<\s*minConfidence\s*\*\s*100/);
  assert.match(app, /ABOVE_MAX_CONFIDENCE/);
  assert.match(app, /maxConfidencePass/);
});

test("paper execution rechecks the configured confidence ceiling server-side", () => {
  const paperRoute = app.slice(app.indexOf("app.post('/api/v1/trading/paper'"), app.indexOf("app.post('/api/v1/trading/paper/:id/close'"));
  assert.match(paperRoute, /maxConfidencePercent/);
  assert.match(paperRoute, /observedConfidence/);
  assert.match(paperRoute, /QUALITY_THRESHOLD_BLOCKED/);
});

test("Founder trading form exposes the rating range and sends it to both analysis and execution", () => {
  assert.match(founder, /minConfidencePercent/);
  assert.match(founder, /maxConfidencePercent/);
  assert.match(founder, /MINIMUM SIGNAL RATING/);
  assert.match(founder, /MAXIMUM SIGNAL RATING/);
});
