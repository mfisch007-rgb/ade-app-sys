import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SnapshotManager } from "../src/core/SnapshotManager.js";

test("kernel snapshot is explicitly metadata-only and never claims restore capability", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ade-snapshot-test-"));
  try {
    const manager=new SnapshotManager({subsystems:new Map([["kernel",{}],["decision",{}]]),plugins:{media:{}}},{snapshotDir:dir});
    const created=manager.createSnapshot("TEST");
    assert.equal(created.restorable,false);
    const verified=manager.verifyLatestSnapshot();
    assert.equal(verified.verified,true);
    assert.equal(verified.restorable,false);
    assert.equal(verified.reason,"METADATA_ONLY_NOT_RESTORABLE");
    assert.equal(verified.payload.includesOperationalState,false);
    assert.equal(verified.payload.snapshotType,"KERNEL_METADATA_ONLY");
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("snapshot checksum corruption and unsafe file names fail closed", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ade-snapshot-test-"));
  try {
    const manager=new SnapshotManager({subsystems:new Map(),plugins:{}},{snapshotDir:dir});
    const created=manager.createSnapshot("TEST");
    const raw=JSON.parse(fs.readFileSync(created.filePath,"utf8"));
    raw.payload.reason="TAMPERED";
    fs.writeFileSync(created.filePath,JSON.stringify(raw));
    assert.equal(manager.verifySnapshot(created.fileName).verified,false);
    assert.equal(manager.verifySnapshot("../outside.json").verified,false);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
