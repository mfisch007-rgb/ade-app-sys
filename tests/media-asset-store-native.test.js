import { test } from "node:test";
import assert from "node:assert/strict";
import { MediaAssetStore } from "../src/media/MediaAssetStore.js";
import NativePromoProvider from "../src/media/NativePromoProvider.js";

function response(status, bytes = null) {
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: () => "image/svg+xml" },
    async json() { return {}; },
    async text() { return ""; },
    async arrayBuffer() { return bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : new ArrayBuffer(0); }
  };
}
function fixture() {
  const metadata = new Map();
  const objects = new Map();
  const store = {
    async get(key, fallback = null) { return metadata.has(key) ? metadata.get(key) : fallback; },
    async set(key, value) { metadata.set(key, structuredClone(value)); return value; },
    async list(prefix = "") { return [...metadata.entries()].filter(([key]) => key.startsWith(prefix)).map(([key,value]) => ({key,value})); }
  };
  const fetchImpl = async (url, options = {}) => {
    if (url.includes("/storage/v1/bucket/")) return response(404);
    if (url.endsWith("/storage/v1/bucket")) return response(200);
    if (url.includes("/storage/v1/object/authenticated/")) {
      const path = decodeURIComponent(url.split("/storage/v1/object/authenticated/")[1]);
      return objects.has(path) ? response(200, objects.get(path)) : response(404);
    }
    if (url.includes("/storage/v1/object/") && options.method === "POST") {
      const path = decodeURIComponent(url.split("/storage/v1/object/")[1]);
      objects.set(path, Buffer.from(options.body));
      return response(200);
    }
    return response(500);
  };
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SECRET_KEY = "server-test-key";
  return { store, assetStore: new MediaAssetStore({ store, fetchImpl }) };
}

test("native SVG output persists, retrieves and downloads through the tenant-scoped asset store", async () => {
  const f = fixture();
  const jobs = new Map();
  const jobStore = {
    async set(key, value) { jobs.set(key, structuredClone(value)); },
    async get(key, fallback = null) { return jobs.has(key) ? jobs.get(key) : fallback; }
  };
  const provider = new NativePromoProvider({ assetStore: f.assetStore, store: jobStore });
  const created = await provider.create({ tenantId: "tenant-a", prompt: "A real campaign", options: { headline: "Operate smarter" } });
  assert.equal(created.status, "SUCCEEDED");
  assert.ok(created.asset.assetId);
  const recovered = await provider.get({ tenantId: "tenant-a", jobId: created.id });
  assert.equal(recovered.asset.assetId, created.asset.assetId);
  assert.equal(await provider.get({ tenantId: "tenant-b", jobId: created.id }), null);
  const downloaded = await f.assetStore.download(created.asset.assetId, { tenantId: "tenant-a" });
  assert.equal(downloaded.mimeType, "image/svg+xml");
  assert.match(downloaded.bytes.toString("utf8"), /Operate smarter/);
  assert.equal(await f.assetStore.download(created.asset.assetId, { tenantId: "tenant-b" }), null);
});

test("MediaAssetStore rejects caller-supplied SVG", async () => {
  const f = fixture();
  await assert.rejects(
    f.assetStore.create({ tenantId: "tenant-a", name: "untrusted.svg", mimeType: "image/svg+xml", bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') }),
    /MEDIA_MIME_NOT_ALLOWED/
  );
});
