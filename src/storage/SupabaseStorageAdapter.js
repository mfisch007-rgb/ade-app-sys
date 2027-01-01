/**
 * Supabase/Postgres durable storage adapter for ADE.
 *
 * Implements the canonical `StorageProvider` contract so production
 * operational state (runtime config, cases, audit events, capability
 * state) can be persisted against a durable external provider without a
 * second kernel or parallel persistence authority.
 *
 * This adapter is provider-neutral at the interface boundary: consumers
 * depend only on `StorageProvider`. Local development keeps using
 * `LocalStorageAdapter`; production selects this durable adapter through
 * environment configuration (see `createStorageProvider`).
 *
 * Security boundary:
 *  - No credentials are invented, committed or defaulted.
 *  - If required environment configuration is absent, every operation
 *    fails safely with a clear `STORAGE_NOT_CONFIGURED` boundary error
 *    rather than degrading to an insecure fallback.
 *  - The Supabase client is loaded lazily and only after configuration
 *    is confirmed present, so importing this module never requires the
 *    optional `@supabase/supabase-js` dependency to be installed.
 */

import StorageProvider from "./StorageProvider.js";
import LocalStorageAdapter from "./LocalStorageAdapter.js";

export class SupabaseStorageAdapter extends StorageProvider {
  constructor(config = {}) {
    super();
    // Canonical contract: SUPABASE_URL + key + SUPABASE_STORAGE_TABLE.
    // Key resolution order (newest first, all server-side only):
    //   SUPABASE_SECRET_KEY (current Supabase backend secret-key model)
    //   SUPABASE_SERVICE_ROLE_KEY (previous service_role model)
    //   SUPABASE_STORAGE_KEY (legacy alias used by ADE docs/tests)
    // Never defaulted, never committed, never exposed to client bundles.
    this.config = {
      url: config.url ?? process.env.SUPABASE_URL,
      key: config.key ?? process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_STORAGE_KEY,
      table: config.table ?? process.env.SUPABASE_STORAGE_TABLE
    };
    this._client = null;
    this._clientPromise = null;
    this._restMode = false;
  }

  /**
   * True only when every required configuration value is present.
   * Exposed as a testable seam so the boundary is provable without a
   * live provider instance.
   */
  isConfigured() {
    const { url, key, table } = this.config;
    const isPlaceholder = (v) => !v || String(v).trim()==="[SENSITIVE]" || String(v).trim()==="[PRESENT]" || String(v).trim()==="";
    return Boolean(url && key && table && !isPlaceholder(url) && !isPlaceholder(key) && !isPlaceholder(table));
  }

  /**
   * Return the required-config boundary error, or null when configured.
   */
  configurationError() {
    if (this.isConfigured()) return null;
    const isPlaceholder = (v) => !v || String(v).trim()==="[SENSITIVE]" || String(v).trim()==="[PRESENT]" || String(v).trim()==="";
    const missing = [];
    if (isPlaceholder(this.config.url)) missing.push("SUPABASE_URL");
    if (isPlaceholder(this.config.key)) missing.push("SUPABASE_SECRET_KEY (aliases: SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_KEY)");
    if (isPlaceholder(this.config.table)) missing.push("SUPABASE_STORAGE_TABLE");
    return new Error(
      `STORAGE_NOT_CONFIGURED: missing ${missing.join(", ")}`
    );
  }

  #assertConfigured() {
    const err = this.configurationError();
    if (err) throw err;
  }

  #client() {
    if (!this.isConfigured()) {
      throw this.configurationError();
    }
    if (this._client) return Promise.resolve(this._client);
    if (this._restMode) return Promise.resolve(null);
    if (this._clientPromise) return this._clientPromise;

    // Prefer the optional @supabase/supabase-js client when installed,
    // otherwise fall back to dependency-free PostgREST via native fetch.
    // Import failure must NOT throw at import time — it selects REST mode.
    this._clientPromise = import("@supabase/supabase-js").then(
      ({ createClient }) => {
        this._client = createClient(this.config.url, this.config.key);
        return this._client;
      }
    ).catch(() => {
      this._restMode = true;
      this._client = null;
      return null;
    });

    return this._clientPromise;
  }

  #restHeaders(extra = {}) {
    return {
      apikey: this.config.key,
      Authorization: `Bearer ${this.config.key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
      ...extra
    };
  }

  #restBase() {
    return `${String(this.config.url).replace(/\/$/, "")}/rest/v1/${this.config.table}`;
  }

  // PostgREST failure bodies carry schema metadata only (code/message/hint
  // about tables/columns/policies — never row values or credentials).
  // Including a truncated body turns opaque HTTP statuses (notably 404s from
  // a missing table/column or a stale schema cache) into exact diagnoses.
  async #restError(res, fallback) {
    let body = "";
    try {
      const text = await res.text();
      body = String(text || "").replace(/\s+/g, " ").trim().slice(0, 300);
    } catch {}
    return new Error(body ? `${fallback}: HTTP ${res.status} (${body})` : `${fallback}: HTTP ${res.status}`);
  }

  async #restGet(key) {
    const res = await fetch(`${this.#restBase()}?k=eq.${encodeURIComponent(key)}&select=k,v`, {
      headers: this.#restHeaders()
    });
    if (!res.ok && res.status === 404) {
      const detail = await this.#restError(res, "SUPABASE_STORAGE_READ_FAILED").then((e) => e.message).catch(() => `SUPABASE_STORAGE_READ_FAILED: HTTP ${res.status}`);
      throw new Error(
        `${detail} (table "${this.config.table}" not found or not visible — CONFIGURATION_REQUIRED)`
      );
    }
    if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_READ_FAILED");
    const rows = await res.json().catch(() => null);
    if (!Array.isArray(rows) || rows.length === 0) return undefined;
    return rows[0]?.v;
  }

  async #restSet(key, value, version) {
    const res = await fetch(this.#restBase(), {
      method: "POST",
      headers: this.#restHeaders({ Prefer: "resolution=merge-duplicates" }),
      body: JSON.stringify({ k: key, v: value, version })
    });
    // HTTP 404 from PostgREST means the configured table is missing, the
    // project URL is wrong, or the service role cannot see the table
    // (missing GRANT / RLS). Surface CONFIGURATION_REQUIRED truthfully so
    // the UI never pretends storage is operational. Table name only — never
    // URL, key or row values.
    if (!res.ok && res.status === 404) {
      const detail = await this.#restError(res, "SUPABASE_STORAGE_WRITE_FAILED").then((e) => e.message).catch(() => `SUPABASE_STORAGE_WRITE_FAILED: HTTP ${res.status}`);
      throw new Error(
        `${detail} (table "${this.config.table}" not found or not visible to the configured service key — CONFIGURATION_REQUIRED: create the table / grant access, then retry)`
      );
    }
    if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_WRITE_FAILED");
  }

  async #restDelete(key) {
    const res = await fetch(`${this.#restBase()}?k=eq.${encodeURIComponent(key)}`, {
      method: "DELETE",
      headers: this.#restHeaders()
    });
    if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_DELETE_FAILED");
  }

  async #restList(prefix = "") {
    const q = prefix
      ? `?k=like.${encodeURIComponent(prefix)}*&select=k,v&order=k.asc`
      : `?select=k,v&order=k.asc`;
    const res = await fetch(`${this.#restBase()}${q}`, { headers: this.#restHeaders() });
    if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_LIST_FAILED");
    const rows = await res.json().catch(() => []);
    return (Array.isArray(rows) ? rows : []).map((row) => ({ key: row.k, value: row.v }));
  }

  async #getVersioned(key) {
    const client = await this.#client();
    if (!client) {
      const res = await fetch(this.#restBase() + "?k=eq." + encodeURIComponent(key) + "&select=k,v,version", { headers: this.#restHeaders() });
      if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_READ_FAILED");
      const rows = await res.json().catch(() => null);
      const row = Array.isArray(rows) ? rows[0] : null;
      return row ? { value: row.v, version: Number(row.version || 1) } : { value: null, version: 0 };
    }
    const { data, error } = await client.from(this.config.table).select("k,v,version").eq("k", key).limit(1).maybeSingle();
    if (error) throw new Error("SUPABASE_STORAGE_READ_FAILED: " + error.message);
    return data ? { value: data.v, version: Number(data.version || 1) } : { value: null, version: 0 };
  }

  async #casBatch(items) {
    this.#assertConfigured();
    // The canonical CAS RPC is intentionally bound to public.ade_kv_store.
    // Never route a custom recovery/restore table through that function.
    if (this.config.table !== "ade_kv_store") {
      const error = new Error("UNSUPPORTED_TABLE_CAS: atomic CAS is only available for public.ade_kv_store");
      error.code = "UNSUPPORTED_TABLE_CAS";
      throw error;
    }
    const client = await this.#client();
    let data, error;
    if (client) {
      ({ data, error } = await client.rpc("ade_kv_cas_batch", { p_items: items }));
    } else {
      const url = String(this.config.url).replace(/\/$/, "") + "/rest/v1/rpc/ade_kv_cas_batch";
      const res = await fetch(url, {
        method: "POST",
        headers: this.#restHeaders({ Prefer: "return=representation" }),
        body: JSON.stringify({ p_items: items })
      });
      if (!res.ok) throw await this.#restError(res, "SUPABASE_STORAGE_CAS_FAILED");
      data = await res.json().catch(() => null);
    }
    if (error) throw new Error("SUPABASE_STORAGE_CAS_FAILED: " + error.message);
    if (Array.isArray(data)) data = data[0];
    if (!data || typeof data.committed !== "boolean") throw new Error("SUPABASE_STORAGE_CAS_INVALID_RESPONSE");
    return data;
  }

  async get(key, defaultValue = null) {
    this.#assertConfigured();
    const row = await this.#getVersioned(key);
    return row.value !== undefined && row.value !== null ? row.value : defaultValue;
  }

  async batch(operations) {
    this.#assertConfigured();
    if (!Array.isArray(operations) || operations.length === 0) return { committed: true, count: 0, items: [] };
    const keys = operations.map((item) => String(item?.key ?? item?.k ?? ""));
    if (keys.some((key) => !key) || new Set(keys).size !== keys.length) throw new Error("INVALID_CAS_BATCH: keys must be non-empty and unique");
    const items = [];
    for (let index = 0; index < operations.length; index += 1) {
      const operation = operations[index];
      if (!Object.prototype.hasOwnProperty.call(operation, "value") && !Object.prototype.hasOwnProperty.call(operation, "v")) {
        throw new Error("INVALID_CAS_BATCH: every operation requires a value");
      }
      const expectedVersion = operation.expectedVersion === undefined
        ? (await this.#getVersioned(keys[index])).version
        : Number(operation.expectedVersion);
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error("INVALID_CAS_BATCH: expectedVersion must be a non-negative integer");
      const value = Object.prototype.hasOwnProperty.call(operation, "value") ? operation.value : operation.v;
      items.push({ k: keys[index], v: value, expected_version: expectedVersion });
    }
    const result = await this.#casBatch(items);
    if (!result.committed) {
      const error = new Error("SUPABASE_STORAGE_CAS_CONFLICT");
      error.code = "SUPABASE_STORAGE_CAS_CONFLICT";
      error.conflict = result.conflict || null;
      throw error;
    }
    return result;
  }

  async set(key, value) {
    this.#assertConfigured();
    const current = await this.#getVersioned(key);

    // The shared CAS RPC writes only to public.ade_kv_store. Recovery and
    // restore adapters point at dedicated tables, so write those tables
    // directly instead of allowing a cross-table write/readback mismatch.
    if (this.config.table !== "ade_kv_store") {
      const version = current.version + 1;
      const client = await this.#client();
      if (!client) {
        await this.#restSet(key, value, version);
        return value;
      }
      const { error } = await client
        .from(this.config.table)
        .upsert({ k: key, v: value, version }, { onConflict: "k" });
      if (error) throw new Error("SUPABASE_STORAGE_WRITE_FAILED: " + error.message);
      return value;
    }

    const result = await this.#casBatch([{ k: key, v: value, expected_version: current.version }]);
    if (result.committed) return value;
    const error = new Error("SUPABASE_STORAGE_CAS_CONFLICT");
    error.code = "SUPABASE_STORAGE_CAS_CONFLICT";
    error.conflict = result.conflict || null;
    throw error;
  }
  async delete(key) {
    this.#assertConfigured();
    const client = await this.#client();
    if (!client) {
      await this.#restDelete(key);
      return true;
    }
    const { error } = await client
      .from(this.config.table)
      .delete()
      .eq("k", key);

    if (error) {
      throw new Error(`SUPABASE_STORAGE_DELETE_FAILED: ${error.message}`);
    }
    return true;
  }

  async list(prefix = "") {
    this.#assertConfigured();
    const client = await this.#client();
    if (!client) return this.#restList(prefix);

    let query = client
      .from(this.config.table)
      .select("k,v")
      .order("k", { ascending: true });

    if (prefix) {
      query = query.like("k", `${prefix}%`);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(`SUPABASE_STORAGE_LIST_FAILED: ${error.message}`);
    }

    return (data || []).map((row) => ({ key: row.k, value: row.v }));
  }

  async insertIfAbsent(key, value) {
    this.#assertConfigured();
    const result = await this.#casBatch([{ k: key, v: value, expected_version: 0 }]);
    if (result.committed) return { claimed: true, value };
    return { claimed: false, value: await this.get(key, null) };
  }

  async append(key, value) {
    this.#assertConfigured();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const current = await this.#getVersioned(key);
      const next = Array.isArray(current.value) ? [...current.value, value] : [value];
      const result = await this.#casBatch([{ k: key, v: next, expected_version: current.version }]);
      if (result.committed) return value;
    }
    const error = new Error("SUPABASE_STORAGE_CAS_CONFLICT: append retry limit exceeded");
    error.code = "SUPABASE_STORAGE_CAS_CONFLICT";
    throw error;
  }

  async transaction(_callback) {
    const error = new Error("UNSUPPORTED_NON_ATOMIC_TRANSACTION: use batch() or a CAS-backed operation.");
    error.code = "UNSUPPORTED_NON_ATOMIC_TRANSACTION";
    throw error;
  }
}

/**
 * Canonical storage factory.
 *
 * Selects a durable adapter when a provider is configured and otherwise
 * returns the local/development filesystem adapter. This keeps local
 * development fully functional without a live Supabase instance while
 * allowing production to opt into durable persistence via configuration
 * (no code change, no second kernel).
 */
export function createStorageProvider(options = {}) {
  const provider = String(
    options.provider ?? process.env.ADE_STORAGE_PROVIDER ?? "local"
  ).trim().toLowerCase();

  if (provider === "local") {
    return new LocalStorageAdapter(options.filePath);
  }

  if (provider === "supabase") {
    return new SupabaseStorageAdapter();
  }

  throw new Error(
    `UNKNOWN_STORAGE_PROVIDER: ${provider} (expected "local" or "supabase")`
  );
}

export default SupabaseStorageAdapter;
