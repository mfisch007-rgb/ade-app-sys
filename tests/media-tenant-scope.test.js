import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MediaEngine } from "../src/media/MediaEngine.js";

// Media/gallery audit:
//  - MediaEngine + MediaRegistry are the single canonical media authority.
//  - Product-theatre artefacts are tenant-scoped and fail closed on mismatch.
//  - No second/legacy media engine is wired into the runtime.

const eventBus = { publish() {} };

test("theatre gallery is scoped to the caller's tenant", () => {
  const m = new MediaEngine({ eventBus });
  const a = m.generateFromCommand({ cmd: "CREATE VIDEO about A LANG:en 20 SEC", tenantId: "org-a" });
  const b = m.generateFromCommand({ cmd: "CREATE VIDEO about B LANG:en 20 SEC", tenantId: "org-b" });

  assert.deepEqual(m.listTheatreGallery({ tenantId: "org-a" }).map((g) => g.requestId), [a.requestId]);
  assert.deepEqual(m.listTheatreGallery({ tenantId: "org-b" }).map((g) => g.requestId), [b.requestId]);
  assert.deepEqual(m.listTheatreGallery({ tenantId: "org-c" }), []);
});

test("theatre defaults to a legacy scope when no tenant claim exists", () => {
  const m = new MediaEngine({ eventBus });
  const d = m.generateFromCommand({ cmd: "CREATE VIDEO about default LANG:en 20 SEC" });
  assert.ok(m.listTheatreGallery().some((g) => g.requestId === d.requestId));
  assert.ok(m.listTheatreGallery({ tenantId: null }).some((g) => g.requestId === d.requestId));
});

test("cross-tenant theatre access fails closed", () => {
  const m = new MediaEngine({ eventBus });
  const r = m.generateFromCommand({ cmd: "CREATE VIDEO about A LANG:en 20 SEC", tenantId: "org-a" });

  assert.throws(() => m.attachUploads(r.requestId, [], { tenantId: "org-b" }), /not found/i);
  assert.throws(() => m.authorizeSend(r.requestId, { tenantId: "org-b" }), /not found/i);
  assert.throws(() => m.markSent(r.requestId, ["YOUTUBE"], { tenantId: "org-b" }), /not found/i);
  assert.equal(m.getMediaRequest(r.requestId, { tenantId: "org-b" }), null);

  assert.ok(m.getMediaRequest(r.requestId, { tenantId: "org-a" }));
  assert.equal(m.authorizeSend(r.requestId, { tenantId: "org-a" }).theatre.delivery.status, "AUTHORIZED");
});

test("theatre expiry still purges within the tenant scope", () => {
  const m = new MediaEngine({ eventBus });
  const r = m.generateFromCommand({ cmd: "CREATE VIDEO about A LANG:en 20 SEC", tenantId: "org-a" });
  m.getMediaRequest(r.requestId, { tenantId: "org-a" }).theatre.expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(m.purgeExpired().purged, 1);
  assert.equal(m.getMediaRequest(r.requestId, { tenantId: "org-a" }), null);
});

test("runtime wires exactly one canonical media engine and registry", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.equal((app.match(/new MediaEngine\s*\(/g) || []).length, 1);
  assert.equal((app.match(/new MediaRegistry\s*\(/g) || []).length, 1);
  assert.match(app, /import\s+\{\s*MediaEngine\s*\}\s+from\s+"\.\/media\/MediaEngine\.js"/);
  assert.match(app, /import\s+\{\s*MediaRegistry\s*\}\s+from\s+"\.\/media\/MediaRegistry\.js"/);
});

test("no legacy/second media engine is imported by the runtime", () => {
  const srcRoot = fileURLToPath(new URL("../src/", import.meta.url));
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const stat = statSync(full);
      if (stat.isDirectory()) { walk(full); continue; }
      if (!name.endsWith(".js")) continue;
      if (name === "MarketingAIStudio.js") continue;
      const text = readFileSync(full, "utf8");
      if (/MarketingAIStudio/.test(text)) offenders.push(full);
    }
  };
  walk(srcRoot);
  assert.deepEqual(offenders, [], `legacy media engine imported by: ${offenders.join(", ")}`);
});

test("theatre routes thread the caller's tenant into the engine", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /generateFromCommand\(\{[^}]*tenantId:\s*req\.tenantId/);
  assert.match(app, /attachUploads\([^)]*\{[^}]*tenantId:\s*req\.tenantId/);
  assert.match(app, /listTheatreGallery\(\{[^}]*tenantId:\s*req\.tenantId/);
  assert.match(app, /authorizeSend\([^)]*\{[^}]*tenantId:\s*req\.tenantId/);
  assert.match(app, /markSent\([^)]*\{[^}]*tenantId:\s*req\.tenantId/);
});
