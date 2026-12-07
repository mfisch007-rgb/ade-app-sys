import { test } from "node:test";
import assert from "node:assert/strict";
import { FounderSignalEngine } from "../src/trading/FounderSignalEngine.js";
import { SignalQualityGate } from "../src/trading/SignalQualityGate.js";

// Evidence-based safety regression tests.
// These cover the fail-closed contract for binary manipulation evidence and
// the Forex execution-evidence gate. They never invent prices or thresholds:
// every check is exercised with explicit caller-supplied evidence/limits.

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

function ticksAround(cutoffAt, price, { step = 2000, span = 14000 } = {}) {
  const out = [];
  for (let t = cutoffAt - span; t <= cutoffAt; t += step) out.push({ t, price });
  return out;
}

const FRESH = Date.now();

function binaryArgs(overrides = {}) {
  const cs = candles(60, 1.08, 0.0004); // ~20 pips momentum: pip edge passes
  const px = cs[cs.length - 1].c;
  const entryCutoff = FRESH + 2 * 60 * 1000;
  const expiryCutoff = FRESH + 5 * 60 * 1000;
  return {
    cs,
    px,
    entryCutoff,
    expiryCutoff,
    base: {
      pair: "EURUSD",
      candles: cs,
      timeframe: "M5",
      now: FRESH,
      brokerTicks: [...ticksAround(entryCutoff, px), ...ticksAround(expiryCutoff, px)],
      spotPrice: px,
      entryCutoffAt: entryCutoff,
      expiryAt: expiryCutoff
    },
    ...overrides
  };
}

// ── Binary: missing / malformed / stale / misaligned / valid ────────────────

test("binary evidence: missing broker ticks + missing spot feed fails closed", () => {
  const eng = new FounderSignalEngine({});
  const { cs } = binaryArgs();
  const r = eng.analyzeBinary({ pair: "EURUSD", candles: cs, timeframe: "M5", now: FRESH, defense: { enforce: true } });
  assert.equal(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.manipulation, "BROKER_TICK_EVIDENCE_MISSING");
  assert.equal(r.executionEligible, false);
  assert.equal(r.defense.tickLatency.passed, false);
  assert.equal(r.defense.feedValidation.passed, false);
  assert.equal(r.defense.feedValidation.state, "UNVALIDATED");
});

test("binary evidence: broker ticks present but spot feed missing fails closed", () => {
  const eng = new FounderSignalEngine({});
  const { base } = binaryArgs();
  const r = eng.analyzeBinary({ ...base, spotPrice: undefined, defense: { enforce: true } });
  assert.equal(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.manipulation, "SPOT_FEED_EVIDENCE_MISSING");
  assert.equal(r.executionEligible, false);
});

test("binary evidence: malformed broker ticks fail closed", () => {
  const eng = new FounderSignalEngine({});
  const { base } = binaryArgs();
  const r = eng.analyzeBinary({ ...base, brokerTicks: [{ t: "not-a-time", price: "not-a-price" }], defense: { enforce: true } });
  assert.equal(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.manipulation, "BROKER_TICK_STALL");
  assert.match(String(r.defense.tickLatency.detail), /TICKS_INVALID/);
  assert.equal(r.executionEligible, false);
});

test("binary evidence: stale independent spot candle fails closed", () => {
  const eng = new FounderSignalEngine({});
  const { base, cs } = binaryArgs();
  const staleSpot = cs.map((c, i, a) => (i === a.length - 1 ? { ...c, t: FRESH - 60 * 60 * 1000 } : { ...c }));
  const r = eng.analyzeBinary({ ...base, spotPrice: undefined, spotCandles: staleSpot, defense: { enforce: true } });
  assert.equal(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.defense.feedValidation.state, "STALE_FEED");
  assert.match(String(r.rationale), /SPOT_FEED_STALE/);
  assert.equal(r.executionEligible, false);
});

test("binary evidence: misaligned independent spot ticks fail closed", () => {
  const eng = new FounderSignalEngine({});
  const { base, px } = binaryArgs();
  // Spot ticks far in the past: no time-aligned pairs with broker ticks.
  const misaligned = [
    { t: FRESH - 10 * 60 * 1000, price: px },
    { t: FRESH - 9 * 60 * 1000, price: px },
    { t: FRESH - 8 * 60 * 1000, price: px }
  ];
  const r = eng.analyzeBinary({ ...base, spotPrice: undefined, spotTicks: misaligned, defense: { enforce: true } });
  assert.equal(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.defense.feedValidation.state, "MISALIGNED_FEED");
  assert.match(String(r.rationale), /SPOT_FEED_MISALIGNED/);
  assert.equal(r.executionEligible, false);
});

test("binary evidence: valid tick + spot evidence certifies the defense", () => {
  const eng = new FounderSignalEngine({});
  const { base } = binaryArgs();
  const r = eng.analyzeBinary({ ...base, defense: { enforce: true } });
  assert.equal(r.defense.passed, true);
  assert.equal(r.defense.tickLatency.evaluated, true);
  assert.equal(r.defense.tickLatency.passed, true);
  assert.equal(r.defense.feedValidation.evaluated, true);
  assert.equal(r.defense.feedValidation.passed, true);
  assert.equal(r.defense.feedValidation.state, "FEED_OK");
  assert.notEqual(r.state, "REJECTED_BROKER_MANIPULATION");
  assert.equal(r.executionEligible, r.direction ? true : false);
});

test("binary evidence: non-certified signal is not execution eligible", () => {
  const eng = new FounderSignalEngine({});
  const cs = candles(60, 1.08, 0.0004);
  const r = eng.analyzeBinary({ pair: "EURUSD", candles: cs, timeframe: "M5", now: FRESH });
  assert.equal(r.executionEligible, false);
  assert.equal(r.defense.tickLatency.evaluated, false);
  assert.equal(r.defense.feedValidation.evaluated, false);
});

test("signal gate: blocks binary signal without certified manipulation evidence", () => {
  const gate = new SignalQualityGate({});
  const uncertified = {
    market: "BINARY", state: "CONFIRMED_CALL", direction: "CALL", confidence: 0.9,
    defense: { passed: true, feedValidation: { evaluated: false, passed: true, state: "UNVALIDATED" }, tickLatency: { evaluated: false, passed: true } }
  };
  const blocked = gate.gate(uncertified, { minConfidence: 0.6 });
  assert.equal(blocked.pass, false);
  assert.match(blocked.reason, /MANDATORY_EVIDENCE_MISSING/);
});

test("signal gate: passes binary signal with certified evidence", () => {
  const gate = new SignalQualityGate({});
  const certified = {
    market: "BINARY", state: "CONFIRMED_CALL", direction: "CALL", confidence: 0.9,
    defense: { passed: true, feedValidation: { evaluated: true, passed: true, state: "FEED_OK" }, tickLatency: { evaluated: true, passed: true } }
  };
  const res = gate.gate(certified, { minConfidence: 0.6 });
  assert.equal(res.pass, true);
});

// ── Forex: evidence-based execution gate ────────────────────────────────────

function forexBase(overrides = {}) {
  const cs = candles(60, 1.08, 0.0004);
  const px = cs[cs.length - 1].c;
  const entryCutoff = FRESH + 2 * 60 * 1000;
  return {
    cs,
    px,
    entryCutoff,
    base: {
      instrument: "EURUSD",
      candles: cs,
      now: FRESH,
      spreadPips: 0.6,
      maxSpreadPips: 1.5,
      slippagePips: 0.2,
      maxSlippagePips: 0.5,
      requote: false,
      brokerTicks: ticksAround(entryCutoff, px),
      spotPrice: px,
      maxFeedDeviationPips: 1.0,
      entryCutoffAt: entryCutoff
    },
    ...overrides
  };
}

test("forex evidence: missing mandatory evidence is NOT_EXECUTION_ELIGIBLE", () => {
  const eng = new FounderSignalEngine({});
  const cs = candles(60, 1.08, 0.0004);
  const r = eng.analyzeForex({ instrument: "EURUSD", candles: cs, now: FRESH });
  assert.equal(r.executionEligible, false);
  assert.equal(r.executionEvidence.status, "NOT_EXECUTION_ELIGIBLE");
  assert.ok(r.executionEvidence.missing.includes("spreadPips"));
  assert.ok(r.executionEvidence.missing.includes("brokerTicks"));
  assert.ok(r.executionEvidence.missing.includes("spotFeed"));
});

test("forex evidence: caller-supplied limits are never invented", () => {
  const eng = new FounderSignalEngine({});
  const cs = candles(60, 1.08, 0.0004);
  const px = cs[cs.length - 1].c;
  const r = eng.analyzeForex({
    instrument: "EURUSD", candles: cs, now: FRESH,
    spreadPips: 0.5, slippagePips: 0.1, requote: false, spotPrice: px
  });
  assert.equal(r.executionEligible, false);
  assert.ok(r.executionEvidence.missing.includes("maxSpreadPips"));
  assert.ok(r.executionEvidence.missing.includes("maxSlippagePips"));
  assert.ok(r.executionEvidence.missing.includes("maxFeedDeviationPips"));
});

test("forex evidence: complete valid evidence is EXECUTION_ELIGIBLE", () => {
  const eng = new FounderSignalEngine({});
  const { base } = forexBase();
  const r = eng.analyzeForex(base);
  assert.equal(r.executionEvidence.executionEligible, true);
  assert.equal(r.executionEvidence.status, "EXECUTION_ELIGIBLE");
  assert.equal(r.executionEligible, true);
});

test("forex evidence: too-wide spread forces NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base } = forexBase();
  const r = eng.analyzeForex({ ...base, spreadPips: 3.0 });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /FOREX_EVIDENCE_BLOCKED/);
  assert.match(String(r.reason), /SPREAD_TOO_WIDE/);
  assert.equal(r.executionEligible, false);
});

test("forex evidence: excessive slippage forces NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base } = forexBase();
  const r = eng.analyzeForex({ ...base, slippagePips: 2.0 });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /SLIPPAGE_TOO_HIGH/);
});

test("forex evidence: requote forces NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base } = forexBase();
  const r = eng.analyzeForex({ ...base, requote: true });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /REQUOTE_DETECTED/);
});

test("forex evidence: tick stall near entry cutoff forces NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base, px } = forexBase();
  const staleTicks = [{ t: FRESH - 10 * 60 * 1000, price: px }, { t: FRESH - 9 * 60 * 1000, price: px }];
  const r = eng.analyzeForex({ ...base, brokerTicks: staleTicks });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /BROKER_TICK_STALL/);
});

test("forex evidence: malformed broker ticks force NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base } = forexBase();
  const r = eng.analyzeForex({ ...base, brokerTicks: [{ t: "x", price: "y" }] });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /BROKER_TICK_EVIDENCE_INVALID/);
});

test("forex evidence: misaligned independent spot ticks force NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base, px } = forexBase();
  const misaligned = [
    { t: FRESH - 10 * 60 * 1000, price: px },
    { t: FRESH - 9 * 60 * 1000, price: px }
  ];
  const r = eng.analyzeForex({ ...base, spotPrice: null, spotTicks: misaligned });
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /FOREX_FEED_MISALIGNED/);
});

test("forex evidence: independent feed deviation forces NO_TRADE", () => {
  const eng = new FounderSignalEngine({});
  const { base, px } = forexBase();
  const r = eng.analyzeForex({ ...base, spotPrice: px + 0.0005 }); // 5 pips vs 1-pip limit
  assert.equal(r.state, "NO_TRADE");
  assert.match(String(r.reason), /MANIPULATED_FEED/);
});

test("forex evidence: paper execution path remains available (paper-only)", () => {
  const eng = new FounderSignalEngine({});
  const sig = {
    instrument: "EURUSD", market: "FOREX", state: "CONFIRMED", direction: "LONG",
    entry: 1.08, stopLoss: 1.07, tp1: 1.095, tp2: 1.105, tp3: 1.12, confidence: 0.7
  };
  const rec = eng.executePaper({ signal: sig, riskAmount: 10, actor: "evidence-test" });
  assert.equal(rec.executionMode, "PAPER");
  assert.equal(rec.executionState, "FILLED");
  assert.throws(() => eng.executePaper({ signal: sig, riskAmount: 10, actor: "evidence-test", executionMode: "LIVE" }), /BROKER_NOT_CONFIGURED/);
});
