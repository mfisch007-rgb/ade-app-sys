import test from "node:test";
import assert from "node:assert/strict";
import { AviatorAnalyticsEngine } from "../../src/trading/AviatorAnalyticsEngine.js";
import { AviatorHistoryStore } from "../../src/trading/AviatorHistoryStore.js";

test("Aviator history preserves provider-supplied colour and flight timing metadata", () => {
  const store = new AviatorHistoryStore();
  const result = store.ingest([
    { multiplier: 1.45, t: Date.now(), roundId: "r-1", color: "pink", flightDurationMs: 2300 }
  ], { venue: "SPRIBE", source: "OPERATOR_FEED" });
  assert.equal(result.added, 1);
  const [round] = store.list({ limit: 10 });
  assert.equal(round.color, "PINK");
  assert.equal(round.flightDurationMs, 2300);
  assert.equal(store.getStatus().sourceVerification, "UNVERIFIED");
});

test("Aviator analytics reports observed colour frequencies and timing without inferring categories", () => {
  const engine = new AviatorAnalyticsEngine({ config: { minHistory: 30 } });
  const now = Date.now();
  const colors = ["PINK", "BLUE", "RED"];
  const history = Array.from({ length: 30 }, (_, i) => ({
    multiplier: 1.1 + (i % 10) * 0.35,
    t: now - (30 - i) * 2000,
    color: colors[i % colors.length],
    flightDurationMs: 1200 + i * 75
  }));
  const result = engine.analyze({ history, now });
  assert.equal(result.historyCount, 30);
  assert.equal(result.observedPatterns.colorFrequency.suppliedColorRounds, 30);
  assert.deepEqual(
    result.observedPatterns.colorFrequency.byColor.map((x) => [x.color, x.count]).sort(),
    [["BLUE", 10], ["PINK", 10], ["RED", 10]].sort()
  );
  assert.equal(result.observedPatterns.flightDuration.observedRounds, 30);
  assert.ok(result.observedPatterns.flightDuration.medianMs > 0);
  assert.equal(result.observedPatterns.colorFrequency.unlabelledRounds, 0);
  assert.match(result.observedPatterns.colorFrequency.note, /not a next-round prediction/);
});
