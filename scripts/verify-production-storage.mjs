/**
 * Safe, one-shot production Supabase storage verification.
 *
 * Run only after loading the Vercel Production environment into the current
 * process or .env.production.local (which is ignored by Git).
 *
 * Reads the existing workforce record without printing it, then creates,
 * reads and deletes one uniquely named diagnostic key. It never changes
 * workforce identities, runtime configuration, audit history or credentials.
 */
import dotenv from "dotenv";
import crypto from "node:crypto";

dotenv.config({ path: ".env.production.local" });
dotenv.config();

const EXPECTED_PROJECT_REF = "dydnqiqfndofgwpetwoy";
const EXPECTED_TABLE = "ade_kv_store";
const WORKFORCE_KEY = "ade:workforce:v1";
const markerKey = `ade:diagnostic:connectivity:${crypto.randomUUID()}`;
const markerValue = {
  purpose: "temporary-production-storage-verification",
  probeId: crypto.randomUUID(),
  createdAt: new Date().toISOString()
};

function safeError(error) {
  let message = String(error?.message || error || "Unknown storage error");
  for (const secret of [
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_STORAGE_KEY,
    process.env.SUPABASE_URL
  ]) {
    if (secret) message = message.split(secret).join("[REDACTED]");
  }
  return message
    .replace(/https?:\/\/[^\s)]+/gi, "[URL REDACTED]")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .slice(0, 400);
}

const report = {
  ok: false,
  provider: null,
  projectMatch: false,
  tableMatch: false,
  configurationValid: false,
  workforceRecordPresent: false,
  workforceRecordShapeValid: false,
  workforceFounderCount: 0,
  founderBootstrapAvailable: false,
  identityStateReady: false,
  temporaryWriteReadDelete: "NOT_RUN",
  cleanup: "NOT_REQUIRED",
  error: null
};

let storage = null;
let diagnosticKeyMayExist = false;

try {
  const providerName = String(process.env.ADE_STORAGE_PROVIDER || "").trim().toLowerCase();
  report.provider = providerName || "NOT_SET";
  if (providerName !== "supabase") {
    throw new Error("ADE_STORAGE_PROVIDER must be set to supabase for this production check.");
  }

  const configuredUrl = String(process.env.SUPABASE_URL || "").trim();
  let projectRef = "";
  try {
    projectRef = new URL(configuredUrl).hostname.split(".")[0];
  } catch {
    throw new Error("SUPABASE_URL is missing or is not a valid URL.");
  }
  report.projectMatch = projectRef === EXPECTED_PROJECT_REF;
  if (!report.projectMatch) {
    throw new Error("SUPABASE_URL does not identify the expected ADE Supabase project.");
  }

  report.tableMatch = String(process.env.SUPABASE_STORAGE_TABLE || "").trim() === EXPECTED_TABLE;
  if (!report.tableMatch) {
    throw new Error("SUPABASE_STORAGE_TABLE does not match the existing ADE storage table.");
  }

  const { SupabaseStorageAdapter } = await import("../src/storage/SupabaseStorageAdapter.js");
  storage = new SupabaseStorageAdapter();
  report.configurationValid = storage.isConfigured();
  if (!report.configurationValid) {
    throw new Error("Supabase storage configuration is incomplete. Check the server-side Production variables.");
  }

  // This read is deliberately non-mutating and never prints the identity data.
  const workforceState = await storage.get(WORKFORCE_KEY, null);
  report.workforceRecordPresent = Boolean(
    workforceState && typeof workforceState === "object"
  );
  report.workforceRecordShapeValid = Boolean(
    workforceState &&
    typeof workforceState === "object" &&
    workforceState.persons &&
    typeof workforceState.persons === "object" &&
    workforceState.agents &&
    typeof workforceState.agents === "object"
  );
  const workforcePersons = report.workforceRecordShapeValid
    ? Object.values(workforceState.persons)
    : [];
  report.workforceFounderCount = workforcePersons.filter(
    (person) => String(person?.role || "").toUpperCase() === "FOUNDER"
  ).length;

  // A founder bootstrap record is only a valid recovery source when the
  // primary workforce record is absent/empty, matching WorkforceManager.
  const bootstrapState = await storage.get("ade:workforce:founder-bootstrap:v1", null);
  const bootstrapClaim = bootstrapState?.state;
  const bootstrapPersons = bootstrapClaim?.persons && typeof bootstrapClaim.persons === "object"
    ? Object.values(bootstrapClaim.persons)
    : [];
  report.founderBootstrapAvailable = bootstrapPersons.filter(
    (person) => String(person?.role || "").toUpperCase() === "FOUNDER"
  ).length === 1;
  const primaryHasPersons = workforcePersons.length > 0;
  report.identityStateReady = report.workforceFounderCount === 1 ||
    (!primaryHasPersons && report.founderBootstrapAvailable);

  // Use a unique, isolated key; never overwrite any ADE-owned data.
  diagnosticKeyMayExist = true;
  await storage.set(markerKey, markerValue);
  const readBack = await storage.get(markerKey, null);
  if (
    !readBack ||
    readBack.probeId !== markerValue.probeId ||
    readBack.purpose !== markerValue.purpose
  ) {
    throw new Error("Supabase diagnostic write/read verification did not return the expected marker.");
  }

  await storage.delete(markerKey);
  diagnosticKeyMayExist = false;
  const afterDelete = await storage.get(markerKey, null);
  if (afterDelete !== null) {
    diagnosticKeyMayExist = true;
    throw new Error("Supabase diagnostic marker remained after deletion.");
  }
  report.temporaryWriteReadDelete = "PASS";
} catch (error) {
  report.error = safeError(error);
} finally {
  if (storage && diagnosticKeyMayExist) {
    try {
      await storage.delete(markerKey);
      const remaining = await storage.get(markerKey, null);
      report.cleanup = remaining === null ? "PASS" : "FAILED";
    } catch {
      report.cleanup = "FAILED — diagnostic key cleanup could not be confirmed";
    }
  } else if (storage) {
    report.cleanup = "PASS";
  }
}

report.ok = !report.error &&
  report.configurationValid &&
  report.projectMatch &&
  report.tableMatch &&
  report.identityStateReady &&
  report.temporaryWriteReadDelete === "PASS" &&
  report.cleanup === "PASS";

console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
