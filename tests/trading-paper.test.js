import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { app, kernelReady } from "../src/app.js";
import IdentityOnboarding from "../src/kernel/IdentityOnboarding.js";
import { FounderSignalEngine } from "../src/trading/FounderSignalEngine.js";
import { BrokerComparisonStore } from "../src/trading/BrokerComparisonStore.js";

// Paper-mode trading: deterministic analytics on supplied candles only.
// No live broker, no invented prices, no fake fills.

function candles(n, start, step, spread = 0.001) {
  const out = [];
  let p = start;
  const base = Date.now() - n * 60000;
  for (let i = 0; i < n; i += 1) {
    const o = p;
    const c = p + step;
    out.push({ t: base + i * 60000, o, h: Math.max(o, c) + spread, l: Math.min(o, c) - spread, c });
    p = c;
  }
  return out;
}

const FRESH = Date.now();

test("forex: trending candles produce structured plan with SL/TPs", () => {
  const eng = new FounderSignalEngine({});
  const r = eng.analyzeForex({ instrument: "EURUSD", candles: candles(60, 1.08, 0.0004), now: FRESH });
  assert.ok(["CONFIRMED", "SETUP", "PRE-ALERT", "WATCH"].includes(r.state), `unexpected ${r.state}`);
  if (r.direction) {
    assert.ok(r.entry > 0 && r.stopLoss > 0 && r.tp1 > 0 && r.tp2 > 0 && r.tp3 > 0);
    assert.ok(r.invalidation && r.trailing);
    assert.ok(r.evidence.dataWarning.includes("caller-supplied"));
  }
});

test("forex: flat candles produce WATCH or NO_TRADE, never fake CONFIRMED riches", () => {
  const eng = new FounderSignalEngine({});
  const flat = candles(60, 1.08, 0).map((c) => ({ ...c, h: c.o + 0.00001, l: c.o - 0.00001 }));
  const r = eng.analyzeForex({ instrument: "EURUSD", candles: flat, now: FRESH });
  assert.ok(["WATCH", "NO_TRADE", "SETUP", "PRE-ALERT"].includes(r.state));
});

test("forex: stale candles produce NO_TRADE STALE_DATA", () => {
  const eng = new FounderSignalEngine({});
  const old = candles(30, 1.08, 0.0002).map((c, i, a) => (i === a.length - 1 ? { ...c, t: Date.now() - 3600000 } : c));
  const r = eng.analyzeForex({ instrument: "EURUSD", candles: old, now: Date.now() });
  assert.equal(r.state, "NO_TRADE");
  assert.ok(r.reason.includes("STALE"));
});

test("forex: too few or invalid candles rejected", () => {
  const eng = new FounderSignalEngine({});
  assert.equal(eng.analyzeForex({ instrument: "X", candles: [] }).state, "NO_TRADE");
  assert.equal(eng.analyzeForex({ instrument: "", candles: candles(30, 1, 1) }).state, "NO_TRADE");
  assert.equal(eng.analyzeForex({ instrument: "X", candles: [{ o: 1 }] }).state, "NO_TRADE");
});

test("binary: regular and OTC both analyze with honest expiry labels", () => {
  const eng = new FounderSignalEngine({});
  // sharp drop then bounce: mean-reversion CALL setup for regular threshold
  const cs = candles(40, 1.1, -0.0008);
  for (const mt of ["REGULAR", "OTC"]) {
    const r = eng.analyzeBinary({ pair: "EURUSD", marketType: mt, candles: cs, timeframe: "M5", now: FRESH });
    assert.ok(["WATCH", "PRE-ALERT", "CONFIRMED_CALL", "CONFIRMED_PUT", "NO_TRADE"].includes(r.state), mt + ":" + r.state);
    if (r.expiry) {
      assert.equal(r.expiry.label, "ESTIMATED EXPIRY");
      assert.ok(r.expiry.note.includes("broker"));
    }
  }
});

test("risk: rejects over-limit, allows paper, duplicate suppressed, close works", () => {
  const eng = new FounderSignalEngine({ config: { maxRiskPerTrade: 2, consecutiveLossLimit: 1 } });
  const sig = { instrument: "EURUSD", market: "FOREX", state: "CONFIRMED", direction: "LONG", entry: 1.08, stopLoss: 1.07, tp1: 1.095, tp2: 1.105, tp3: 1.12, riskAmount: 50, confidence: 0.7 };
  assert.ok(!eng.authorizePaper({ riskAmount: 5000 }).ok, "over-limit risk rejected");
  const rec = eng.executePaper({ signal: sig, riskAmount: 50, actor: "t" });
  assert.equal(rec.executionState, "FILLED");
  assert.equal(rec.executionMode, "PAPER");
  assert.throws(() => eng.executePaper({ signal: sig, riskAmount: 50, actor: "t" }), /DUPLICATE_SUPPRESSED/);
  assert.throws(() => eng.executePaper({ signal: { ...sig, state: "WATCH" }, riskAmount: 1 }), /SIGNAL_NOT_CONFIRMED/);
  const closed = eng.closePaper({ id: rec.id, outcome: "MANUAL", pnl: -10 });
  assert.equal(closed.result.pnl, -10);
  assert.throws(() => eng.closePaper({ id: rec.id }), /PAPER_ALREADY_CLOSED/);
});

test("risk: emergency stop blocks paper", () => {
  const eng = new FounderSignalEngine({});
  eng.setEmergencyStop(true);
  assert.ok(!eng.authorizePaper({ riskAmount: 10 }).ok);
  eng.setEmergencyStop(false);
  assert.ok(eng.authorizePaper({ riskAmount: 10 }).ok);
});

test("live: always BROKER_NOT_CONFIGURED", () => {
  const eng = new FounderSignalEngine({});
  assert.throws(() => eng.executeLive(), /BROKER_NOT_CONFIGURED/);
});

test("handoff store: durable approval record never becomes an order or delivery", () => {
  const sections = new Map();
  const store = {
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => { sections.set(name, value); }
  };
  const comparisons = new BrokerComparisonStore({ store });
  const rec = comparisons.recordHandoff({
    tenantId: "tenant-a",
    userId: "trade-test",
    signal: { instrument: "EURUSD", direction: "LONG", state: "CONFIRMED", confidence: 0.72, fingerprint: "fp-1" },
    mode: "LIVE",
    classification: "HANDOFF_CONFIRMED",
    liveEligible: true,
    connectionId: "conn-1"
  });
  assert.equal(rec.executionState, "NOT_SENT");
  assert.equal(rec.deliveryState, "NOT_SENT");
  assert.equal(rec.exchange, "NONE");
  assert.equal(rec.liveEligible, true);
  assert.equal(rec.orderId, null);
  assert.equal(rec.classification, "HANDOFF_CONFIRMED");
  assert.equal(rec.venue, "fbs");
  assert.equal(rec.platform, "FBS_MT5");
  assert.equal(comparisons.listHandoffs({ tenantId: "tenant-a" }).length, 1);
  assert.equal(comparisons.listHandoffs({ tenantId: "tenant-b" }).length, 0);
  assert.throws(
    () => comparisons.recordHandoff({ userId: "trade-test", signal: { instrument: "EURUSD" }, mode: "ORDER" }),
    (e) => e.code === "HANDOFF_MODE_INVALID"
  );
});

let server = null;
let baseUrl = null;
const opToken = () =>
  IdentityOnboarding.getInstance().issueSession({ subject: "trade-test", tier: "COMMUNITY", level: 2, persona: "OPERATOR" }).token;

before(async () => {
  await kernelReady;
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
  // Deterministic isolation: reset only this suite's own trading state
  // (actor trade-test + its entitlement) so repeated runs start clean.
  // Pre-existing records for other actors/sections are never touched.
  await resetTradeTestState().catch(() => {});
});
after(async () => {
  // Teardown only this suite's own state; never deletes pre-existing data.
  await resetTradeTestState().catch(() => {});
  if (server) await new Promise((r) => server.close(r));
});

// Close any OPEN paper positions for actor trade-test and revoke its
// entitlement, using only existing server contracts (no file writes).
async function resetTradeTestState() {
  const op = opToken();
  const H = { Authorization: `Bearer ${op}` };
  const founderToken = IdentityOnboarding.getInstance().issueSession({ subject: "trade-teardown", tier: "ENTERPRISE", level: 3, persona: "FOUNDER", metadata: { pinVerified: true } }).token;
  const FH = { Authorization: `Bearer ${founderToken}` };
  try {
    const ledger = await (await fetch(`${baseUrl}/api/v1/trading/ledger?actor=trade-test`, { headers: H })).json().catch(() => null);
    const rows = (ledger && ledger.positions) || [];
    for (const p of rows) {
      if (p && p.executionState === "FILLED" && !p.closedAt) {
        await fetch(`${baseUrl}/api/v1/trading/paper/${encodeURIComponent(p.id)}/close`, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ outcome: "TEARDOWN" }) }).catch(() => null);
      }
    }
  } catch {}
  try {
    await fetch(`${baseUrl}/api/v1/admin/trading/entitlements/trade-test`, { method: "DELETE", headers: FH }).catch(() => null);
  } catch {}
}

test("trading routes: auth gating + paper lifecycle over HTTP", async () => {
  assert.equal((await fetch(`${baseUrl}/api/v1/trading/status`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/v1/trading/ledger`)).status, 401);
  const token = opToken();
  const founder = IdentityOnboarding.getInstance().issueSession({ subject: "trade-test-access", tier: "ENTERPRISE", level: 3, persona: "FOUNDER", metadata: { pinVerified: true } }).token;
  await fetch(baseUrl + "/api/v1/admin/trading/entitlements", { method: "POST", headers: { Authorization: "Bearer " + founder, "Content-Type": "application/json" }, body: JSON.stringify({ userId: "trade-test", trading: true }) });
  const H = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const st = await (await fetch(`${baseUrl}/api/v1/trading/status`, { headers: H })).json();
  assert.equal(st.trading.mode, "PAPER");
  assert.equal(st.trading.liveExecution, "BROKER_NOT_CONFIGURED");
  const body = { kind: "FOREX", instrument: "TUNIT", candles: candles(40, 1.08, 0.0003) };
  const an = await (await fetch(`${baseUrl}/api/v1/trading/analyze`, { method: "POST", headers: H, body: JSON.stringify(body) })).json();
  assert.ok(an.analysis && an.analysis.state);

  // The API, not the caller, owns Binary anti-manipulation enforcement.
  // Explicit client enforce:false must not downgrade the server safety gate.
  const binaryGuard = await fetch(`${baseUrl}/api/v1/trading/analyze`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      kind: "BINARY",
      pair: "EURUSD",
      timeframe: "M5",
      candles: candles(60, 1.08, 0.00002),
      defense: { enforce: false }
    })
  });
  assert.equal(binaryGuard.status, 200);
  const binaryGuardBody = await binaryGuard.json();
  assert.equal(binaryGuardBody.analysis.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(binaryGuardBody.analysis.manipulation, "INSUFFICIENT_PIP_EDGE");
  assert.equal(binaryGuardBody.signalGate.pass, false);
  const live = await fetch(`${baseUrl}/api/v1/trading/live`, { method: "POST", headers: H, body: "{}" });
  assert.equal(live.status, 503);
  assert.equal((await live.json()).error, "BROKER_NOT_CONFIGURED");
});

test("trading routes: FBS handoff persists an approval marker, never an order or execution", async () => {
  const token = opToken();
  const H = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const founderToken = IdentityOnboarding.getInstance().issueSession({ subject: "trade-handoff", tier: "ENTERPRISE", level: 3, persona: "FOUNDER", metadata: { pinVerified: true } }).token;
  const FH = { "Content-Type": "application/json", Authorization: `Bearer ${founderToken}` };
  try {
    const grant = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements`, { method: "POST", headers: FH, body: JSON.stringify({ userId: "trade-test", trading: true }) });
    assert.equal(grant.status, 201);
    const res = await fetch(`${baseUrl}/api/v1/trading/fbs/signal-handoff`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        signal: { instrument: "EURUSD", direction: "LONG", state: "CONFIRMED", confidence: 0.72 },
        confirmed: true
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.handoff.classification, "HANDOFF_APPROVAL_RECORDED");
    assert.match(body.handoff.executionCapability, /no order is transmitted/i);
    assert.equal(body.handoff.accepted, true);
    assert.equal(body.handoff.routed, true);
    assert.equal(body.handoff.submittedToTransport, false);
    assert.equal(body.handoff.externallyDelivered, false);
    assert.equal(body.handoff.executed, false);
    assert.equal(body.handoff.exchange, "NONE");
    assert.equal(body.handoff.deliveryState, "NOT_SENT");
    assert.equal(body.handoff.orderId, undefined);
    assert.match(body.handoff.handoffRecordId, /^hnd_/);
    assert.notEqual(body.handoff.connectionState, "CONNECTED");
    assert.doesNotMatch(body.handoff.note, /signal delivered|order routed/i);
  } finally {
    await fetch(`${baseUrl}/api/v1/admin/trading/entitlements/trade-test`, { method: "DELETE", headers: FH }).catch(() => null);
  }
});

test("trading routes: SignalQualityGate enforced server-side on paper execution", async () => {
  const token = opToken();
  const H = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const founderToken = IdentityOnboarding.getInstance().issueSession({ subject: "trade-founder", tier: "ENTERPRISE", level: 3, persona: "FOUNDER", metadata: { pinVerified: true } }).token;
  const FH = { "Content-Type": "application/json", Authorization: `Bearer ${founderToken}` };
  const paper = (payload) => fetch(`${baseUrl}/api/v1/trading/paper`, { method: "POST", headers: H, body: JSON.stringify(payload) });
  const good = { instrument: "GATEOK", market: "FOREX", state: "CONFIRMED", direction: "LONG", entry: 1.0811, stopLoss: 1.07, tp1: 1.095, confidence: 0.9 };
  // Unentitled subject is blocked fail-closed (NOT_ENTITLED) before any fill.
  const denied = await paper({ signal: { ...good, instrument: "GATEDENY" }, riskAmount: 10 });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, "NOT_ENTITLED");
  // Founder grants the trading entitlement to the operator subject.
  const grant = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements`, { method: "POST", headers: FH, body: JSON.stringify({ userId: "trade-test", trading: true }) });
  assert.equal(grant.status, 201);
  // Below-threshold quality is blocked fail-closed with a gate verdict.
  const blocked = await paper({ signal: { ...good, instrument: "GATELOW" }, riskAmount: 10, minConfidence: 0.95 });
  assert.equal(blocked.status, 422);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.error, "QUALITY_THRESHOLD_BLOCKED");
  assert.equal(blockedBody.gate.pass, false);
  // Manipulated feed is blocked even at high nominal confidence.
  const manip = await paper({ signal: { ...good, instrument: "GATEMANIP", state: "REJECTED_BROKER_MANIPULATION", manipulationFlag: true }, riskAmount: 10 });
  assert.equal(manip.status, 422);
  assert.equal((await manip.json()).error, "QUALITY_THRESHOLD_BLOCKED");
  // Passing signal executes and carries the gate verdict alongside.
  const ok = await paper({ signal: good, riskAmount: 10 });
  assert.equal(ok.status, 201);
  const okBody = await ok.json();
  assert.equal(okBody.position.executionMode, "PAPER");
  assert.equal(okBody.signalGate.pass, true);
});

test("trading routes: granular FOREX/BINARY/GAMING combos are Founder-granted and revocable", async () => {
  const op = opToken();
  const H2 = { "Content-Type": "application/json", Authorization: `Bearer ${op}` };
  const founderToken = IdentityOnboarding.getInstance().issueSession({ subject: "trade-combo", tier: "ENTERPRISE", level: 3, persona: "FOUNDER", metadata: { pinVerified: true } }).token;
  const FH = { "Content-Type": "application/json", Authorization: `Bearer ${founderToken}` };
  // L2 cannot grant: Founder L3 only.
  const denied = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements`, { method: "POST", headers: H2, body: JSON.stringify({ userId: "combo-user", capabilities: { FOREX: true } }) });
  assert.equal(denied.status, 403);
  // FOREX ONLY combo: binary and gaming stay denied server-side.
  const grant = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements`, { method: "POST", headers: FH, body: JSON.stringify({ userId: "combo-user", trading: false, gaming: false, capabilities: { FOREX: true } }) });
  assert.equal(grant.status, 201);
  const granted = (await grant.json()).entitlement;
  assert.equal(granted.capabilities.FOREX, true);
  assert.equal(granted.capabilities.BINARY_REGULAR, false);
  assert.equal(granted.capabilities.GAMING, false);
  // Revoke removes the record entirely (L3 only).
  const delDenied = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements/combo-user`, { method: "DELETE", headers: H2 });
  assert.equal(delDenied.status, 403);
  const del = await fetch(`${baseUrl}/api/v1/admin/trading/entitlements/combo-user`, { method: "DELETE", headers: FH });
  assert.equal(del.status, 200);
  assert.equal((await del.json()).revoked, true);
});
