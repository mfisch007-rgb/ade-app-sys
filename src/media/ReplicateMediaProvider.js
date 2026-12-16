import crypto from "node:crypto";

const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm"]);

function fail(code, detail) {
  const error = new Error(code + (detail ? ": " + detail : ""));
  error.code = code;
  return error;
}

export class ReplicateMediaProvider {
  constructor({ store, assetStore, fetchImpl = globalThis.fetch, token = process.env.REPLICATE_API_TOKEN, imageModel = process.env.ADE_REPLICATE_IMAGE_MODEL, videoModel = process.env.ADE_REPLICATE_VIDEO_MODEL } = {}) {
    this.store = store;
    this.assetStore = assetStore;
    this.fetch = fetchImpl;
    this.token = token || null;
    this.models = { image: imageModel || null, video: videoModel || null };
  }

  #tenant(value) {
    const tenant = String(value || "").trim().slice(0, 80);
    if (!tenant) throw fail("MEDIA_TENANT_REQUIRED");
    return tenant;
  }

  #model(type) {
    if (!this.token) throw fail("MEDIA_PROVIDER_CREDENTIALS_REQUIRED");
    const model = String(this.models[type] || "");
    if (!/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/i.test(model)) {
      throw fail("MEDIA_PROVIDER_MODEL_NOT_CONFIGURED", "Configure ADE_REPLICATE_" + type.toUpperCase() + "_MODEL as owner/model.");
    }
    return model;
  }

  #jobKey(tenant, id) {
    return "media:render-job:v1:" + encodeURIComponent(tenant) + ":" + id;
  }

  async create({ tenantId, type, prompt, options = {}, createdBy = null } = {}) {
    const tenant = this.#tenant(tenantId);
    const kind = String(type || "").toLowerCase();
    if (!["image", "video"].includes(kind)) throw fail("MEDIA_TYPE_UNSUPPORTED");
    const text = String(prompt || "").trim().slice(0, 4000);
    if (!text) throw fail("MEDIA_PROMPT_REQUIRED");
    const model = this.#model(kind);
    const safeOptions = options && typeof options === "object" && !Array.isArray(options) ? { ...options } : {};
    for (const key of Object.keys(safeOptions)) {
      if (/token|secret|password|authorization|api.?key|callback|webhook|url/i.test(key)) delete safeOptions[key];
    }
    const response = await this.fetch("https://api.replicate.com/v1/models/" + model + "/predictions", {
      method: "POST",
      headers: { Authorization: "Bearer " + this.token, "Content-Type": "application/json", Prefer: "wait=1" },
      body: JSON.stringify({ input: { ...safeOptions, prompt: text } })
    });
    const prediction = await response.json().catch(() => null);
    if (!response.ok || !prediction?.id || !prediction?.status) {
      throw fail("MEDIA_PROVIDER_SUBMISSION_FAILED", String(prediction?.detail || prediction?.error || ("HTTP " + response.status)).slice(0, 180));
    }
    const job = {
      id: String(prediction.id), tenantId: tenant, type: kind, model,
      prompt: text, status: String(prediction.status).toUpperCase(),
      provider: "REPLICATE", providerUrl: prediction.urls?.get || null,
      createdAt: new Date().toISOString(), createdBy: createdBy ? String(createdBy).slice(0, 120) : null,
      asset: null, error: null
    };
    await this.store.set(this.#jobKey(tenant, job.id), job);
    return this.#public(job);
  }

  async get({ tenantId, jobId } = {}) {
    const tenant = this.#tenant(tenantId);
    const id = String(jobId || "").slice(0, 120);
    const key = this.#jobKey(tenant, id);
    const job = await this.store.get(key, null);
    if (!job || job.tenantId !== tenant) return null;
    if (["SUCCEEDED", "FAILED", "CANCELED"].includes(job.status)) return this.#public(job);
    if (!job.providerUrl || !/^https:\/\/api\.replicate\.com\/v1\/predictions\/[a-zA-Z0-9_-]+$/.test(job.providerUrl)) {
      throw fail("MEDIA_PROVIDER_POLL_URL_INVALID");
    }
    const response = await this.fetch(job.providerUrl, { headers: { Authorization: "Bearer " + this.token } });
    const prediction = await response.json().catch(() => null);
    if (!response.ok || !prediction?.status) throw fail("MEDIA_PROVIDER_POLL_FAILED", "HTTP " + response.status);
    job.status = String(prediction.status).toUpperCase();
    if (["FAILED", "CANCELED"].includes(job.status)) {
      job.error = String(prediction.error || job.status).slice(0, 240);
      job.updatedAt = new Date().toISOString();
      await this.store.set(key, job);
      return this.#public(job);
    }
    if (job.status === "SUCCEEDED") {
      const outputUrl = Array.isArray(prediction.output) ? prediction.output.find((x) => typeof x === "string") : prediction.output;
      if (typeof outputUrl !== "string") throw fail("MEDIA_PROVIDER_OUTPUT_MISSING");
      let parsed;
      try { parsed = new URL(outputUrl); } catch { throw fail("MEDIA_PROVIDER_OUTPUT_URL_INVALID"); }
      if (parsed.protocol !== "https:" || !(parsed.hostname === "replicate.delivery" || parsed.hostname.endsWith(".replicate.delivery"))) {
        throw fail("MEDIA_PROVIDER_OUTPUT_HOST_REJECTED");
      }
      const fileResponse = await this.fetch(parsed.toString());
      if (!fileResponse.ok) throw fail("MEDIA_OUTPUT_DOWNLOAD_FAILED", "HTTP " + fileResponse.status);
      const mimeType = String(fileResponse.headers.get("content-type") || "").split(";")[0].toLowerCase();
      if (!ALLOWED_MIME.has(mimeType) || (job.type === "image" && !mimeType.startsWith("image/")) || (job.type === "video" && !mimeType.startsWith("video/"))) {
        throw fail("MEDIA_OUTPUT_MIME_REJECTED");
      }
      const bytes = Buffer.from(await fileResponse.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_OUTPUT_BYTES) throw fail("MEDIA_OUTPUT_SIZE_INVALID");
      const asset = await this.assetStore.create({
        tenantId: tenant, name: "ade-" + job.type + "-" + id + (job.type === "video" ? ".mp4" : "." + mimeType.split("/")[1]),
        mimeType, bytes, createdBy: job.createdBy, description: "Provider-generated ADE media output"
      });
      job.asset = asset;
    }
    job.updatedAt = new Date().toISOString();
    await this.store.set(key, job);
    return this.#public(job);
  }

  #public(job) {
    const { tenantId, providerUrl, prompt, ...safe } = job;
    return { ...safe, prompt, outputAvailable: Boolean(job.asset), asset: job.asset || null };
  }
}

export default ReplicateMediaProvider;
