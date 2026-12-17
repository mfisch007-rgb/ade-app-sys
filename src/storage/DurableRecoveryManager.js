import crypto from "node:crypto";

const SNAPSHOT_PREFIX = "ade:recovery:snapshots:";
const RESTORE_PREFIX = "ade:recovery:restore-test:";
const MAX_ENTRIES = 800;
const MAX_BYTES = 10 * 1024 * 1024;

function canonical(value) { return JSON.stringify(value); }
function equalJson(a,b) { return canonical(a) === canonical(b); }

export class DurableRecoveryManager {
  constructor({ source, recovery, encryptionKey = process.env.ADE_TENANT_SECRET_VAULT_KEY, clock = () => Date.now(), maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES } = {}) {
    this.source = source;
    this.recovery = recovery;
    this.encryptionKey = String(encryptionKey || "");
    this.clock = clock;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  status() {
    const sourceConfigured = this.source?.isConfigured?.() === true;
    const recoveryConfigured = this.recovery?.isConfigured?.() === true;
    return {
      configured: sourceConfigured && recoveryConfigured && this.encryptionKey.length >= 32,
      sourceConfigured,
      recoveryConfigured,
      encryptionConfigured: this.encryptionKey.length >= 32,
      encryption: "AES-256-GCM",
      destination: "SEPARATE_SUPABASE_PROJECT",
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      note: "Encrypted logical snapshots and isolated restore drills; not a substitute for Supabase platform backups or off-site exports of non-key/value resources."
    };
  }

  #key() {
    if (this.encryptionKey.length < 32) {
      const error = new Error("RECOVERY_ENCRYPTION_KEY_REQUIRED");
      error.code = error.message;
      throw error;
    }
    return crypto.createHash("sha256").update(this.encryptionKey, "utf8").digest();
  }

  #encrypt(id, plaintext) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.#key(), iv);
    cipher.setAAD(Buffer.from(id, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return { algorithm:"AES-256-GCM", iv:iv.toString("base64"), tag:cipher.getAuthTag().toString("base64"), ciphertext:ciphertext.toString("base64") };
  }

  #decrypt(id, envelope) {
    if (envelope?.algorithm !== "AES-256-GCM" || !envelope.iv || !envelope.tag || !envelope.ciphertext) {
      throw new Error("RECOVERY_ENVELOPE_INVALID");
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.#key(), Buffer.from(envelope.iv, "base64"));
    decipher.setAAD(Buffer.from(id, "utf8"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]).toString("utf8");
  }

  async createSnapshot({ reason = "FOUNDER_REQUESTED_CHECKPOINT", actor = "FOUNDER" } = {}) {
    const state = this.status();
    if (!state.configured) throw new Error("RECOVERY_NOT_CONFIGURED");
    const rows = await this.source.list("");
    if (!Array.isArray(rows)) throw new Error("RECOVERY_SOURCE_LIST_INVALID");
    const entries = rows
      .filter(row => row && typeof row.key === "string" && row.key && !row.key.startsWith(SNAPSHOT_PREFIX) && !row.key.startsWith(RESTORE_PREFIX) && row.key !== "__tx_started__")
      .map(row => ({ key:row.key, value:row.value }))
      .sort((a,b)=>a.key.localeCompare(b.key));
    if (entries.length > this.maxEntries) throw new Error("RECOVERY_ENTRY_LIMIT_EXCEEDED");
    const plaintext = canonical(entries);
    const bytes = Buffer.byteLength(plaintext, "utf8");
    if (bytes > this.maxBytes) throw new Error("RECOVERY_SNAPSHOT_SIZE_LIMIT_EXCEEDED");
    const id = `snap_${this.clock()}_${crypto.randomBytes(6).toString("hex")}`;
    const checksum = crypto.createHash("sha256").update(plaintext).digest("hex");
    const encrypted = this.#encrypt(id, plaintext);
    const envelope = {
      schemaVersion:1, id, createdAt:new Date(this.clock()).toISOString(),
      reason:String(reason).slice(0,160), actor:String(actor).slice(0,120),
      entryCount:entries.length, plaintextBytes:bytes, checksum, ...encrypted
    };
    await this.recovery.set(SNAPSHOT_PREFIX + id, envelope);
    const readBack = await this.recovery.get(SNAPSHOT_PREFIX + id, null);
    if (!readBack || readBack.id !== id || readBack.checksum !== checksum) {
      try { await this.recovery.delete(SNAPSHOT_PREFIX + id); } catch {}
      throw new Error("RECOVERY_SNAPSHOT_READBACK_FAILED");
    }
    return { id, createdAt:envelope.createdAt, entryCount:entries.length, plaintextBytes:bytes, checksum, encrypted:true, destination:"SEPARATE_SUPABASE_PROJECT" };
  }

  async verifyAndRestoreDrill(id) {
    if (!this.status().configured) throw new Error("RECOVERY_NOT_CONFIGURED");
    if (!/^snap_\d+_[a-f0-9]{12}$/.test(String(id || ""))) throw new Error("RECOVERY_SNAPSHOT_ID_INVALID");
    const envelope = await this.recovery.get(SNAPSHOT_PREFIX + id, null);
    if (!envelope) throw new Error("RECOVERY_SNAPSHOT_NOT_FOUND");
    const plaintext = this.#decrypt(id, envelope);
    const checksum = crypto.createHash("sha256").update(plaintext).digest("hex");
    if (checksum !== envelope.checksum) throw new Error("RECOVERY_SNAPSHOT_CHECKSUM_MISMATCH");
    const entries = JSON.parse(plaintext);
    if (!Array.isArray(entries) || entries.length !== envelope.entryCount || entries.length > this.maxEntries) throw new Error("RECOVERY_SNAPSHOT_MANIFEST_INVALID");
    const prefix = RESTORE_PREFIX + id + ":";
    const written = [];
    try {
      for (const entry of entries) {
        if (!entry || typeof entry.key !== "string" || !entry.key) throw new Error("RECOVERY_ENTRY_INVALID");
        const targetKey = prefix + encodeURIComponent(entry.key);
        await this.recovery.set(targetKey, entry.value);
        written.push({ targetKey, value:entry.value });
      }
      for (const item of written) {
        const actual = await this.recovery.get(item.targetKey, undefined);
        if (!equalJson(actual, item.value)) throw new Error("RECOVERY_RESTORE_READBACK_MISMATCH");
      }
      return { success:true, id, checksum, restoredEntries:written.length, isolated:true, target:"SEPARATE_SUPABASE_PROJECT_TEMPORARY_NAMESPACE", productionSourceModified:false };
    } finally {
      for (const item of written.reverse()) {
        try { await this.recovery.delete(item.targetKey); } catch {}
      }
    }
  }

  async deleteSnapshot(id) {
    if (!/^snap_\d+_[a-f0-9]{12}$/.test(String(id || ""))) throw new Error("RECOVERY_SNAPSHOT_ID_INVALID");
    await this.recovery.delete(SNAPSHOT_PREFIX + id);
    return { success:true, id, deleted:true };
  }

  async listSnapshots() {
    if (!this.recovery?.isConfigured?.()) throw new Error("RECOVERY_NOT_CONFIGURED");
    const rows = await this.recovery.list(SNAPSHOT_PREFIX);
    return (Array.isArray(rows) ? rows : []).map(row => ({
      id:row.value?.id, createdAt:row.value?.createdAt, entryCount:row.value?.entryCount,
      plaintextBytes:row.value?.plaintextBytes, checksum:row.value?.checksum, encrypted:true
    })).filter(row=>row.id).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  }
}

export default DurableRecoveryManager;
