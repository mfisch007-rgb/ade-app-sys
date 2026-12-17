import { test } from "node:test";
import assert from "node:assert/strict";
import ReplicateMediaProvider from "../src/media/ReplicateMediaProvider.js";

function memoryStore() {
  const data = new Map();
  return { async set(k,v) { data.set(k, structuredClone(v)); }, async get(k,fallback=null) { return data.has(k) ? structuredClone(data.get(k)) : fallback; }, data };
}
function response(body, status=200, headers={}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
}

test("Replicate submits a real image job and stores completed bytes in tenant-private asset storage", async () => {
  const store = memoryStore(), calls = [], created = [];
  const assetStore = { async create(input) { created.push(input); return { assetId: "asset-tenant-a-1", name: input.name, mimeType: input.mimeType, bytes: input.bytes.length }; } };
  let predictionCalls = 0;
  const fetchImpl = async (url, options={}) => {
    calls.push({url,options});
    if (url.includes("/models/")) return response({ id: "pred-123", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/pred-123" } });
    if (url.includes("/predictions/pred-123")) return response({ id: "pred-123", status: "succeeded", output: "https://replicate.delivery/test/image.png" });
    if (url === "https://replicate.delivery/test/image.png") return new Response(new Uint8Array([1,2,3,4]), { status: 200, headers: { "content-type": "image/png" } });
    throw new Error("Unexpected URL " + url);
  };
  const provider = new ReplicateMediaProvider({ store, assetStore, fetchImpl, token: "r8_test", imageModel: "owner/image-model" });
  const job = await provider.create({ tenantId: "tenant-a", type: "image", prompt: "An ADE operations dashboard" });
  assert.equal(job.status, "STARTING");
  assert.equal(calls[0].url, "https://api.replicate.com/v1/models/owner/image-model/predictions");
  const completed = await provider.get({ tenantId: "tenant-a", jobId: job.id });
  assert.equal(completed.status, "SUCCEEDED");
  assert.equal(completed.outputAvailable, true);
  assert.equal(completed.asset.assetId, "asset-tenant-a-1");
  assert.equal(created[0].tenantId, "tenant-a");
  assert.equal(created[0].mimeType, "image/png");
  assert.equal(calls[0].options.headers.Authorization, "Bearer r8_test");
});

test("Replicate jobs cannot be read across tenants", async () => {
  const store = memoryStore();
  const provider = new ReplicateMediaProvider({ store, assetStore: { create: async () => ({}) }, token: "r8_test", imageModel: "owner/image-model", fetchImpl: async () => response({id:"pred-a",status:"starting",urls:{get:"https://api.replicate.com/v1/predictions/pred-a"}}) });
  const job = await provider.create({ tenantId: "tenant-a", type: "image", prompt: "Private tenant image" });
  assert.equal(await provider.get({ tenantId: "tenant-b", jobId: job.id }), null);
});

test("Replicate output URLs outside the provider delivery host are rejected", async () => {
  const store = memoryStore();
  const provider = new ReplicateMediaProvider({
    store, assetStore: { create: async () => ({}) }, token: "r8_test", imageModel: "owner/image-model",
    fetchImpl: async (url) => url.includes("/models/") ? response({id:"pred-x",status:"starting",urls:{get:"https://api.replicate.com/v1/predictions/pred-x"}}) : response({id:"pred-x",status:"succeeded",output:"https://evil.example/image.png"})
  });
  const job = await provider.create({tenantId:"tenant-a",type:"image",prompt:"test"});
  await assert.rejects(provider.get({tenantId:"tenant-a",jobId:job.id}), /MEDIA_PROVIDER_OUTPUT_HOST_REJECTED/);
});

test("Replicate fails closed when provider credentials or model selection are absent", async () => {
  const provider = new ReplicateMediaProvider({ store: memoryStore(), assetStore: { create: async () => ({}) }, token: null, imageModel: null });
  await assert.rejects(provider.create({tenantId:"tenant-a",type:"image",prompt:"test"}), /MEDIA_PROVIDER_CREDENTIALS_REQUIRED/);
});

test("Replicate account credential verification is authenticated and never returns the token", async () => {
  let authorization = "";
  const provider = new ReplicateMediaProvider({
    store: memoryStore(), assetStore: { create: async () => ({}) },
    fetchImpl: async (url, options = {}) => {
      assert.equal(url, "https://api.replicate.com/v1/account");
      authorization = options.headers.Authorization;
      return response({ username: "ade-org", type: "organization" });
    }
  });
  const result = await provider.verifyCredentials({ tenantId: "tenant-a", token: "r8_test_secret" });
  assert.equal(authorization, "Bearer r8_test_secret");
  assert.equal(result.verified, true);
  assert.equal(result.account.username, "ade-org");
  assert.equal(JSON.stringify(result).includes("r8_test_secret"), false);
});

test("tenant vault prevents platform Replicate token fallback for named tenants", async () => {
  const provider = new ReplicateMediaProvider({
    store: memoryStore(), assetStore: { create: async () => ({}) },
    token: "r8_platform_token", secrets: { getSecret: () => null },
    configStore: { async readSectionAsync() { return { "tenant-a": { REPLICATE: { models: { image: "owner/image-model" } } } }; } }
  });
  await assert.rejects(provider.create({ tenantId: "tenant-a", type: "image", prompt: "private tenant output" }), /MEDIA_PROVIDER_CREDENTIALS_REQUIRED/);
});


test("Replicate synchronous success is not accepted until output bytes are stored", async () => {
  const store = memoryStore(), created = [];
  const provider = new ReplicateMediaProvider({
    store,
    assetStore: { async create(input) { created.push(input); return { assetId: "asset-immediate", name: input.name, mimeType: input.mimeType }; } },
    token: "r8_test", imageModel: "owner/image-model",
    fetchImpl: async (url) => {
      if (url.includes("/models/")) return response({ id: "pred-immediate", status: "succeeded", output: "https://replicate.delivery/test/immediate.png", urls: { get: "https://api.replicate.com/v1/predictions/pred-immediate" } });
      if (url.includes("/predictions/pred-immediate")) return response({ id: "pred-immediate", status: "succeeded", output: "https://replicate.delivery/test/immediate.png" });
      if (url === "https://replicate.delivery/test/immediate.png") return new Response(new Uint8Array([7,8,9]), { status: 200, headers: { "content-type": "image/png" } });
      throw new Error("Unexpected URL " + url);
    }
  });
  const started = await provider.create({ tenantId: "tenant-a", type: "image", prompt: "Immediate image" });
  assert.equal(started.status, "SUCCEEDED");
  assert.equal(started.outputAvailable, false);
  const completed = await provider.get({ tenantId: "tenant-a", jobId: started.id });
  assert.equal(completed.outputAvailable, true);
  assert.equal(completed.asset.assetId, "asset-immediate");
  assert.equal(created.length, 1);
});


test("default_tenant media assets resolve credentials through the canonical default tenant scope", async () => {
  const store = memoryStore(), auth = [];
  const provider = new ReplicateMediaProvider({
    store, assetStore: { create: async () => ({}) },
    secrets: { getSecret: (name) => name === "ADE_REPLICATE_default" ? "r8_default_tenant" : null },
    configStore: { async readSectionAsync() { return { default: { REPLICATE: { models: { image: "owner/image-model" } } } }; } },
    fetchImpl: async (url, options = {}) => {
      auth.push(options.headers?.Authorization);
      if (url.includes("/models/")) return response({ id: "pred-default", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/pred-default" } });
      if (url.includes("/predictions/pred-default")) return response({ id: "pred-default", status: "failed", error: "test failure" });
      throw new Error("Unexpected URL " + url);
    }
  });
  const job = await provider.create({ tenantId: "default_tenant", providerTenantId: "default", type: "image", prompt: "Default tenant image" });
  assert.equal(job.status, "STARTING");
  const polled = await provider.get({ tenantId: "default_tenant", jobId: job.id });
  assert.equal(polled.status, "FAILED");
  assert.ok(auth.every((value) => value === "Bearer r8_default_tenant"));
});


test("Replicate WebM video output keeps its true extension and MIME type", async () => {
  const created = [];
  const provider = new ReplicateMediaProvider({
    store: memoryStore(),
    assetStore: { async create(input) { created.push(input); return { assetId: "asset-webm", name: input.name, mimeType: input.mimeType }; } },
    token: "r8_test", videoModel: "owner/video-model",
    fetchImpl: async (url) => {
      if (url.includes("/models/")) return response({ id: "pred-webm", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/pred-webm" } });
      if (url.includes("/predictions/pred-webm")) return response({ id: "pred-webm", status: "succeeded", output: "https://replicate.delivery/test/video.webm" });
      if (url === "https://replicate.delivery/test/video.webm") return new Response(new Uint8Array([1,2,3,4]), { status: 200, headers: { "content-type": "video/webm" } });
      throw new Error("Unexpected URL " + url);
    }
  });
  const job = await provider.create({ tenantId: "tenant-video", type: "video", prompt: "A real WebM video" });
  const completed = await provider.get({ tenantId: "tenant-video", jobId: job.id });
  assert.equal(completed.outputAvailable, true);
  assert.equal(completed.asset.mimeType, "video/webm");
  assert.match(created[0].name, /\.webm$/);
});
