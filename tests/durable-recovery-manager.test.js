import test from "node:test";
import assert from "node:assert/strict";
import { DurableRecoveryManager } from "../src/storage/DurableRecoveryManager.js";
class MemoryStore {
 constructor(){this.data=new Map();}
 isConfigured(){return true;}
 async list(prefix=""){return [...this.data.entries()].filter(([k])=>k.startsWith(prefix)).map(([key,value])=>({key,value}));}
 async get(key,d=null){return this.data.has(key)?this.data.get(key):d;}
 async set(key,value){this.data.set(key,structuredClone(value));return value;}
 async delete(key){this.data.delete(key);return true;}
}
test("encrypted recovery snapshot verifies and restores into isolated target without touching source",async()=>{
 const source=new MemoryStore(),recovery=new MemoryStore();
 await source.set("tenant:a:record",{id:"a",value:42});
 await source.set("tenant:b:record",{id:"b",value:99});
 const manager=new DurableRecoveryManager({source,recovery,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000000});
 const snap=await manager.createSnapshot({reason:"TEST",actor:"FOUNDER"});
 assert.equal(snap.encrypted,true);assert.equal(snap.entryCount,2);
 const envelope=await recovery.get("ade:recovery:snapshots:"+snap.id);
 assert.equal(JSON.stringify(envelope).includes("tenant:a:record"),false);
 const result=await manager.verifyAndRestoreDrill(snap.id);
 assert.equal(result.success,true);assert.equal(result.restoredEntries,2);assert.equal(result.isolated,true);
 assert.equal(await recovery.list("ade:recovery:restore-test:"+snap.id+":").then(x=>x.length),0);
 assert.deepEqual(await source.get("tenant:a:record"),{id:"a",value:42});
});
test("recovery refuses missing encryption, oversize and tampered snapshots",async()=>{
 const source=new MemoryStore(),recovery=new MemoryStore();
 const missing=new DurableRecoveryManager({source,recovery,encryptionKey:"short"});
 await assert.rejects(()=>missing.createSnapshot(),/RECOVERY_NOT_CONFIGURED/);
 const manager=new DurableRecoveryManager({source,recovery,encryptionKey:"0123456789abcdef0123456789abcdef",maxBytes:5});
 await source.set("key",{value:"long"});
 await assert.rejects(()=>manager.createSnapshot(),/RECOVERY_SNAPSHOT_SIZE_LIMIT_EXCEEDED/);
 const normal=new DurableRecoveryManager({source,recovery,encryptionKey:"0123456789abcdef0123456789abcdef",clock:()=>1797510000001});
 const snap=await normal.createSnapshot();
 const chunkKey="ade:recovery:chunks:"+snap.id+":0000";const chunk=await recovery.get(chunkKey);await recovery.set(chunkKey,chunk.slice(0,-4)+"AAAA");
 await assert.rejects(()=>normal.verifyAndRestoreDrill(snap.id));
});

test("recovery readiness checks the actual destination table, not just environment values",async()=>{
 const source=new MemoryStore(),recovery=new MemoryStore();
 const manager=new DurableRecoveryManager({source,recovery,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const ready=await manager.check();assert.equal(ready.configured,true);assert.equal(ready.recoveryReachable,true);
 const unavailable={isConfigured:()=>true,list:async()=>{throw new Error("TABLE_MISSING")}};
 const broken=new DurableRecoveryManager({source,recovery:unavailable,encryptionKey:"0123456789abcdef0123456789abcdef"});
 const state=await broken.check();assert.equal(state.configured,false);assert.equal(state.recoveryReachable,false);assert.equal(state.error,"RECOVERY_STORE_UNREACHABLE");
});
