import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const sourcePath = path.join(root, "src/components/AdeProcarterContainer.jsx");
const mirrorPath = path.join(root, "public/js/AdeProcarterContainer.jsx");
const appPath = path.join(root, "src/app.js");
const source = fs.readFileSync(sourcePath, "utf8");
const mirror = fs.readFileSync(mirrorPath, "utf8");
const app = fs.readFileSync(appPath, "utf8");

function extractParser(text) {
  const start = text.indexOf("function parseProcartaProcessRegister(");
  const end = text.indexOf("function generateEvidenceMaps(", start);
  assert.ok(start >= 0 && end > start, "process model parsers must exist before map generation");
  return text.slice(start, end);
}
function loadParsers(text) {
  return vm.runInNewContext("(() => {" + extractParser(text) + "; return { parseProcartaProcessRegister, parseProcartaMetrics, serializeProcartaProcessRegister }; })()");
}

test("browser component and canonical source share the same process/metrics parsers", () => {
  assert.equal(extractParser(source), extractParser(mirror));
});

test("structured process register retains department, owner, SLA, status, exception, controls and KPI", () => {
  const { parseProcartaProcessRegister } = loadParsers(source);
  const rows = parseProcartaProcessRegister([
    "Step | Department | Accountable role | Trigger | Input | Output | System | SLA | Cycle time | Wait time | Status | Exception | Control | KPI",
    "Approve requisition | Finance | Finance Manager | Request received | Requisition | Approval | ERP | 4 hours | 2 hours | 1 hour | Waiting | Budget code missing | Dual approval | Approval lead time",
    "Issue purchase order | Procurement | Procurement Officer | Approved request | Approval | PO | ERP | 1 day | 3 hours | 4 hours | Active | | Vendor check | PO turnaround"
  ].join("\n"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].department, "Finance");
  assert.equal(rows[0].owner, "Finance Manager");
  assert.equal(rows[0].sla, "4 hours");
  assert.equal(rows[0].status, "Waiting");
  assert.equal(rows[0].exception, "Budget code missing");
  assert.equal(rows[0].control, "Dual approval");
  assert.equal(rows[0].kpi, "Approval lead time");
  assert.equal(rows[1].department, "Procurement");
});


test("process register builder supports blank editable rows and serializes safely", () => {
  const { parseProcartaProcessRegister, serializeProcartaProcessRegister } = loadParsers(source);
  const blank = [{ step: "", department: "", owner: "", status: "Not measured" }];
  const serialized = serializeProcartaProcessRegister(blank);
  assert.equal(parseProcartaProcessRegister(serialized).length, 0);
  assert.equal(parseProcartaProcessRegister(serialized, true).length, 1);
  const roundTrip = parseProcartaProcessRegister(serializeProcartaProcessRegister([
    { step: "Approve | release", department: "Finance", owner: "Controller", status: "Waiting", exception: "Missing code" }
  ]));
  assert.equal(roundTrip[0].step, "Approve / release");
  assert.equal(roundTrip[0].department, "Finance");
});

test("performance metrics preserve their declared value, unit, period and evidence source", () => {
  const { parseProcartaMetrics } = loadParsers(source);
  const rows = parseProcartaMetrics([
    "Metric | Value | Unit | Period | Evidence source",
    "Order cycle | 3.5 | days | Last 30 days | ERP export"
  ].join("\n"));
  assert.deepEqual(JSON.parse(JSON.stringify(rows[0])), {
    id: "metric-0", metric: "Order cycle", value: "3.5", unit: "days",
    period: "Last 30 days", source: "ERP export"
  });
});

test("onboarding submits structured process, operating model, performance and multi-signatory evidence", () => {
  for (const key of ["processRegister", "processMetrics", "operatingUnits", "sitesLocations", "dailyVolume", "serviceTargets", "exceptionHandling", "controlPoints", "systemOwners", "authorityBasis", "signatureTypedName", "signatureDeclaration"]) {
    assert.ok(source.includes(key), "missing client intake field: " + key);
    assert.ok(mirror.includes(key), "missing browser intake field: " + key);
  }
  assert.match(source, /MAX 8/);
  assert.match(source, /PROCARTA-ONBOARDING-V6/);
  assert.match(source, /recordRetentionConsent/);
  assert.match(source, /serviceContactConsent/);
});

test("server validates signature attestation and required consent before case creation", () => {
  assert.ok(app.includes("slice(0, 8)"));
  assert.match(app, /PROCARTA_SIGNATURE_ATTESTATION_INVALID/);
  assert.match(app, /PROCARTA_REQUIRED_CONSENT_MISSING/);
  assert.match(app, /signatureTypedName/);
  assert.match(app, /declarationAccepted: true/);
});

test("full operational process evidence is retained and passed to canonical engines", () => {
  for (const key of ["processRegister", "processMetrics", "operatingModel", "serviceTargets", "exceptionHandling", "controlPoints", "systemOwners", "customerChannels"]) {
    assert.ok(app.includes(key), "server intake does not retain/pass " + key);
  }
  assert.ok(app.includes("caseManager.updateAsync(result.caseId, {") && app.includes("intakeContext"));
  assert.ok(app.includes("procartaEngine.execute({") && app.includes("processRegister: intakeContext.processRegister"));
});
