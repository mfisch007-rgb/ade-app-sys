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



test("media object is deleted when initial metadata persistence fails", async () => {
  const { MediaAssetStore } = await import("../src/media/MediaAssetStore.js");
  const objects = new Map();
  const store = {
    async get() { return null; },
    async set() { throw new Error("metadata unavailable"); },
    async list() { return []; }
  };
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/storage/v1/bucket/ade-media")) return new Response(null, { status: 200 });
    if (url.includes("/storage/v1/object/ade-media/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/ade-media/")[1]);
      if (options.method === "POST") { objects.set(path, Buffer.from(options.body)); return new Response(null, { status: 200 }); }
      if (options.method === "DELETE") { objects.delete(path); return new Response(null, { status: 200 }); }
    }
    throw new Error("Unexpected storage request: " + url);
  };
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY };
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-server-secret";
  try {
    const assets = new MediaAssetStore({ store, fetchImpl });
    await assert.rejects(
      assets.create({ tenantId: "org-a", name: "orphan.png", mimeType: "image/png", bytes: Buffer.from("payload") }),
      (error) => error.code === "MEDIA_METADATA_WRITE_FAILED_OBJECT_REMOVED"
    );
    assert.equal(objects.size, 0);
  } finally {
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = old.key;
  }
});

test("media version object is deleted when version metadata persistence fails", async () => {
  const { MediaAssetStore } = await import("../src/media/MediaAssetStore.js");
  const objects = new Map();
  let writes = 0;
  let metadata = null;
  const store = {
    async get() { return metadata ? structuredClone(metadata) : null; },
    async set(_key, value) {
      writes += 1;
      if (writes === 2) throw new Error("metadata unavailable");
      metadata = structuredClone(value);
    },
    async list() { return []; }
  };
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/storage/v1/bucket/ade-media")) return new Response(null, { status: 200 });
    if (url.includes("/storage/v1/object/ade-media/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/ade-media/")[1]);
      if (options.method === "POST") { objects.set(path, Buffer.from(options.body)); return new Response(null, { status: 200 }); }
      if (options.method === "DELETE") { objects.delete(path); return new Response(null, { status: 200 }); }
    }
    if (url.includes("/storage/v1/object/authenticated/ade-media/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/authenticated/ade-media/")[1]);
      return new Response(objects.get(path) || null, { status: objects.has(path) ? 200 : 404 });
    }
    throw new Error("Unexpected storage request: " + url);
  };
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY };
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-server-secret";
  try {
    const assets = new MediaAssetStore({ store, fetchImpl });
    const first = await assets.create({ tenantId: "org-a", name: "version.png", mimeType: "image/png", bytes: Buffer.from("v1") });
    await assert.rejects(
      assets.addVersion(first.assetId, { tenantId: "org-a", bytes: Buffer.from("v2"), mimeType: "image/png" }),
      (error) => error.code === "MEDIA_METADATA_WRITE_FAILED_OBJECT_REMOVED"
    );
    assert.equal(objects.size, 1);
    assert.equal((await assets.history(first.assetId, { tenantId: "org-a" })).currentVersion, 1);
  } finally {
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = old.key;
  }
});

test("media asset store persists binary object metadata and version history through canonical storage", async () => {
  const { MediaAssetStore } = await import("../src/media/MediaAssetStore.js");
  const values = new Map();
  const objects = new Map();
  const store = {
    async get(k, d = null) { return values.has(k) ? structuredClone(values.get(k)) : d; },
    async set(k, v) { values.set(k, structuredClone(v)); },
    async list(prefix = "") { return [...values.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })); }
  };
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith("/storage/v1/bucket/ade-media")) return new Response(null, { status: 200 });
    if (url.endsWith("/storage/v1/bucket")) return new Response(null, { status: 200 });
    if (url.includes("/storage/v1/object/ade-media/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/ade-media/")[1]);
      if (options.method === "POST") { objects.set(path, Buffer.from(options.body)); return new Response(null, { status: 200 }); }
      return new Response(objects.get(path) || null, { status: objects.has(path) ? 200 : 404 });
    }
    if (url.includes("/storage/v1/object/authenticated/ade-media/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/authenticated/ade-media/")[1]);
      return new Response(objects.get(path) || null, { status: objects.has(path) ? 200 : 404 });
    }
    throw new Error("Unexpected storage request: " + url);
  };
  const old = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY };
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "test-server-secret";
  try {
    const assets = new MediaAssetStore({ store, fetchImpl });
    const first = await assets.create({ tenantId: "org-a", name: "proof.png", mimeType: "image/png", bytes: Buffer.from("image-one") });
    assert.equal(first.currentVersion, 1);
    assert.equal((await assets.list({ tenantId: "org-a" })).length, 1);
    assert.equal((await assets.list({ tenantId: "org-b" })).length, 0);
    const updated = await assets.addVersion(first.assetId, { tenantId: "org-a", bytes: Buffer.from("image-two"), mimeType: "image/png" });
    assert.equal(updated.currentVersion, 2);
    assert.equal((await assets.history(first.assetId, { tenantId: "org-a" })).versions.length, 2);
    assert.equal((await assets.download(first.assetId, { tenantId: "org-a", version: 1 })).bytes.toString(), "image-one");
    assert.equal((await assets.download(first.assetId, { tenantId: "org-a" })).bytes.toString(), "image-two");
    assert.equal(await assets.history(first.assetId, { tenantId: "org-b" }), null);
  } finally {
    if (old.url === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = old.url;
    if (old.key === undefined) delete process.env.SUPABASE_SECRET_KEY; else process.env.SUPABASE_SECRET_KEY = old.key;
  }
});
