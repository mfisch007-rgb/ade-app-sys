import { test } from "node:test";
import assert from "node:assert/strict";
import { FBSAdapter } from "../src/trading/adapters/FBSAdapter.js";
import { Bet9jaAdapter } from "../src/trading/adapters/Bet9jaAdapter.js";
import { BetKingAdapter } from "../src/trading/adapters/BetKingAdapter.js";
import { ADAPTER_CLASSES } from "../src/trading/adapters/index.js";
import { VenueRegistry } from "../src/trading/VenueRegistry.js";
import { FounderSignalEngine } from "../src/trading/FounderSignalEngine.js";
import { SignalQualityGate } from "../src/trading/SignalQualityGate.js";

test("FBS remains paper/sandbox only and its adapter never transmits a live order", async () => {
  const unconfigured = new FBSAdapter({});
  assert.deepEqual(unconfigured.capabilities.execution, ["PAPER", "SANDBOX"]);
  const blocked = await unconfigured.executeOrder({ symbol: "EURUSD", side: "BUY", volume: 0.01 });
  assert.equal(blocked.success, false);
  assert.equal(blocked.mode, "PAPER");
  assert.equal(blocked.executed, undefined);

  const credentialed = new FBSAdapter({ FBS_API_TOKEN: "test-only-placeholder" });
  const notTransmitted = await credentialed.executeOrder({ symbol: "EURUSD", side: "BUY", volume: 0.01 });
  assert.equal(notTransmitted.success, false);
  assert.equal(notTransmitted.executed, false);
  assert.equal(notTransmitted.mode, "LIVE_IF_APPROVED");
  assert.match(notTransmitted.reason, /No live order transmitted/);
});

test("Deriv remains a venue-catalogue entry only, with no registered concrete adapter", () => {
  const registry = new VenueRegistry();
  const deriv = registry.get("deriv");
  assert.ok(deriv);
  assert.equal(deriv.status, "NOT_CONFIGURED");
  assert.equal(ADAPTER_CLASSES.deriv, undefined);
  assert.equal(registry.liveEligibility("deriv").eligible, false);
});

test("Bet9ja and BetKing retain data-only contracts and reject execution", async () => {
  for (const Adapter of [Bet9jaAdapter, BetKingAdapter]) {
    const adapter = new Adapter({});
    assert.deepEqual(adapter.capabilities.execution, []);
    const result = await adapter.executeOrder({ fixtureId: "test-fixture", selection: "home" });
    assert.equal(result.success, false);
    assert.equal(result.mode, "NOT_SUPPORTED");
    assert.match(result.reason, /does not support|no retail execution|not available|not implemented/i);
  }
});

test("paper balance 10,000 is fallback-only and is not a broker/demo account balance", () => {
  const engine = new FounderSignalEngine();
  assert.equal(engine.config.paperBalance, 10000);
  // This local fallback is only for paper calculations; it is not evidence
  // of broker connectivity, a demo account, funds, or a live account balance.
});

test("signal quality gates retain existing confidence and binary-evidence blockers", () => {
  const gate = new SignalQualityGate();
  const low = gate.gate({ state: "CONFIRMED", confidence: 0.59 }, { minConfidence: 0.6 });
  assert.equal(low.pass, false);
  assert.match(low.reason, /BELOW_THRESHOLD/);

  const binaryWithoutProof = gate.gate({
    state: "CONFIRMED_CALL", confidence: 0.9, market: "BINARY", defense: { passed: false }
  }, { minConfidence: 0.6 });
  assert.equal(binaryWithoutProof.pass, false);
  assert.match(binaryWithoutProof.reason, /MANDATORY_EVIDENCE_MISSING/);
});

test("full-auto without a verified venue remains PAPER_AUTO and still requires a positive target", () => {
  const registry = new VenueRegistry();
  const engine = new FounderSignalEngine();
  const gate = new SignalQualityGate({ venueRegistry: registry, signalEngine: engine });
  const missingTarget = gate.autoMode({ targetAmount: 0 });
  assert.equal(missingTarget.allowed, false);
  assert.equal(missingTarget.mode, "MANUAL_ONLY");

  const paper = gate.autoMode({ targetAmount: 250, venueId: "deriv" });
  assert.equal(paper.allowed, true);
  assert.equal(paper.mode, "PAPER_AUTO");
  assert.equal(paper.venue, "deriv");
});
