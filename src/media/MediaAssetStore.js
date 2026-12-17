import crypto from "node:crypto";

/**
 * Private, tenant-scoped media object storage backed by the ADE Supabase
 * project. Metadata/version manifests use the canonical StorageProvider;
 * binary objects use the private Supabase Storage bucket. No public URLs,
 * browser credentials, or in-memory file registry are created.
 */
export class MediaAssetStore {
  constructor({ store, fetchImpl = fetch, bucket = process.env.ADE_MEDIA_STORAGE_BUCKET || "ade-media", maxBytes = Number(process.env.ADE_MEDIA_MAX_FILE_BYTES || 50 * 1024 * 1024) } = {}) {
    if (!store || typeof store.get !== "function" || typeof store.set !== "function") throw new Error("MEDIA_STORAGE_PROVIDER_REQUIRED");
    this.store = store;
    this.fetch = fetchImpl;
    this.bucket = String(bucket).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60) || "ade-media";
    this.maxBytes = Math.max(1024, Math.min(Number(maxBytes) || 50 * 1024 * 1024, 100 * 1024 * 1024));
    this.bucketReady = null;
  }

  #config() {
    const url = String(process.env.SUPABASE_URL || "").replace(/\/$/, "");
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_STORAGE_KEY;
    if (!url || !key) throw new Error("MEDIA_OBJECT_STORAGE_NOT_CONFIGURED");
    return { url, key };
  }

  #tenant(value) {
    const tenant = String(value || "").trim().slice(0, 80);
    if (!tenant) throw new Error("MEDIA_TENANT_REQUIRED");
    return tenant;
  }

  #metaKey(tenant, id) { return `media:asset:v1:${encodeURIComponent(tenant)}:${id}`; }

  async #ensureBucket() {
    if (this.bucketReady) return this.bucketReady;
    this.bucketReady = (async () => {
      const { url, key } = this.#config();
      const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
      const check = await this.fetch(`${url}/storage/v1/bucket/${encodeURIComponent(this.bucket)}`, { headers });
      if (check.ok) return true;
      if (check.status !== 404) throw new Error(`MEDIA_BUCKET_CHECK_FAILED: HTTP ${check.status}`);
      const create = await this.fetch(`${url}/storage/v1/bucket`, {
        method: "POST", headers,
        body: JSON.stringify({ id: this.bucket, name: this.bucket, public: false, file_size_limit: this.maxBytes })
      });
      if (!create.ok && create.status !== 409) {
        const detail = (await create.text().catch(() => "")).slice(0, 240);
        throw new Error(`MEDIA_BUCKET_CREATE_FAILED: HTTP ${create.status} ${detail}`);
      }
      return true;
    })().catch((error) => { this.bucketReady = null; throw error; });
    return this.bucketReady;
  }

  #safeName(name) {
    const value = String(name || "upload.bin").normalize("NFKC").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
    return value || "upload.bin";
  }

  #assertSafeGeneratedSvg(buffer) {
    const svg = buffer.toString("utf8").trim();
    if (buffer.length > 2097152 || !svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') || !svg.endsWith("</svg>")) throw new Error("MEDIA_GENERATED_SVG_INVALID");
    const lower = svg.toLowerCase();
    for (const blocked of ["<script","<foreignobject","<iframe","<image","<use","<style","href=","url(","<!doctype","<!entity"]) {
      if (lower.includes(blocked)) throw new Error("MEDIA_GENERATED_SVG_UNSAFE");
    }
    const allowed = new Set(["svg","rect","circle","ellipse","path","line","polyline","polygon","text","tspan","g","defs","linearGradient","stop"]);
    for (const match of svg.matchAll(/<\/?([A-Za-z][\w:-]*)\b/g)) {
      if (!allowed.has(match[1])) throw new Error("MEDIA_GENERATED_SVG_TAG_REJECTED");
    }
  }

  async #putObject(path, bytes, mime) {
    await this.#ensureBucket();
    const { url, key } = this.#config();
    const response = await this.fetch(`${url}/storage/v1/object/${encodeURIComponent(this.bucket)}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": mime, "x-upsert": "false" },
      body: bytes
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 240);
      throw new Error(`MEDIA_OBJECT_UPLOAD_FAILED: HTTP ${response.status} ${detail}`);
    }
  }

  async #readObject(path) {
    await this.#ensureBucket();
    const { url, key } = this.#config();
    const response = await this.fetch(`${url}/storage/v1/object/authenticated/${encodeURIComponent(this.bucket)}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!response.ok) throw new Error(`MEDIA_OBJECT_DOWNLOAD_FAILED: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async #deleteObject(path) {
    await this.#ensureBucket();
    const { url, key } = this.#config();
    const response = await this.fetch(`${url}/storage/v1/object/${encodeURIComponent(this.bucket)}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      method: "DELETE",
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`MEDIA_OBJECT_DELETE_FAILED: HTTP ${response.status}`);
    }
    return true;
  }

  async #persistMetadataOrCleanup(path, metadata) {
    try {
      await this.store.set(metadata.key, metadata.value);
    } catch (error) {
      try {
        await this.#deleteObject(path);
      } catch (cleanupError) {
        throw Object.assign(new Error("MEDIA_METADATA_WRITE_FAILED_OBJECT_CLEANUP_FAILED"), {
          code: "MEDIA_METADATA_WRITE_FAILED_OBJECT_CLEANUP_FAILED",
          cause: error,
          cleanupError
        });
      }
      throw Object.assign(new Error("MEDIA_METADATA_WRITE_FAILED_OBJECT_REMOVED"), {
        code: "MEDIA_METADATA_WRITE_FAILED_OBJECT_REMOVED",
        cause: error
      });
    }
  }

  async create({ tenantId, name, mimeType, bytes, createdBy = null, description = "", trustedGeneratedSvg = false } = {}) {
    const tenant = this.#tenant(tenantId);
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
    if (!buffer.length) throw new Error("MEDIA_FILE_EMPTY");
    if (buffer.length > this.maxBytes) throw new Error("MEDIA_FILE_TOO_LARGE");
    const mime = String(mimeType || "application/octet-stream").toLowerCase().slice(0, 120);
    if (mime === "image/svg+xml") {
      if (trustedGeneratedSvg !== true) throw new Error("MEDIA_MIME_NOT_ALLOWED");
      this.#assertSafeGeneratedSvg(buffer);
    } else if (trustedGeneratedSvg === true || /^(text\/html|application\/x-msdownload)/.test(mime)) {
      throw new Error("MEDIA_MIME_NOT_ALLOWED");
    }
    const id = `MAS-${crypto.randomUUID()}`;
    const versionId = crypto.randomUUID();
    const safeName = this.#safeName(name);
    const objectPath = `${tenant}/${id}/v1-${versionId}-${safeName}`;
    const digest = crypto.createHash("sha256").update(buffer).digest("hex");
    await this.#putObject(objectPath, buffer, mime);
    const now = new Date().toISOString();
    const asset = {
      assetId: id, tenantId: tenant, name: safeName, mimeType: mime, bytes: buffer.length,
      description: String(description || "").slice(0, 500), createdBy: createdBy ? String(createdBy).slice(0, 120) : null,
      createdAt: now, updatedAt: now, currentVersion: 1,
      versions: [{ version: 1, versionId, objectPath, bytes: buffer.length, mimeType: mime, sha256: digest, createdAt: now, createdBy: createdBy || null }]
    };
    await this.#persistMetadataOrCleanup(objectPath, { key: this.#metaKey(tenant, id), value: asset });
    return this.#public(asset);
  }

  #public(asset) {
    const { tenantId, versions, ...safe } = asset;
    return { ...safe, versionCount: versions.length, versions: versions.map(({ objectPath, ...v }) => v) };
  }

  async list({ tenantId } = {}) {
    const tenant = this.#tenant(tenantId);
    const rows = await this.store.list(`media:asset:v1:${encodeURIComponent(tenant)}:`);
    return (rows || []).map((row) => row.value).filter((a) => a && a.tenantId === tenant).sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).map((a) => this.#public(a));
  }

  async get(assetId, { tenantId } = {}) {
    const tenant = this.#tenant(tenantId);
    const id = String(assetId || "").slice(0, 100);
    const asset = await this.store.get(this.#metaKey(tenant, id), null);
    return asset && asset.tenantId === tenant ? asset : null;
  }

  async download(assetId, { tenantId, version = null } = {}) {
    const asset = await this.get(assetId, { tenantId });
    if (!asset) return null;
    const n = version == null ? asset.currentVersion : Number(version);
    const item = asset.versions.find((v) => v.version === n);
    if (!item) return null;
    return { asset: this.#public(asset), version: item.version, bytes: await this.#readObject(item.objectPath), mimeType: item.mimeType, name: asset.name };
  }

  async addVersion(assetId, { tenantId, bytes, mimeType, createdBy = null } = {}) {
    const tenant = this.#tenant(tenantId);
    const asset = await this.get(assetId, { tenantId: tenant });
    if (!asset) return null;
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
    if (!buffer.length) throw new Error("MEDIA_FILE_EMPTY");
    if (buffer.length > this.maxBytes) throw new Error("MEDIA_FILE_TOO_LARGE");
    const mime = String(mimeType || asset.mimeType).toLowerCase().slice(0, 120);
    if (/^(text\/html|image\/svg\+xml|application\/x-msdownload)/.test(mime)) throw new Error("MEDIA_MIME_NOT_ALLOWED");
    const version = asset.currentVersion + 1;
    const versionId = crypto.randomUUID();
    const objectPath = `${tenant}/${asset.assetId}/v${version}-${versionId}-${asset.name}`;
    const digest = crypto.createHash("sha256").update(buffer).digest("hex");
    await this.#putObject(objectPath, buffer, mime);
    const now = new Date().toISOString();
    asset.versions.push({ version, versionId, objectPath, bytes: buffer.length, mimeType: mime, sha256: digest, createdAt: now, createdBy: createdBy || null });
    asset.currentVersion = version;
    asset.bytes = buffer.length;
    asset.mimeType = mime;
    asset.updatedAt = now;
    await this.#persistMetadataOrCleanup(objectPath, { key: this.#metaKey(tenant, asset.assetId), value: asset });
    return this.#public(asset);
  }

  async history(assetId, { tenantId } = {}) {
    const asset = await this.get(assetId, { tenantId });
    return asset ? this.#public(asset) : null;
  }
}
