import test from "node:test";
import assert from "node:assert/strict";
import { DurableRecoveryManager } from "../src/storage/DurableRecoveryManager.js";
class MemoryStore {
 constructor(config = {}){this.data=new Map();this.config=config;}
 isConfigured(){return true;}
 async list(prefix=""){return [...this.data.entries()].filter(([k])=>k.startsWith(prefix)).map(([key,value])=>({key,value}));}
 async get(key,d=null){return this.data.has(key)?this.data.get(key):d;}
 async set(key,value){this.data.set(key,structuredClone(value));return value;}
 async delete(key){this.data.delete(key);return true;}
}
function stores() {
 return {
  source:new MemoryStore({url:"https://production.supabase.co",table:"ade_kv_store"}),
  recovery:new MemoryStore({url:"https://recovery.supabase.co",table:"ade_recovery_kv"}),
  restoreTarget:new MemoryStore({url:"https://recovery.supabase.co",table:"ade_recovery_restore_kv"})
 };
}
test("encrypted recovery snapshot restores exact keys into a separate empty target and leaves production unchanged",async()=>{
 const {source,recovery,restoreTarget}=stores();
 await source.set("tenant:a:record",{id:"a",value:42});
 await source.set("tenant:b:record",{id:"b",value:99});
 const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000000});
 const snap=await manager.createSnapshot({reason:"TEST",actor:"FOUNDER"});
 assert.equal(snap.encrypted,true);assert.equal(snap.entryCount,2);
 const manifest=await recovery.get("ade:recovery:snapshots:"+snap.id);
 assert.equal(JSON.stringify(manifest).includes("tenant:a:record"),false);
 const result=await manager.verifyAndRestoreDrill(snap.id);
 assert.equal(result.success,true);assert.equal(result.restoredEntries,2);assert.equal(result.isolated,true);
 assert.equal((await restoreTarget.list("")).length,0);
 assert.deepEqual(await source.get("tenant:a:record"),{id:"a",value:42});
});
test("recovery refuses missing encryption, oversize and tampered snapshots",async()=>{
 const {source,recovery,restoreTarget}=stores();
 const missing=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"short"});
 await assert.rejects(()=>missing.createSnapshot(),/RECOVERY_NOT_CONFIGURED/);
 const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",maxBytes:5});
 await source.set("key",{value:"long"});
 await assert.rejects(()=>manager.createSnapshot(),/RECOVERY_SNAPSHOT_SIZE_LIMIT_EXCEEDED/);
 const normal=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000001});
 const snap=await normal.createSnapshot();
 const chunkKey="ade:recovery:chunks:"+snap.id+":0000";const chunk=await recovery.get(chunkKey);await recovery.set(chunkKey,chunk.slice(0,-4)+"AAAA");
 await assert.rejects(()=>normal.verifyAndRestoreDrill(snap.id));
});
test("recovery refuses to overwrite a non-empty isolated restore target",async()=>{
 const {source,recovery,restoreTarget}=stores();
 await source.set("tenant:record",{value:1});await restoreTarget.set("existing",{value:"preserve"});
 const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const snap=await manager.createSnapshot();
 await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_RESTORE_TARGET_NOT_EMPTY/);
 assert.deepEqual(await restoreTarget.get("existing"),{value:"preserve"});
});
test("recovery readiness checks the actual backup and restore tables",async()=>{
 const {source,recovery,restoreTarget}=stores();
 const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const ready=await manager.check();assert.equal(ready.configured,true);assert.equal(ready.recoveryReachable,true);assert.equal(ready.restoreTargetReachable,true);
 const unavailable={config:{url:"https://recovery.supabase.co",table:"ade_recovery_kv"},isConfigured:()=>true,list:async()=>{throw new Error("TABLE_MISSING")}};
 const broken=new DurableRecoveryManager({source,recovery:unavailable,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const state=await broken.check();assert.equal(state.configured,false);assert.equal(state.recoveryReachable,false);assert.equal(state.error,"RECOVERY_STORE_UNREACHABLE");
});

test("restore drill fails if temporary restored records cannot be fully deleted",async()=>{
 const {source,recovery,restoreTarget}=stores();
 await source.set("tenant:record",{value:1});
 const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const snap=await manager.createSnapshot();
 const originalDelete=restoreTarget.delete.bind(restoreTarget);
 restoreTarget.delete=async()=>true;
 await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_RESTORE_CLEANUP_FAILED/);
 assert.ok((await restoreTarget.list("")).length>0);
 restoreTarget.delete=originalDelete;
});

test("recovery destination must be a different Supabase project with a distinct restore table",()=>{
 const {source,recovery,restoreTarget}=stores();
 source.config={url:"https://prod.supabase.co",table:"ade_kv"};
 recovery.config={url:"https://prod.supabase.co",table:"ade_recovery_kv"};
 restoreTarget.config={url:"https://prod.supabase.co",table:"ade_recovery_restore_kv"};
 const sameProject=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 assert.equal(sameProject.status().configured,false);
 recovery.config.url="https://recovery.supabase.co";restoreTarget.config.url="https://recovery.supabase.co";
 restoreTarget.config.table="ade_recovery_kv";
 const sameTable=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
 assert.equal(sameTable.status().configured,false);
});

test("recovery readiness fails closed when project URLs or table identities are missing", () => {
  const source=new MemoryStore({table:"ade_kv_store"});
  const recovery=new MemoryStore({url:"https://recovery.supabase.co"});
  const restoreTarget=new MemoryStore({url:"https://recovery.supabase.co",table:"ade_recovery_restore_kv"});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
  const state=manager.status();
  assert.equal(state.configured,false);
  assert.equal(state.sourceProjectIdentified,false);
  assert.equal(state.restoreTablesDiffer,false);
});

test("recovery restore-and-resume restores entries into the isolated target and leaves production unchanged",async()=>{
  const {source,recovery,restoreTarget}=stores();
  await source.set("tenant:a:record",{id:"a",value:1});
  await source.set("tenant:b:record",{id:"b",value:2});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000000});
  const snap=await manager.createSnapshot({reason:"RESUME_TEST",actor:"FOUNDER"});
  const result=await manager.verifyAndRestoreDrill(snap.id);
  assert.equal(result.success,true);
  assert.equal(result.restoredEntries,2);
  assert.equal(result.productionSourceModified,false);
  assert.equal(result.isolated,true);
  // isolated drill cleans the target so it is ready for the next resume
  assert.equal((await restoreTarget.list("")).length,0);
  // production source untouched throughout
  assert.deepEqual(await source.get("tenant:a:record"),{id:"a",value:1});
  assert.deepEqual(await source.get("tenant:b:record"),{id:"b",value:2});
});

test("recovery fails when a chunk is missing",async()=>{
  const {source,recovery,restoreTarget}=stores();
  await source.set("tenant:record",{value:1});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000002});
  const snap=await manager.createSnapshot();
  await recovery.delete("ade:recovery:chunks:"+snap.id+":0000");
  await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_CHUNK_MISSING/);
});

test("recovery fails when a chunk key is missing entirely",async()=>{
  const {source,recovery,restoreTarget}=stores();
  await source.set("tenant:record",{value:1});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000003});
  const snap=await manager.createSnapshot();
  // drop every chunk key but keep the manifest
  const manifest=await recovery.get("ade:recovery:snapshots:"+snap.id);
  for(let i=0;i<manifest.chunkCount;i++){await recovery.delete("ade:recovery:chunks:"+snap.id+":"+String(i).padStart(4,"0"));}
  await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_CHUNK_MISSING/);
});

test("recovery fails when the snapshot does not exist (missing key)",async()=>{
  const {source,recovery,restoreTarget}=stores();
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
  await assert.rejects(()=>manager.verifyAndRestoreDrill("snap_0000000000000_abcdef012345"),/RECOVERY_SNAPSHOT_NOT_FOUND/);
});

test("recovery fails when the manifest is corrupt",async()=>{
  const {source,recovery,restoreTarget}=stores();
  await source.set("tenant:record",{value:1});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000004});
  const snap=await manager.createSnapshot();
  const manifestKey="ade:recovery:snapshots:"+snap.id;
  await recovery.set(manifestKey,{...await recovery.get(manifestKey),chunkCount:999});
  await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_MANIFEST_INVALID/);
});

test("recovery snapshot checksum mismatch fails closed",async()=>{
  const {source,recovery,restoreTarget}=stores();
  await source.set("tenant:record",{value:1});
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000005});
  const snap=await manager.createSnapshot();
  const manifestKey="ade:recovery:snapshots:"+snap.id;
  const manifest=await recovery.get(manifestKey);
  await recovery.set(manifestKey,{...manifest,checksum:"0000000000000000000000000000000000000000000000000000000000000000"});
  await assert.rejects(()=>manager.verifyAndRestoreDrill(snap.id),/RECOVERY_SNAPSHOT_CHECKSUM_MISMATCH/);
});

test("recovery snapshot id validation rejects malformed ids",()=>{
  const {source,recovery,restoreTarget}=stores();
  const manager=new DurableRecoveryManager({source,recovery,restoreTarget,encryptionKey:"0123456789abcdef0123456789abcdef"});
  assert.rejects(manager.verifyAndRestoreDrill("not-a-snapshot-id"),/RECOVERY_SNAPSHOT_ID_INVALID/);
  assert.rejects(manager.deleteSnapshot("not-a-snapshot-id"),/RECOVERY_SNAPSHOT_ID_INVALID/);
});
