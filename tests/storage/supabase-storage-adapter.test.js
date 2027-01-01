import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import SupabaseStorageAdapter, {
  createStorageProvider
} from "../../src/storage/SupabaseStorageAdapter.js";

function cleanEnv() {
  const keys = [
    "SUPABASE_URL",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_STORAGE_KEY",
    "SUPABASE_STORAGE_TABLE",
    "ADE_STORAGE_PROVIDER"
  ];
  const previous = {};
  for (const key of keys) {
    previous[key] = process.env[key];
    delete process.env[key];
  }
  return previous;
}

function restoreEnv(previous) {
  for (const key of Object.keys(previous)) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
}

test("G17: durable adapter fails safely when not configured", async () => {
  const prev = cleanEnv();
  try {
    const adapter = new SupabaseStorageAdapter();
    assert.equal(adapter.isConfigured(), false);
    assert.match(adapter.configurationError().message, /STORAGE_NOT_CONFIGURED/);

    await assert.rejects(
      () => adapter.get("case:1"),
      /STORAGE_NOT_CONFIGURED/
    );
    await assert.rejects(
      () => adapter.set("case:1", { id: "CASE-1" }),
      /STORAGE_NOT_CONFIGURED/
    );
    await assert.rejects(
      () => adapter.list(),
      /STORAGE_NOT_CONFIGURED/
    );
  } finally {
    restoreEnv(prev);
  }
});

test("G17: durable adapter reports which vars are missing", () => {
  const prev = cleanEnv();
  try {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    const adapter = new SupabaseStorageAdapter();
    const err = adapter.configurationError();
    assert.match(err.message, /SUPABASE_STORAGE_KEY/);
    assert.match(err.message, /SUPABASE_STORAGE_TABLE/);
    assert.doesNotMatch(err.message, /SUPABASE_URL/);
  } finally {
    restoreEnv(prev);
  }
});

test("G17: durable adapter reads configuration from constructor", () => {
  const prev = cleanEnv();
  try {
    const adapter = new SupabaseStorageAdapter({
      url: "https://cfg.supabase.co",
      key: "cfg-key",
      table: "cfg_table"
    });
    assert.equal(adapter.isConfigured(), true);
    assert.equal(adapter.configurationError(), null);
  } finally {
    restoreEnv(prev);
  }
});

test("G17: factory defaults to local adapter without configuration", () => {
  const prev = cleanEnv();
  try {
    const store = createStorageProvider();
    assert.ok(store);
    assert.equal(
      typeof store.get,
      "function",
      "local adapter must implement the StorageProvider contract"
    );
    assert.equal(typeof store.set, "function");
  } finally {
    restoreEnv(prev);
  }
});

test("G17: factory routes to durable adapter when provider is supabase", () => {
  const prev = cleanEnv();
  try {
    const store = createStorageProvider({ provider: "supabase" });
    assert.ok(store instanceof SupabaseStorageAdapter);
    assert.equal(store.isConfigured(), false, "no fabricated credentials");
  } finally {
    restoreEnv(prev);
  }
});

test("G17: factory rejects unknown provider", () => {
  const prev = cleanEnv();
  try {
    assert.throws(
      () => createStorageProvider({ provider: "mongo" }),
      /UNKNOWN_STORAGE_PROVIDER/
    );
  } finally {
    restoreEnv(prev);
  }
});

test("G17: local adapter is durable across restart via factory", async () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "ade-factory-")),
    "state.json"
  );
  const prev = cleanEnv();
  try {
    const store = createStorageProvider({ filePath: file });
    await store.set("case:7", { id: "CASE-7" });

    const restarted = createStorageProvider({ filePath: file });
    assert.deepEqual(await restarted.get("case:7"), { id: "CASE-7" });
  } finally {
    restoreEnv(prev);
  }
});

function casFetchHarness(initial = {}) {
  const rows = new Map(Object.entries(initial).map(([k, v]) => [k, { k, v, version: 1 }]));
  const calls = [];
  const handler = async (url, options = {}) => {
    const method = options.method || "GET";
    calls.push({ url: String(url), method, body: options.body });
    if (String(url).includes("/rpc/ade_kv_cas_batch")) {
      const { p_items } = JSON.parse(options.body);
      for (const item of p_items) {
        const current = rows.get(item.k);
        if ((current?.version || 0) !== item.expected_version) {
          return new Response(JSON.stringify({ committed: false, conflict: { key: item.k, expected_version: item.expected_version, actual_version: current?.version || 0 } }), { status: 200 });
        }
      }
      const items = [];
      for (const item of p_items) {
        const version = item.expected_version + 1;
        rows.set(item.k, { k: item.k, v: item.v, version });
        items.push({ k: item.k, version });
      }
      return new Response(JSON.stringify({ committed: true, count: items.length, items }), { status: 200 });
    }
    if (method === "POST") {
      const row = JSON.parse(options.body);
      rows.set(row.k, { k: row.k, v: row.v, version: Number(row.version || 1) });
      return new Response("", { status: 201 });
    }
    const urlObject = new URL(String(url));
    const key = decodeURIComponent((urlObject.searchParams.get("k") || "").replace(/^eq\./, ""));
    const row = rows.get(key);
    return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
  };
  return { rows, calls, handler };
}

test("Supabase CAS writes and appends use the atomic batch RPC", async () => {
  const originalFetch = global.fetch;
  const harness = casFetchHarness();
  global.fetch = harness.handler;
  try {
    const adapter = new SupabaseStorageAdapter({ url: "https://example.supabase.co", key: "service-key", table: "ade_kv_store" });
    adapter._restMode = true;
    await adapter.set("case:1", { count: 1 });
    await adapter.append("events", { id: "e1" });
    assert.deepEqual(await adapter.get("case:1"), { count: 1 });
    assert.deepEqual(await adapter.get("events"), [{ id: "e1" }]);
    assert.equal(harness.calls.filter((call) => call.url.includes("/rpc/ade_kv_cas_batch")).length, 2);
  } finally { global.fetch = originalFetch; }
});


test("recovery table writes target the configured table and never use the canonical KV CAS RPC", async () => {
  const originalFetch = global.fetch;
  const harness = casFetchHarness();
  global.fetch = harness.handler;
  try {
    const adapter = new SupabaseStorageAdapter({
      url: "https://example.supabase.co",
      key: "service-key",
      table: "ade_recovery_snapshots"
    });
    adapter._restMode = true;

    await adapter.set("ade:recovery:chunks:test:0000", "encrypted-chunk");
    assert.equal(harness.rows.get("ade:recovery:chunks:test:0000").v, "encrypted-chunk");
    assert.equal(harness.rows.get("ade:recovery:chunks:test:0000").version, 1);
    assert.equal(await adapter.get("ade:recovery:chunks:test:0000"), "encrypted-chunk");

    await adapter.set("ade:recovery:chunks:test:0000", "updated-encrypted-chunk");
    assert.equal(harness.rows.get("ade:recovery:chunks:test:0000").v, "updated-encrypted-chunk");
    assert.equal(harness.rows.get("ade:recovery:chunks:test:0000").version, 2);
    assert.equal(await adapter.get("ade:recovery:chunks:test:0000"), "updated-encrypted-chunk");
    assert.equal(
      harness.calls.some((call) => call.method === "POST" && call.url.includes("/rest/v1/ade_recovery_snapshots")),
      true
    );
    assert.equal(harness.calls.some((call) => call.url.includes("/rpc/ade_kv_cas_batch")), false);

    await assert.rejects(
      () => adapter.batch([{ key: "another-key", value: "must-not-write" }]),
      (error) => error.code === "UNSUPPORTED_TABLE_CAS"
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("Supabase CAS batch is atomic and reports conflicts without partial writes", async () => {
  const originalFetch = global.fetch;
  const harness = casFetchHarness({ a: 1, b: 2 });
  global.fetch = harness.handler;
  try {
    const adapter = new SupabaseStorageAdapter({ url: "https://example.supabase.co", key: "service-key", table: "ade_kv_store" });
    adapter._restMode = true;
    await assert.rejects(() => adapter.batch([
      { key: "a", value: 10, expectedVersion: 1 },
      { key: "b", value: 20, expectedVersion: 7 }
    ]), (error) => error.code === "SUPABASE_STORAGE_CAS_CONFLICT");
    assert.equal(harness.rows.get("a").v, 1);
  } finally { global.fetch = originalFetch; }
});

test("Supabase adapter rejects legacy callback transaction", async () => {
  const adapter = new SupabaseStorageAdapter({ url: "https://example.supabase.co", key: "service-key", table: "ade_kv_store" });
  await assert.rejects(() => adapter.transaction(async () => {}), (error) => error.code === "UNSUPPORTED_NON_ATOMIC_TRANSACTION");
  assert.doesNotMatch(adapter.transaction.toString(), /__tx_started__/);
});

test("CAS-backed storage hydrates after adapter restart", async () => {
  const originalFetch = global.fetch;
  const harness = casFetchHarness();
  global.fetch = harness.handler;
  try {
    const config = { url: "https://example.supabase.co", key: "service-key", table: "ade_kv_store" };
    const first = new SupabaseStorageAdapter(config); first._restMode = true;
    await first.set("restart:key", { recovered: true });
    const restarted = new SupabaseStorageAdapter(config); restarted._restMode = true;
    assert.deepEqual(await restarted.get("restart:key"), { recovered: true });
  } finally { global.fetch = originalFetch; }
});
