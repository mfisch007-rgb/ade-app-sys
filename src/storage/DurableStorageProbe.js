import crypto from "node:crypto";

function fail(code, message = code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export class DurableStorageProbe {
  constructor({ store, now = () => new Date().toISOString(), idFactory = () => crypto.randomUUID() } = {}) {
    if (!store || typeof store.get !== "function" || typeof store.set !== "function" || typeof store.delete !== "function" || typeof store.list !== "function") {
      throw fail("STORAGE_PROBE_PROVIDER_REQUIRED");
    }
    this.store = store;
    this.now = now;
    this.idFactory = idFactory;
  }

  #tenant(value) {
    const tenant = String(value || "").trim().slice(0, 80);
    if (!tenant) throw fail("STORAGE_PROBE_TENANT_REQUIRED");
    return tenant;
  }

  #prefix(tenant) {
    return "ade:readiness:durable-storage-probe:v1:" + encodeURIComponent(tenant) + ":";
  }

  #key(tenant, id) {
    const probeId = String(id || "").trim();
    if (!/^[a-z0-9-]{12,80}$/i.test(probeId)) throw fail("STORAGE_PROBE_ID_INVALID");
    return this.#prefix(tenant) + probeId;
  }

  async status({ tenantScope } = {}) {
    const tenant = this.#tenant(tenantScope);
    const rows = await this.store.list(this.#prefix(tenant));
    const pending = (Array.isArray(rows) ? rows : [])
      .map((row) => row?.value)
      .filter((value) => value && value.tenantScope === tenant && value.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 5);
    return { tenantScope: tenant, pending };
  }

  async start({ tenantScope, buildCommit, deploymentId } = {}) {
    const tenant = this.#tenant(tenantScope);
    const commit = String(buildCommit || "").trim();
    const deployment = String(deploymentId || "").trim();
    if (!commit || !deployment) throw fail("STORAGE_PROBE_DEPLOYMENT_METADATA_REQUIRED", "The running deployment must expose its build commit and deployment ID.");
    const current = await this.status({ tenantScope: tenant });
    if (current.pending.length) throw fail("STORAGE_PROBE_ALREADY_PENDING", "Verify the existing probe after redeployment before starting another.");
    const id = String(this.idFactory());
    const record = {
      id, tenantScope: tenant, createdAt: this.now(),
      createdBuildCommit: commit, createdDeploymentId: deployment,
      nonce: String(this.idFactory())
    };
    const key = this.#key(tenant, id);
    await this.store.set(key, record);
    const readBack = await this.store.get(key, null);
    if (!readBack || readBack.id !== id || readBack.nonce !== record.nonce || readBack.tenantScope !== tenant) {
      try { await this.store.delete(key); } catch {}
      throw fail("STORAGE_PROBE_READ_AFTER_WRITE_FAILED");
    }
    return { ...record, immediateReadVerified: true };
  }

  async verify({ tenantScope, probeId, buildCommit, deploymentId } = {}) {
    const tenant = this.#tenant(tenantScope);
    const key = this.#key(tenant, probeId);
    const record = await this.store.get(key, null);
    if (!record || record.tenantScope !== tenant || record.id !== probeId) throw fail("STORAGE_PROBE_NOT_FOUND");
    const currentCommit = String(buildCommit || "").trim();
    const currentDeployment = String(deploymentId || "").trim();
    if (!currentCommit || !currentDeployment) throw fail("STORAGE_PROBE_DEPLOYMENT_METADATA_REQUIRED");
    const survivedDeployment = record.createdDeploymentId !== currentDeployment || record.createdBuildCommit !== currentCommit;
    if (!survivedDeployment) throw fail("STORAGE_PROBE_REDEPLOYMENT_NOT_PROVEN", "Redeploy ADE, then verify this pending probe.");
    const readBack = await this.store.get(key, null);
    if (!readBack || readBack.nonce !== record.nonce || readBack.tenantScope !== tenant) throw fail("STORAGE_PROBE_PERSISTENCE_MISMATCH");
    await this.store.delete(key);
    const afterDelete = await this.store.get(key, null);
    if (afterDelete !== null && afterDelete !== undefined) throw fail("STORAGE_PROBE_DELETE_FAILED");
    return {
      tenantScope: tenant, probeId: record.id,
      createdAt: record.createdAt, verifiedAt: this.now(),
      createdBuildCommit: record.createdBuildCommit,
      verifiedBuildCommit: currentCommit,
      createdDeploymentId: record.createdDeploymentId,
      verifiedDeploymentId: currentDeployment,
      writeReadVerified: true, survivedDeployment: true, deleteVerified: true
    };
  }
}

export default DurableStorageProbe;
