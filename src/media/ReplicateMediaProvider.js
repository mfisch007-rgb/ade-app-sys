import crypto from "node:crypto";

const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm"]);

function fail(code, detail) {
  const error = new Error(code + (detail ? ": " + detail : ""));
  error.code = code;
  return error;
}

export class ReplicateMediaProvider {
  constructor({ store, assetStore, fetchImpl = globalThis.fetch, token = process.env.REPLICATE_API_TOKEN, imageModel = process.env.ADE_REPLICATE_IMAGE_MODEL, videoModel = process.env.ADE_REPLICATE_VIDEO_MODEL, secrets = null, configStore = null } = {}) {
    this.store = store;
    this.assetStore = assetStore;
    this.fetch = fetchImpl;
    this.token = token || null;
    this.models = { image: imageModel || null, video: videoModel || null };
    this.secrets = secrets;
    this.configStore = configStore;
  }

  #tenant(value) {
    const tenant = String(value || "").trim().slice(0, 80);
    if (!tenant) throw fail("MEDIA_TENANT_REQUIRED");
    return tenant;
  }

  async #config(tenant, type = null, requireModel = true) {
    let token = null;
    if (this.secrets && typeof this.secrets.getSecret === "function") {
      try { token = this.secrets.getSecret("ADE_REPLICATE_" + tenant); }
      catch (error) { throw fail("MEDIA_PROVIDER_SECRET_UNAVAILABLE", error?.code || error?.message || "tenant secret could not be read"); }
      if (!token && tenant === "default") token = this.token;
    } else {
      // Explicit constructor injection is retained for isolated tests/embedded use.
      // Production injects the tenant vault and never shares a platform key across named tenants.
      token = this.token;
    }
    if (!token) throw fail("MEDIA_PROVIDER_CREDENTIALS_REQUIRED");
    let providerConfig = {};
    if (this.configStore) {
      try {
        const section = typeof this.configStore.readSectionAsync === "function"
          ? await this.configStore.readSectionAsync("mediaProviderConfig")
          : this.configStore.readSection?.("mediaProviderConfig");
        providerConfig = section?.[tenant]?.REPLICATE || {};
      } catch (error) {
        throw fail("MEDIA_PROVIDER_CONFIG_UNAVAILABLE", error?.code || error?.message || "tenant provider configuration could not be read");
      }
    }
    const model = type ? (providerConfig.models?.[type] || (!this.configStore || tenant === "default" ? this.models[type] : null)) : null;
    if (requireModel && type && !/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/i.test(String(model || ""))) {
      throw fail("MEDIA_PROVIDER_MODEL_NOT_CONFIGURED", "Select a valid tenant-owned Replicate " + type + " model in ADE provider settings.");
    }
    return { token, model: model || null, providerConfig };
  }

  async verifyCredentials({ tenantId, token: suppliedToken = null } = {}) {
    const tenant = this.#tenant(tenantId);
    const resolved = suppliedToken ? { token: String(suppliedToken) } : await this.#config(tenant, null, false);
    if (!resolved.token) throw fail("MEDIA_PROVIDER_CREDENTIALS_REQUIRED");
    const response = await this.fetch("https://api.replicate.com/v1/account", {
      method: "GET",
      headers: { Authorization: "Bearer " + resolved.token, Accept: "application/json" }
    });
    const account = await response.json().catch(() => null);
    if (!response.ok || !account?.username || !account?.type) {
      throw fail("MEDIA_PROVIDER_CREDENTIAL_VERIFICATION_FAILED", String(account?.detail || account?.error || ("HTTP " + response.status)).slice(0,180));
    }
    return { verified: true, provider: "REPLICATE", account: { username: String(account.username).slice(0,120), type: String(account.type).slice(0,40) }, checkedAt: new Date().toISOString() };
  }

  async status({ tenantId } = {}) {
    const tenant = this.#tenant(tenantId);
    let config = {};
    try {
      if (this.configStore) {
        const section = typeof this.configStore.readSectionAsync === "function"
          ? await this.configStore.readSectionAsync("mediaProviderConfig")
          : this.configStore.readSection?.("mediaProviderConfig");
        config = section?.[tenant]?.REPLICATE || {};
      }
      await this.#config(tenant, null, false);
      return {
        id: "REPLICATE", configured: true, verified: Boolean(config.verifiedAt),
        verifiedAt: config.verifiedAt || null, account: config.account || null,
        imageModelConfigured: Boolean(config.models?.image || (!this.configStore && this.models.image) || (tenant === "default" && this.models.image)),
        videoModelConfigured: Boolean(config.models?.video || (!this.configStore && this.models.video) || (tenant === "default" && this.models.video)),
        models: { image: config.models?.image || (tenant === "default" ? this.models.image : null) || null, video: config.models?.video || (tenant === "default" ? this.models.video : null) || null },
        optionalExternal: true, cost: "PROVIDER_ACCOUNT_AND_USAGE_CHARGES_MAY_APPLY",
        outputStorage: "PRIVATE_TENANT_SCOPED"
      };
    } catch (error) {
      return {
        id: "REPLICATE", configured: false, verified: false, verifiedAt: config.verifiedAt || null,
        imageModelConfigured: Boolean(config.models?.image), videoModelConfigured: Boolean(config.models?.video), models: { image: config.models?.image || null, video: config.models?.video || null },
        optionalExternal: true, cost: "PROVIDER_ACCOUNT_AND_USAGE_CHARGES_MAY_APPLY",
        state: error.code || "CONFIGURATION_REQUIRED", outputStorage: "PRIVATE_TENANT_SCOPED"
      };
    }
  }

  #jobKey(tenant, id) {
    return "media:render-job:v1:" + encodeURIComponent(tenant) + ":" + id;
  }

  async create({ tenantId, providerTenantId = tenantId, type, prompt, options = {}, createdBy = null } = {}) {
    const tenant = this.#tenant(tenantId);
    const credentialTenant = this.#tenant(providerTenantId);
    const kind = String(type || "").toLowerCase();
    if (!["image", "video"].includes(kind)) throw fail("MEDIA_TYPE_UNSUPPORTED");
    const text = String(prompt || "").trim().slice(0, 4000);
    if (!text) throw fail("MEDIA_PROMPT_REQUIRED");
    const credentials = await this.#config(credentialTenant, kind, true);
    const model = credentials.model;
    const safeOptions = options && typeof options === "object" && !Array.isArray(options) ? { ...options } : {};
    for (const key of Object.keys(safeOptions)) {
      if (/token|secret|password|authorization|api.?key|callback|webhook|url/i.test(key)) delete safeOptions[key];
    }
    const response = await this.fetch("https://api.replicate.com/v1/models/" + model + "/predictions", {
      method: "POST",
      headers: { Authorization: "Bearer " + credentials.token, "Content-Type": "application/json", Prefer: "wait=1" },
      body: JSON.stringify({ input: { ...safeOptions, prompt: text } })
    });
    const prediction = await response.json().catch(() => null);
    if (!response.ok || !prediction?.id || !prediction?.status) {
      throw fail("MEDIA_PROVIDER_SUBMISSION_FAILED", String(prediction?.detail || prediction?.error || ("HTTP " + response.status)).slice(0, 180));
    }
    const job = {
      id: String(prediction.id), tenantId: tenant, credentialTenantId: credentialTenant, type: kind, model,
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
    if (["FAILED", "CANCELED"].includes(job.status) || (job.status === "SUCCEEDED" && job.asset)) return this.#public(job);
    if (!job.providerUrl || !/^https:\/\/api\.replicate\.com\/v1\/predictions\/[a-zA-Z0-9_-]+$/.test(job.providerUrl)) {
      throw fail("MEDIA_PROVIDER_POLL_URL_INVALID");
    }
    const credentials = await this.#config(job.credentialTenantId || tenant, job.type, false);
    const response = await this.fetch(job.providerUrl, { headers: { Authorization: "Bearer " + credentials.token } });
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
      const extension = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm" })[mimeType];
      if (!extension) throw fail("MEDIA_OUTPUT_MIME_REJECTED");
      const asset = await this.assetStore.create({
        tenantId: tenant, name: "ade-" + job.type + "-" + id + "." + extension,
        mimeType, bytes, createdBy: job.createdBy, description: "Provider-generated ADE media output"
      });
      job.asset = asset;
    }
    job.updatedAt = new Date().toISOString();
    await this.store.set(key, job);
    return this.#public(job);
  }

  #public(job) {
    const { tenantId, credentialTenantId, providerUrl, prompt, ...safe } = job;
    return { ...safe, prompt, outputAvailable: Boolean(job.asset), asset: job.asset || null };
  }
}

export default ReplicateMediaProvider;
