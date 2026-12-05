import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuntimeConfigStore } from "../src/admin/RuntimeConfigStore.js";
import { ProviderDocumentStorageAdapter } from "../src/storage/ProviderDocumentStorageAdapter.js";
import { CaseManager } from "../src/intelligence/CaseManager.js";
import { TradingEntitlements } from "../src/trading/TradingEntitlements.js";
import { AuditStore } from "../src/storage/AuditStore.js";
import { FounderSignalEngine } from "../src/trading/FounderSignalEngine.js";

function tempFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ade-durable-"));
  return { dir, file: path.join(dir, name) };
}

test("durable closure: trading grants are visible from a second store instance", async () => {
  const { dir, file } = tempFile("runtime-config.json");
  try {
    const first = new TradingEntitlements({ store: new RuntimeConfigStore(file) });
    await first.grantAsync("operator-1", { trading: true, gaming: false, grantedBy: "founder" });

    const second = new TradingEntitlements({ store: new RuntimeConfigStore(file) });
    await second.refresh();
    assert.equal(second.can("operator-1", "TRADING"), true);
    assert.equal(second.can("operator-1", "GAMING"), false);

    await second.revokeAsync("operator-1");
    const third = new TradingEntitlements({ store: new RuntimeConfigStore(file) });
    await third.refresh();
    assert.equal(third.can("operator-1", "TRADING"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("durable closure: async case creation is visible from a second case manager", async () => {
  const { dir, file } = tempFile("runtime-config.json");
  try {
    const first = new CaseManager({ store: new RuntimeConfigStore(file) });
    const created = await first.createCaseAsync({ source: "TEST", channel: "TEST", organization: "Durable Co" });

    const second = new CaseManager({ store: new RuntimeConfigStore(file) });
    await second.refresh();
    const loaded = second.get(created.id);
    assert.ok(loaded, "case created async must survive a second instance");
    assert.equal(loaded.organization, "Durable Co");

    const attached = await second.attachCaseToAccountAsync(created.id, "account-1");
    assert.equal(attached.accountId, "account-1");

    const third = new CaseManager({ store: new RuntimeConfigStore(file) });
    await third.refresh();
    assert.equal(third.get(created.id)?.accountId, "account-1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("durable closure: provider-backed audit survives a second store instance", async () => {
  const rows = new Map();
  const provider = {
    async set(key, value) { rows.set(key, value); return value; },
    async list(prefix = "") {
      return [...rows.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value }));
    }
  };
  const first = new AuditStore({ provider });
  await first.append({ topic: "SECURITY_EVENT", payload: { type: "DURABLE_PROBE" } });

  const second = new AuditStore({ provider });
  const entries = await second.query(10);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].topic, "SECURITY_EVENT");
  assert.equal(entries[0].payload.type, "DURABLE_PROBE");
});

test("durable closure: hydration failure is surfaced, never served as an empty document", async () => {
  const adapter = new ProviderDocumentStorageAdapter({
    provider: {
      async get() { throw new Error("HYDRATION_UNAVAILABLE"); },
      async set() {}
    },
    key: "test:document",
    defaultValue: { sentinel: true }
  });
  await assert.rejects(adapter.whenHydrated(), /HYDRATION_UNAVAILABLE/);
  assert.equal(adapter.isHealthy(), false);
  assert.throws(() => adapter.readSync(), /HYDRATION_UNAVAILABLE/);
});

test("durable closure: failed provider write rejects instead of reporting success", async () => {
  const adapter = new ProviderDocumentStorageAdapter({
    provider: {
      async get() { return { sentinel: true }; },
      async set() { throw new Error("WRITE_UNAVAILABLE"); }
    },
    key: "test:document",
    defaultValue: { sentinel: true }
  });
  await adapter.whenHydrated();
  await assert.rejects(adapter.write({ sentinel: false }), /WRITE_UNAVAILABLE/);
  assert.equal(adapter.isHealthy(), false);
});

test("durable closure: pending provider writes are observable and flush waits for them", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const adapter = new ProviderDocumentStorageAdapter({
    provider: {
      async get() { return { sentinel: true }; },
      async set() { await gate; }
    },
    key: "test:document",
    defaultValue: { sentinel: true }
  });
  await adapter.whenHydrated();
  adapter.writeSync({ sentinel: false });
  assert.equal(adapter.pendingWrites(), 1);

  let flushed = false;
  const flushing = adapter.flush().then(() => { flushed = true; });
  await Promise.resolve();
  assert.equal(flushed, false);

  release();
  await flushing;
  assert.equal(adapter.pendingWrites(), 0);
  assert.equal(adapter.isHealthy(), true);
});

test("durable closure: store flush propagates provider failure", async () => {
  const storage = {
    readSync() { return { settings: {} }; },
    writeSync() {},
    async flush() { throw new Error("FLUSH_UNAVAILABLE"); }
  };
  const store = new RuntimeConfigStore("unused-runtime-config.json", storage);
  await assert.rejects(store.flush(), /FLUSH_UNAVAILABLE/);
});

test("durable closure: async paper execution restores state when provider acknowledgement fails", async () => {
  const store = {
    sections: {},
    readSection(section) { return this.sections[section]; },
    writeSection(section, value) { this.sections[section] = value; },
    async flush() { throw new Error("PROVIDER_ACK_UNAVAILABLE"); }
  };
  const engine = new FounderSignalEngine({ store });
  const signal = { instrument: "EURUSD", direction: "LONG", state: "CONFIRMED", confidence: 0.72, fingerprint: "durable-fp-1" };

  await assert.rejects(
    engine.executePaperAsync({ signal, riskAmount: 50, actor: "durable-test" }),
    /PROVIDER_ACK_UNAVAILABLE/
  );
  assert.equal(engine.listLedger().length, 0, "failed durable acknowledgement must not leave a phantom position");
  assert.equal(engine.getStatus().persistence.state, "FAILED");

  store.flush = async () => {};
  const record = await engine.executePaperAsync({ signal, riskAmount: 50, actor: "durable-test" });
  assert.ok(record.id);
  assert.equal(engine.listLedger().length, 1, "retry after recovered storage must succeed");
});

test("durable closure: synchronous persist rejection rolls back paper execution", () => {
  const store = {
    readSection() { return undefined; },
    writeSection() { throw new Error("WRITE_STOPPED"); }
  };
  const engine = new FounderSignalEngine({ store });
  const signal = { instrument: "GBPUSD", direction: "SHORT", state: "CONFIRMED", confidence: 0.72, fingerprint: "durable-fp-2" };

  assert.throws(
    () => engine.executePaper({ signal, riskAmount: 50, actor: "durable-test" }),
    /TRADING_PERSIST_FAILED/
  );
  assert.equal(engine.listLedger().length, 0);
  assert.equal(engine.getStatus().persistence.state, "FAILED");
});

test("durable closure: paper close rolls back when persistence fails", () => {
  const engine = new FounderSignalEngine({});
  const signal = { instrument: "USDJPY", direction: "LONG", state: "CONFIRMED", confidence: 0.72, fingerprint: "durable-fp-3" };
  const position = engine.executePaper({ signal, riskAmount: 50, actor: "durable-test" });
  const before = engine.getStatus().risk;

  engine.store = {
    readSection() { return undefined; },
    writeSection() { throw new Error("WRITE_STOPPED"); }
  };
  assert.throws(
    () => engine.closePaper({ id: position.id, outcome: "TEST", pnl: -50, allowAnyActor: true }),
    /TRADING_PERSIST_FAILED/
  );

  const after = engine.getStatus().risk;
  assert.equal(after.dailyLoss, before.dailyLoss);
  assert.equal(after.consecutiveLosses, before.consecutiveLosses);
  const stillOpen = engine.listLedger(10).find((row) => row.id === position.id);
  assert.equal(stillOpen.closedAt, null);
  assert.equal(stillOpen.executionState, "FILLED");
});
