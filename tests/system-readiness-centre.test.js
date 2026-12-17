import { test } from "node:test";
import assert from "node:assert/strict";
import { SystemReadinessCentre, READINESS_STATUS } from "../src/ops/SystemReadinessCentre.js";

function fakes({ gate = null, sessions = [], businessConfigured = false } = {}) {
  return {
    editionPolicy: {
      getEdition: () => "COMMUNITY",
      getEditionBadge: () => ({ edition: "COMMUNITY" })
    },
    commercialEntitlement: {
      snapshot: () => ({
        edition: "COMMUNITY",
        commercialTier: "COMMUNITY",
        gates: { messaging: true, automation: false, integrations: false, advancedAnalytics: false },
        limits: { maxDailyCases: 50 }
      })
    },
    providerGate: {
      get: () => gate
    },
    whatsappSessions: {
      configurationStatus: async () => ({
        adapters: {
          BUSINESS_API: {
            configured: businessConfigured,
            hasVerifyToken: businessConfigured,
            apiVersion: "v23.0"
          },
          MOBILE: { enabled: false, official: false }
        }
      }),
      list: () => sessions
    },
    whatsappNumbers: { summary: () => ({ total: 1, active: 1 }) },
    paymentService: { availability: () => ({ showPayment: false, state: "DISABLED" }) },
    emailConnector: { status: () => ({ provider: "RESEND", configured: true }) },
    venueRegistry: { list: () => [{ id: "VENUE-1" }] },
    aviatorEngine: { getStatus: () => ({ mode: "ANALYTICS_ONLY", predictsNextCrash: false }) },
    browser: { serverless: false },
    eventBus: { getMetrics: () => ({ totalEvents: 12 }) },
    storageConfigured: true
  };
}

function env(extra = {}) {
  return {
    VERCEL_ENV: "production",
    ADE_ADMIN_PIN_HASH: "hash-present",
    ADE_BACKUP_VERIFIED: "1",
    ADE_STORAGE_PROVIDER: "supabase",
    ...extra
  };
}

function centre(options) {
  return new SystemReadinessCentre({ env: env(), ...fakes(options) });
}

test("readiness waits for provider credentials without claiming live messaging", async () => {
  const readiness = await centre().build({ tenantScope: "tenant-a" });
  const awbuli = readiness.entries.find((entry) => entry.id === "messaging.awbuli");
  assert.equal(awbuli.status, READINESS_STATUS.WAITING_CREDENTIALS);
  assert.equal(awbuli.configured, false);
  assert.equal(awbuli.validated, false);
  assert.equal(awbuli.mandatory, true);
  assert.match(awbuli.ownerAction, /ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID/);
  assert.equal(readiness.overall.status, READINESS_STATUS.WAITING_CREDENTIALS);
});

test("readiness only reports LIVE AND VERIFIED after a genuine live session", async () => {
  const readiness = await centre({
    gate: { state: "ENABLED", configPresent: { credentials: true } },
    businessConfigured: true,
    sessions: [{
      id: "WAS-1",
      state: "LIVE",
      connection: "BUSINESS_API",
      tests: { inbound: { passed: true }, outbound: { passed: true } }
    }]
  }).build({ tenantScope: "tenant-a" });
  const awbuli = readiness.entries.find((entry) => entry.id === "messaging.awbuli");
  assert.equal(awbuli.status, READINESS_STATUS.LIVE);
  assert.equal(awbuli.validated, true);
  assert.equal(awbuli.ownerAction, null);
  assert.equal(readiness.overall.status, READINESS_STATUS.VERIFICATION_REQUIRED);
  assert.equal(readiness.overall.liveVerifiedCount, 1);
  assert.equal(readiness.entries.find((entry) => entry.id === "platform.storage").validated, false);
  assert.equal(readiness.entries.find((entry) => entry.id === "security.authentication").validated, false);
});

test("readiness respects owner suspension and never resumes automatically", async () => {
  const readiness = await centre({
    gate: { state: "SUSPENDED", configPresent: { credentials: true } },
    businessConfigured: true
  }).build({ tenantScope: "tenant-a" });
  const awbuli = readiness.entries.find((entry) => entry.id === "messaging.awbuli");
  assert.equal(awbuli.status, READINESS_STATUS.WAITING_OWNER);
  assert.equal(awbuli.autoResume, false);
  assert.match(awbuli.ownerAction, /owner suspended/i);
});

test("readiness is automatically configuring when credentials exist but the gate is not enabled", async () => {
  const readiness = await centre({
    gate: { state: "VERIFIED", configPresent: { credentials: true } },
    businessConfigured: true
  }).build({ tenantScope: "tenant-a" });
  const awbuli = readiness.entries.find((entry) => entry.id === "messaging.awbuli");
  assert.equal(awbuli.status, READINESS_STATUS.AUTOMATIC);
  assert.equal(awbuli.autoResume, true);
});

test("readiness never leaks secret values", async () => {
  const readiness = await new SystemReadinessCentre({
    env: env({
      ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID: "123",
      ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN: "super-secret-token",
      ADE_WHATSAPP_BUSINESS_APP_SECRET: "super-secret-app-secret"
    }),
    ...fakes()
  }).build({ tenantScope: "tenant-a" });
  const serialized = JSON.stringify(readiness);
  assert.equal(serialized.includes("super-secret-token"), false);
  assert.equal(serialized.includes("super-secret-app-secret"), false);
});

test("configuration flags never substitute for production verification evidence", async () => {
  const readiness = await centre().build({ tenantScope: "tenant-a" });
  const byId = Object.fromEntries(readiness.entries.map((entry) => [entry.id, entry]));
  for (const id of [
    "platform.storage",
    "security.authentication",
    "email.notifications",
    "deployment.domain_ssl",
    "backups.recovery",
    "queues.workers",
    "monitoring.incident"
  ]) {
    assert.equal(byId[id].validated, false, id + " must not be validated by configuration alone");
    assert.notEqual(byId[id].status, READINESS_STATUS.READY, id + " must not report READY without evidence");
  }
  assert.equal(byId["platform.storage"].evidence.liveCrudVerified, false);
  assert.equal(byId["platform.storage"].evidence.redeploymentPersistenceVerified, false);
  assert.equal(byId["email.notifications"].evidence.deliveryConfirmed, false);
  assert.equal(byId["backups.recovery"].evidence.restoreDrillVerified, false);
  assert.equal(byId["monitoring.incident"].evidence.alertDeliveryVerified, false);
});


test("durable storage readiness becomes READY only after read-after-redeployment and delete evidence", async () => {
  const evidence = {
    writeReadVerified: true,
    survivedDeployment: true,
    deleteVerified: true,
    createdBuildCommit: "commit-a",
    verifiedBuildCommit: "commit-b",
    createdDeploymentId: "deployment-a",
    verifiedDeploymentId: "deployment-b"
  };
  const readiness = await new SystemReadinessCentre({
    env: env(),
    ...fakes(),
    storageProbeEvidenceStore: { readSection: (name) => name === "storageProbeEvidence" ? { "tenant-a": evidence } : null }
  }).build({ tenantScope: "tenant-a" });
  const storage = readiness.entries.find((entry) => entry.id === "platform.storage");
  assert.equal(storage.validated, true);
  assert.equal(storage.status, READINESS_STATUS.READY);
  assert.equal(storage.evidence.liveCrudVerified, true);
  assert.equal(storage.evidence.redeploymentPersistenceVerified, true);
  assert.equal(storage.evidence.deleteVerified, true);
});

test("backup readiness becomes LIVE only after recent encrypted isolated cross-project restore evidence",async()=>{
  const now="2026-12-17T12:00:00.000Z";
  const evidence={snapshotEncrypted:true,recoveryDestinationSeparate:true,isolatedRestoreVerified:true,productionSourceModified:false,snapshotId:"snap_1_aabbccddeeff",checksum:"a".repeat(64),restoredEntries:42,at:now};
  const readiness=await new SystemReadinessCentre({
    env:env({ADE_RECOVERY_SUPABASE_URL:"https://recovery.supabase.co",ADE_RECOVERY_SUPABASE_SECRET_KEY:"configured",ADE_RECOVERY_STORAGE_TABLE:"ade_recovery_kv",ADE_RECOVERY_RESTORE_TABLE:"ade_recovery_restore_kv",ADE_TENANT_SECRET_VAULT_KEY:"x".repeat(32)}),
    ...fakes(),
    recoveryEvidenceStore:{readSection:name=>name==="recoveryEvidence"?{"tenant-a":evidence}:null},
    now:()=>now
  }).build({tenantScope:"tenant-a"});
  const backup=readiness.entries.find(entry=>entry.id==="backups.recovery");
  assert.equal(backup.configured,true);
  assert.equal(backup.validated,true);
  assert.equal(backup.status,READINESS_STATUS.LIVE);
  assert.equal(backup.evidence.restoredEntries,42);
  assert.equal(backup.evidence.isolatedRestoreVerified,true);
});
test("backup readiness expires old restore evidence and requires a fresh drill",async()=>{
  const now="2026-12-17T12:00:00.000Z";
  const evidence={snapshotEncrypted:true,recoveryDestinationSeparate:true,isolatedRestoreVerified:true,productionSourceModified:false,restoredEntries:42,at:"2026-10-01T12:00:00.000Z"};
  const readiness=await new SystemReadinessCentre({
    env:env({ADE_RECOVERY_SUPABASE_URL:"https://recovery.supabase.co",ADE_RECOVERY_SUPABASE_SECRET_KEY:"configured",ADE_RECOVERY_STORAGE_TABLE:"ade_recovery_kv",ADE_TENANT_SECRET_VAULT_KEY:"x".repeat(32)}),
    ...fakes(),
    recoveryEvidenceStore:{readSection:name=>name==="recoveryEvidence"?{"tenant-a":evidence}:null},
    now:()=>now
  }).build({tenantScope:"tenant-a"});
  const backup=readiness.entries.find(entry=>entry.id==="backups.recovery");
  assert.equal(backup.validated,false);
  assert.equal(backup.status,READINESS_STATUS.VERIFICATION_REQUIRED);
});
