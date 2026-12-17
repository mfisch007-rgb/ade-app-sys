import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/**
 * Kernel metadata checkpoint only.
 *
 * This intentionally does NOT claim to capture or restore business records,
 * tenant data, credentials, queues, or provider state. Production recovery
 * must use a separate durable recovery target and an isolated restore drill.
 */
export class SnapshotManager {
  constructor(kernel, options = {}) {
    this.kernel = kernel;
    this.snapshotDir = options.snapshotDir || path.join(process.cwd(), "data", "snapshots");
    fs.mkdirSync(this.snapshotDir, { recursive: true });
  }

  createSnapshot(reason = "MANUAL_CHECKPOINT") {
    const timestamp = Date.now();
    const payload = {
      schemaVersion: 2,
      snapshotType: "KERNEL_METADATA_ONLY",
      restorable: false,
      includesOperationalState: false,
      storageScope: "LOCAL_FILESYSTEM_ONLY",
      timestamp,
      reason: String(reason || "MANUAL_CHECKPOINT").slice(0, 120),
      version: "1.0.0",
      subsystems: Array.from(this.kernel.subsystems?.keys() || []),
      activePlugins: Object.keys(this.kernel.plugins || {})
    };
    const serialized = JSON.stringify(payload, null, 2);
    const checksum = crypto.createHash("sha256").update(serialized).digest("hex");
    const fileName = `snapshot_${timestamp}.json`;
    const filePath = path.join(this.snapshotDir, fileName);
    const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    try {
      fs.writeFileSync(tempPath, JSON.stringify({ checksum, payload }, null, 2), { encoding: "utf8", flag: "wx" });
      fs.renameSync(tempPath, filePath);
    } catch (error) {
      try { fs.rmSync(tempPath, { force: true }); } catch {}
      throw error;
    }
    console.log(`[SnapshotManager] Kernel metadata checkpoint persisted: ${fileName} (Checksum: ${checksum.slice(0, 8)}; restorable=false)`);
    return { filePath, fileName, checksum, restorable: false, snapshotType: payload.snapshotType };
  }

  verifySnapshot(fileName) {
    if (typeof fileName !== "string" || !/^snapshot_\d+\.json$/.test(fileName)) {
      return { verified: false, reason: "SNAPSHOT_NAME_INVALID", restorable: false };
    }
    const filePath = path.join(this.snapshotDir, fileName);
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const envelope = JSON.parse(raw);
      if (!envelope || typeof envelope !== "object" || !envelope.payload || typeof envelope.checksum !== "string") {
        return { verified: false, reason: "SNAPSHOT_ENVELOPE_INVALID", file: fileName, restorable: false };
      }
      const serialized = JSON.stringify(envelope.payload, null, 2);
      const computedChecksum = crypto.createHash("sha256").update(serialized).digest("hex");
      const verified = crypto.timingSafeEqual(Buffer.from(envelope.checksum), Buffer.from(computedChecksum));
      return {
        verified,
        file: fileName,
        payload: envelope.payload,
        restorable: envelope.payload.restorable === true,
        snapshotType: envelope.payload.snapshotType || "LEGACY_UNCLASSIFIED",
        reason: verified
          ? (envelope.payload.restorable === true ? "CHECKSUM_VALID" : "METADATA_ONLY_NOT_RESTORABLE")
          : "SNAPSHOT_CHECKSUM_MISMATCH"
      };
    } catch (error) {
      return { verified: false, reason: error?.code === "ENOENT" ? "SNAPSHOT_NOT_FOUND" : "SNAPSHOT_UNREADABLE", file: fileName, restorable: false };
    }
  }

  verifyLatestSnapshot() {
    let files = [];
    try {
      files = fs.readdirSync(this.snapshotDir)
        .filter(file => /^snapshot_\d+\.json$/.test(file))
        .sort();
    } catch {
      return { verified: false, reason: "SNAPSHOT_DIRECTORY_UNAVAILABLE", restorable: false };
    }
    if (!files.length) return { verified: false, reason: "NO_SNAPSHOTS_FOUND", restorable: false };
    return this.verifySnapshot(files[files.length - 1]);
  }
}

export default SnapshotManager;
