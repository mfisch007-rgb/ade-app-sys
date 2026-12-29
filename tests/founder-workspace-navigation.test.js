// Regression contracts for the authorized Admin/Operator workspace and product-navigation UI.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(path.resolve(process.cwd(), "public/index.html"), "utf8");

test("Authorized elevated roles retain a persistent authenticated Workspace shortcut", () => {
  assert.match(source, /data-testid':'header-workspace-shortcut'/);
  assert.match(source, /go\('Workspace'\);setWsModule\('overview'\)/);
});

test("product-surface refresh preserves the last successful inventory snapshot", () => {
  assert.match(source, /setSurfaceLoadState\(current=>current==='ready'\?'ready':'unavailable'\)/);
  assert.match(source, /surfaceLoadState==='ready'\?avail:surfaceLoadState==='loading'\?'…':'—'/);
  assert.match(source, /LAST SUCCESSFUL SNAPSHOT/);
});

test("executive Action Required messages use explicit accessible high-contrast styling", () => {
  assert.match(source, /\.wsAlertRow\{[^}]*background:#fff7e6[^}]*color:#713f12!important/s);
  assert.match(source, /className:'wsAlertList','aria-live':'polite'/);
  assert.match(source, /className:'wsAlertRow',role:'alert'/);
});

test("PROCARTA distinguishes public assessment intake from authorized workspace", () => {
  assert.match(source, /Open Public Assessment · Public/);
  assert.match(source, /data-testid":"procarta-return-workspace"/);
});

test("AWBULI provides direct workspace return and connection administration actions", () => {
  assert.match(source, /Configure Connections/);
  assert.match(source, /Return to Workspace/);
  assert.match(source, /Admin Console · L2/);
});

test("PROCARTA workspace distinguishes loading, incomplete and unavailable engine status", () => {
  assert.match(source, /procartaStatusLoadState/);
  assert.match(source, /CHECKING ENGINE/);
  assert.match(source, /ENGINE RESPONSE INCOMPLETE/);
  assert.match(source, /ENGINE STATUS UNAVAILABLE/);
});
