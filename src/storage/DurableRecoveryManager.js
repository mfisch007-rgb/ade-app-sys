import crypto from "node:crypto";

const SNAPSHOT_PREFIX = "ade:recovery:snapshots:";
const CHUNK_PREFIX = "ade:recovery:chunks:";
const RESTORE_PREFIX = "ade:recovery:restore-test:";
const MAX_ENTRIES = 800;
const MAX_BYTES = 10 * 1024 * 1024;
const CHUNK_CHARS = 200 * 1024;

function canonical(value) { return JSON.stringify(value); }
function equalJson(a,b) { return canonical(a) === canonical(b); }
function chunkKey(id,index) { return CHUNK_PREFIX + id + ":" + String(index).padStart(4,"0"); }

export class DurableRecoveryManager {
  constructor({ source, recovery, restoreTarget, encryptionKey = process.env.ADE_TENANT_SECRET_VAULT_KEY, clock = () => Date.now(), maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES } = {}) {
    this.source = source;
    this.recovery = recovery;
    this.restoreTarget = restoreTarget;
    this.encryptionKey = String(encryptionKey || "");
    this.clock = clock;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  status() {
    // Recovery readiness is fail-closed: a configured adapter is not enough.
    // We must positively identify all three Supabase project/table targets.
    const identity = (store) => {
      const rawUrl = String(store?.config?.url || "").trim();
      const table = String(store?.config?.table || "").trim();
      if (!/^[a-z][a-z0-9_]{0,62}$/i.test(table)) return null;
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
            parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== "/")) return null;
        return { project: parsed.origin.toLowerCase(), table };
      } catch {
        return null;
      }
    };

    const sourceIdentity = identity(this.source);
    const recoveryIdentity = identity(this.recovery);
    const restoreIdentity = identity(this.restoreTarget);
    const sourceConfigured = this.source?.isConfigured?.() === true && Boolean(sourceIdentity);
    const recoveryConfigured = this.recovery?.isConfigured?.() === true && Boolean(recoveryIdentity);
    const restoreProjectMatches = Boolean(
      recoveryIdentity && restoreIdentity &&
      recoveryIdentity.project === restoreIdentity.project
    );
    const recoveryProjectDistinct = Boolean(
      sourceIdentity && recoveryIdentity &&
      sourceIdentity.project !== recoveryIdentity.project
    );
    const restoreTablesDiffer = Boolean(
      recoveryIdentity && restoreIdentity &&
      recoveryIdentity.table !== restoreIdentity.table
    );
    const restoreTargetConfigured = this.restoreTarget?.isConfigured?.() === true &&
      Boolean(restoreIdentity) && restoreProjectMatches && restoreTablesDiffer;

    return {
      configured: sourceConfigured && recoveryConfigured && restoreTargetConfigured &&
        recoveryProjectDistinct && this.encryptionKey.length >= 32,
      sourceConfigured,
      recoveryConfigured,
      restoreTargetConfigured,
      sourceProjectIdentified: Boolean(sourceIdentity),
      recoveryProjectDistinct,
      restoreProjectMatches,
      restoreTablesDiffer,
      encryptionConfigured: this.encryptionKey.length >= 32,
      encryption: "AES-256-GCM",
      destination: "SEPARATE_SUPABASE_PROJECT",
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      chunkBytes: CHUNK_CHARS / 4 * 3,
      note: "Encrypted logical snapshots and isolated restore drills; project and table separation must be explicitly identified. This is not a substitute for Supabase platform backups or off-site exports of non-key/value resources."
    };
  }

  async check() {
    const base = this.status();
    if (!base.configured) return { ...base, recoveryReachable:false };
    try {
      const rows = await this.recovery.list(SNAPSHOT_PREFIX);
      await this.restoreTarget.list("");
      return { ...base, recoveryReachable:true, restoreTargetReachable:true, snapshotCount:Array.isArray(rows)?rows.length:0 };
    } catch {
      return { ...base, configured:false, recoveryReachable:false, restoreTargetReachable:false, error:"RECOVERY_STORE_UNREACHABLE" };
    }
  }

  #key() {
    if (this.encryptionKey.length < 32) { const e=new Error("RECOVERY_ENCRYPTION_KEY_REQUIRED");e.code=e.message;throw e; }
    return crypto.createHash("sha256").update(this.encryptionKey,"utf8").digest();
  }

  #encrypt(id, plaintext) {
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv("aes-256-gcm",this.#key(),iv);
    cipher.setAAD(Buffer.from(id,"utf8"));
    const ciphertext=Buffer.concat([cipher.update(plaintext,"utf8"),cipher.final()]);
    return {algorithm:"AES-256-GCM",iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")};
  }

  #decrypt(id, manifest, ciphertext) {
    if(manifest?.algorithm!=="AES-256-GCM"||!manifest.iv||!manifest.tag||!ciphertext)throw new Error("RECOVERY_ENVELOPE_INVALID");
    const decipher=crypto.createDecipheriv("aes-256-gcm",this.#key(),Buffer.from(manifest.iv,"base64"));
    decipher.setAAD(Buffer.from(id,"utf8"));
    decipher.setAuthTag(Buffer.from(manifest.tag,"base64"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext,"base64")),decipher.final()]).toString("utf8");
  }

  async #readEncryptedPayload(id, manifest) {
    if(!Number.isSafeInteger(manifest?.chunkCount)||manifest.chunkCount<1||manifest.chunkCount>100)throw new Error("RECOVERY_MANIFEST_INVALID");
    const chunks=[];
    for(let i=0;i<manifest.chunkCount;i++){
      const chunk=await this.recovery.get(chunkKey(id,i),null);
      if(typeof chunk!=="string"||!chunk)throw new Error("RECOVERY_CHUNK_MISSING");
      chunks.push(chunk);
    }
    const ciphertext=chunks.join("");
    if(ciphertext.length!==manifest.ciphertextChars)throw new Error("RECOVERY_CHUNK_LENGTH_MISMATCH");
    return this.#decrypt(id,manifest,ciphertext);
  }

  async createSnapshot({reason="FOUNDER_REQUESTED_CHECKPOINT",actor="FOUNDER"}={}) {
    if(!this.status().configured)throw new Error("RECOVERY_NOT_CONFIGURED");
    const rows=await this.source.list("");
    if(!Array.isArray(rows))throw new Error("RECOVERY_SOURCE_LIST_INVALID");
    const entries=rows.filter(row=>row&&typeof row.key==="string"&&row.key&&!row.key.startsWith(SNAPSHOT_PREFIX)&&!row.key.startsWith(CHUNK_PREFIX)&&!row.key.startsWith(RESTORE_PREFIX)&&row.key!=="__tx_started__").map(row=>({key:row.key,value:row.value})).sort((a,b)=>a.key.localeCompare(b.key));
    if(entries.length>this.maxEntries)throw new Error("RECOVERY_ENTRY_LIMIT_EXCEEDED");
    const plaintext=canonical(entries);const bytes=Buffer.byteLength(plaintext,"utf8");
    if(bytes>this.maxBytes)throw new Error("RECOVERY_SNAPSHOT_SIZE_LIMIT_EXCEEDED");
    const id=`snap_${this.clock()}_${crypto.randomBytes(6).toString("hex")}`;
    const checksum=crypto.createHash("sha256").update(plaintext).digest("hex");
    const encrypted=this.#encrypt(id,plaintext);
    const chunks=[];
    for(let i=0;i<encrypted.ciphertext.length;i+=CHUNK_CHARS)chunks.push(encrypted.ciphertext.slice(i,i+CHUNK_CHARS));
    const manifest={schemaVersion:2,id,createdAt:new Date(this.clock()).toISOString(),reason:String(reason).slice(0,160),actor:String(actor).slice(0,120),entryCount:entries.length,plaintextBytes:bytes,checksum,algorithm:encrypted.algorithm,iv:encrypted.iv,tag:encrypted.tag,chunkCount:chunks.length,ciphertextChars:encrypted.ciphertext.length,encrypted:true};
    const written=[];
    try{
      for(let i=0;i<chunks.length;i++){const key=chunkKey(id,i);await this.recovery.set(key,chunks[i]);written.push(key);}
      for(let i=0;i<chunks.length;i++){const check=await this.recovery.get(chunkKey(id,i),null);if(check!==chunks[i])throw new Error("RECOVERY_CHUNK_READBACK_FAILED");}
      await this.recovery.set(SNAPSHOT_PREFIX+id,manifest);
      const readBack=await this.recovery.get(SNAPSHOT_PREFIX+id,null);
      if(!readBack||readBack.id!==id||readBack.checksum!==checksum||readBack.chunkCount!==chunks.length)throw new Error("RECOVERY_SNAPSHOT_READBACK_FAILED");
    }catch(error){
      let cleanupFailed=false;
      try{await this.recovery.delete(SNAPSHOT_PREFIX+id);}catch{cleanupFailed=true;}
      for(const key of written){try{await this.recovery.delete(key);}catch{cleanupFailed=true;}}
      if(cleanupFailed)throw new Error("RECOVERY_SNAPSHOT_PARTIAL_CLEANUP");
      throw error;
    }
    return {id,createdAt:manifest.createdAt,entryCount:entries.length,plaintextBytes:bytes,checksum,encrypted:true,chunkCount:chunks.length,destination:"SEPARATE_SUPABASE_PROJECT"};
  }

  async verifyAndRestoreDrill(id) {
    if(!this.status().configured)throw new Error("RECOVERY_NOT_CONFIGURED");
    if(!/^snap_\d+_[a-f0-9]{12}$/.test(String(id||"")))throw new Error("RECOVERY_SNAPSHOT_ID_INVALID");
    const manifest=await this.recovery.get(SNAPSHOT_PREFIX+id,null);
    if(!manifest||manifest.id!==id)throw new Error("RECOVERY_SNAPSHOT_NOT_FOUND");
    const plaintext=await this.#readEncryptedPayload(id,manifest);
    if(crypto.createHash("sha256").update(plaintext).digest("hex")!==manifest.checksum)throw new Error("RECOVERY_SNAPSHOT_CHECKSUM_MISMATCH");
    const entries=JSON.parse(plaintext);
    if(!Array.isArray(entries)||entries.length!==manifest.entryCount||entries.length>this.maxEntries)throw new Error("RECOVERY_SNAPSHOT_MANIFEST_INVALID");
    const existingTargetRows = await this.restoreTarget.list("");
    if (!Array.isArray(existingTargetRows) || existingTargetRows.length !== 0) throw new Error("RECOVERY_RESTORE_TARGET_NOT_EMPTY");
    const written=[];
    try{
      for(const entry of entries){if(!entry||typeof entry.key!=="string"||!entry.key)throw new Error("RECOVERY_ENTRY_INVALID");await this.restoreTarget.set(entry.key,entry.value);written.push({key:entry.key,value:entry.value});}
      for(const item of written){const actual=await this.restoreTarget.get(item.key,undefined);if(!equalJson(actual,item.value))throw new Error("RECOVERY_RESTORE_READBACK_MISMATCH");}
      return {success:true,id,checksum:manifest.checksum,restoredEntries:written.length,isolated:true,target:"SEPARATE_SUPABASE_PROJECT_DEDICATED_RESTORE_TABLE",productionSourceModified:false};
    }finally{
      let cleanupFailed=false;
      for(const item of written.reverse()){try{await this.restoreTarget.delete(item.key);}catch{cleanupFailed=true;}}
      try{
        const remaining=await this.restoreTarget.list("");
        if(!Array.isArray(remaining)||remaining.length!==0)cleanupFailed=true;
      }catch{cleanupFailed=true;}
      if(cleanupFailed)throw new Error("RECOVERY_RESTORE_CLEANUP_FAILED");
    }
  }

  async deleteSnapshot(id) {
    if(!/^snap_\d+_[a-f0-9]{12}$/.test(String(id||"")))throw new Error("RECOVERY_SNAPSHOT_ID_INVALID");
    const manifest=await this.recovery.get(SNAPSHOT_PREFIX+id,null);
    if(manifest?.chunkCount){for(let i=0;i<manifest.chunkCount;i++){try{await this.recovery.delete(chunkKey(id,i));}catch{}}}
    await this.recovery.delete(SNAPSHOT_PREFIX+id);
    return {success:true,id,deleted:true};
  }

  async listSnapshots() {
    if(!this.recovery?.isConfigured?.())throw new Error("RECOVERY_NOT_CONFIGURED");
    const rows=await this.recovery.list(SNAPSHOT_PREFIX);
    return (Array.isArray(rows)?rows:[]).map(row=>({id:row.value?.id,createdAt:row.value?.createdAt,entryCount:row.value?.entryCount,plaintextBytes:row.value?.plaintextBytes,checksum:row.value?.checksum,encrypted:true,chunkCount:row.value?.chunkCount})).filter(row=>row.id).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  }
}

export default DurableRecoveryManager;
