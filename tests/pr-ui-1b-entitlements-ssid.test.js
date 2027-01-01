import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ade-pr-ui-1b-"));
process.chdir(root);
process.env.ADE_CREDENTIAL_STORE_FILE = path.join(root, "admin-credential.json");
process.env.ADE_ADMIN_PIN_HASH = await bcrypt.hash("482916", 4);
const { app, kernelReady } = await import("../src/app.js");
const IdentityOnboarding = (await import("../src/kernel/IdentityOnboarding.js")).default;
const HttpSecurityBoundary = (await import("../src/security/HttpSecurityBoundary.js")).default;
const identity = IdentityOnboarding.getInstance();
await identity.credentialStore.ensureInitialized(process.env.ADE_ADMIN_PIN_HASH);
const adminBoundary = new HttpSecurityBoundary({ identity, credentialStore: identity.credentialStore });
const adminSession = await adminBoundary.authenticatePin("482916");
let server, base;
const issue = (subject, level, persona, pinVerified = false) => identity.issueSession({ subject, level, persona, metadata: { pinVerified } }).token;
async function call(token, method, url, body) {
  const response = await fetch(base + url, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})), headers: response.headers };
}
before(async () => { await kernelReady; await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); }); base = "http://127.0.0.1:" + server.address().port; });
after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); process.chdir(path.dirname(root)); fs.rmSync(root, { recursive: true, force: true }); });
test("PR-UI-1B default-denies unentitled operator/partner/viewer on Forex, Binary and Gaming", async () => {
  for (const [persona, level] of [["OPERATOR", 2], ["PARTNER", 2], ["VIEWER", 2]]) {
    const token = issue("pr1b-" + persona.toLowerCase(), level, persona);
    assert.equal((await call(token, "POST", "/api/v1/trading/analyze", { kind: "FOREX" })).status, 403);
    assert.equal((await call(token, "POST", "/api/v1/trading/analyze", { kind: "BINARY" })).status, 403);
    assert.equal((await call(token, "POST", "/api/v1/gaming/aviator/analyze", {})).status, 403);
  }
});
test("Founder L3/L4 without verified PIN is denied scope grant/revoke and SSID reveal", async () => {
  const scopes = ["trading.binary", "trading.forex", "gaming.capabilities", "trading_and_gaming.all"];
  for (const level of [3, 4]) {
    const baseFounder = issue("pr1b-founder-base-" + level, level, "FOUNDER");
    for (const scope of scopes) {
      const route = "/api/v1/admin/trading/entitlements/base-founder-" + level + "/scopes/" + encodeURIComponent(scope);
      assert.equal((await call(baseFounder, "POST", route)).status, 403);
      assert.equal((await call(baseFounder, "DELETE", route)).status, 403);
    }
    assert.equal((await call(baseFounder, "POST", "/api/v1/connectors/sessions/reveal", {})).status, 403);
  }
});
test("PIN-elevated Founder L3/L4 and verified bootstrap Admin grant/revoke scopes and reveal SSIDs", async () => {
  const scopes = ["trading.binary", "trading.forex", "gaming.capabilities", "trading_and_gaming.all"];
  for (const [label, token] of [
    ["founder-l3", issue("pr1b-founder-l3", 3, "FOUNDER", true)],
    ["founder-l4", issue("pr1b-founder-l4", 4, "FOUNDER", true)],
    ["bootstrap-admin", adminSession.token]
  ]) {
    assert.equal((await call(token, "POST", "/api/v1/connectors/sessions/reveal", {})).status, 200);
    for (const scope of scopes) {
    for (const scope of scopes) {
      const userId = "pr1b-" + label + "-" + scope.replace(/[^a-z]+/g, "-");
      const route = "/api/v1/admin/trading/entitlements/" + encodeURIComponent(userId) + "/scopes/" + encodeURIComponent(scope);
      const granted = await call(token, "POST", route);
      assert.equal(granted.status, 201, JSON.stringify(granted.body));
      assert.ok(granted.body.entitlement.scopes.includes(scope));
      const revoked = await call(token, "DELETE", route);
      assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
      assert.equal(revoked.body.scopes.includes(scope), false);
    }
  }
});
test("Partner, Viewer and Trial cannot read connector session metadata", async () => {
  for (const persona of ["PARTNER", "VIEWER", "TRIAL"]) {
    const token = issue("pr1b-session-" + persona.toLowerCase(), 1, persona);
    assert.equal((await call(token, "GET", "/api/v1/connectors/sessions")).status, 403);
  }
  assert.equal((await call(null, "GET", "/api/v1/connectors/sessions")).status, 401);
});
