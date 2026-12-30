import crypto from "node:crypto";

const SECTION = "tenantSecretVault";

export class TenantSecretVault {
  constructor({ store = null, env = process.env } = {}) {
    this.store = store;
    this.env = env;
    this.ephemeral = new Map();
  }

  #key() {
    const value = String(this.env.ADE_TENANT_SECRET_VAULT_KEY || "");
    if (value.length < 32) {
      const error = new Error("TENANT_SECRET_VAULT_KEY_REQUIRED");
      error.code = "TENANT_SECRET_VAULT_KEY_REQUIRED";
      throw error;
    }
    return crypto.createHash("sha256").update(value, "utf8").digest();
  }

  setSecret(name, value) {
    const id = String(name || "").trim().slice(0, 180);
    const secret = String(value || "");
    if (!id || !secret) throw new Error("TENANT_SECRET_INVALID");
    if (String(this.env.NODE_ENV || "").toLowerCase() !== "production" && String(this.env.ADE_TENANT_SECRET_VAULT_KEY || "").length < 32) {
      this.ephemeral.set(id, secret);
      return true;
    }
    if (!this.store || typeof this.store.readSection !== "function" || typeof this.store.writeSection !== "function") {
      const error = new Error("TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE");
      error.code = "TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE";
      throw error;
    }
    const key = this.#key();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id, "utf8"));
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const section = this.store.readSection(SECTION);
    const records = section && typeof section === "object" && !Array.isArray(section) ? { ...section } : {};
    records[id] = { version: 1, algorithm: "AES-256-GCM", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: encrypted.toString("base64"), updatedAt: new Date().toISOString() };
    this.store.writeSection(SECTION, records);
    return true;
  }

  async setSecretAsync(name, value) {
    const id = String(name || "").trim().slice(0, 180);
    const secret = String(value || "");
    if (!id || !secret) throw new Error("TENANT_SECRET_INVALID");
    if (String(this.env.NODE_ENV || "").toLowerCase() !== "production" && String(this.env.ADE_TENANT_SECRET_VAULT_KEY || "").length < 32) {
      this.ephemeral.set(id, secret);
      return true;
    }
    if (!this.store || typeof this.store.readSectionStrictAsync !== "function" || typeof this.store.writeSectionAsync !== "function") {
      const error = new Error("TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE");
      error.code = "TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE";
      throw error;
    }
    const key = this.#key();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id, "utf8"));
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    const section = await this.store.readSectionStrictAsync(SECTION);
    const records = section && typeof section === "object" && !Array.isArray(section) ? { ...section } : {};
    records[id] = { version: 1, algorithm: "AES-256-GCM", iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: encrypted.toString("base64"), updatedAt: new Date().toISOString() };
    await this.store.writeSectionAsync(SECTION, records);
    await this.store.flush?.();
    return true;
  }

  async getSecretAsync(name) {
    const id = String(name || "").trim().slice(0, 180);
    if (!id) return null;
    if (this.ephemeral.has(id)) return this.ephemeral.get(id);
    if (typeof this.store?.readSectionStrictAsync === "function") {
      await this.store.readSectionStrictAsync(SECTION);
    }
    return this.getSecret(id);
  }

  getSecret(name) {
    const id = String(name || "").trim().slice(0, 180);
    if (!id) return null;
    if (this.ephemeral.has(id)) return this.ephemeral.get(id);
    const section = this.store?.readSection?.(SECTION);
    const record = section && typeof section === "object" ? section[id] : null;
    if (!record) return this.env[id] || null;
    if (record.version !== 1 || record.algorithm !== "AES-256-GCM") {
      const error = new Error("TENANT_SECRET_RECORD_UNSUPPORTED");
      error.code = "TENANT_SECRET_RECORD_UNSUPPORTED";
      throw error;
    }
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.#key(), Buffer.from(record.iv, "base64"));
      decipher.setAAD(Buffer.from(id, "utf8"));
      decipher.setAuthTag(Buffer.from(record.tag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(record.ciphertext, "base64")), decipher.final()]).toString("utf8");
    } catch (cause) {
      const error = new Error("TENANT_SECRET_DECRYPT_FAILED");
      error.code = "TENANT_SECRET_DECRYPT_FAILED";
      error.cause = cause;
      throw error;
    }
  }

  deleteSecret(name) {
    const id = String(name || "").trim().slice(0, 180);
    if (!id) return false;
    this.ephemeral.delete(id);
    if (!this.store || typeof this.store.readSection !== "function" || typeof this.store.writeSection !== "function") {
      const error = new Error("TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE");
      error.code = "TENANT_SECRET_VAULT_STORAGE_UNAVAILABLE";
      throw error;
    }
    const section = this.store.readSection(SECTION);
    const records = section && typeof section === "object" && !Array.isArray(section) ? { ...section } : {};
    const existed = Object.prototype.hasOwnProperty.call(records, id);
    delete records[id];
    this.store.writeSection(SECTION, records);
    return existed;
  }

  hasSecret(name) {
    try { return Boolean(this.getSecret(name)); } catch { return false; }
  }
}

export default TenantSecretVault;
