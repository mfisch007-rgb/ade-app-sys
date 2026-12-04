import test from "node:test";
import assert from "node:assert/strict";
import { PocketOptionAdapter } from "../../src/trading/adapters/PocketOptionAdapter.js";

test("Pocket Option adapter never fabricates candles when no provider feed data arrives", async () => {
  const adapter = new PocketOptionAdapter();
  await assert.rejects(
    adapter._doFetchCandles("EURUSD", "M1", 20),
    /POCKET_OPTION_CANDLES_UNAVAILABLE/
  );
});

test("Pocket Option adapter never substitutes hard-coded sample quotes", async () => {
  const adapter = new PocketOptionAdapter();
  await assert.rejects(
    adapter._doFetchQuotes(["EURUSD"]),
    /POCKET_OPTION_QUOTES_UNAVAILABLE/
  );
});

test("Pocket Option adapter does not extract browser sessions or claim live execution from an SSID", () => {
  const adapter = new PocketOptionAdapter({ POCKET_OPTION_SSID: "operator-supplied-test-value" });
  assert.equal(typeof adapter._extractSSIDViaBrowser, "undefined");
  assert.equal(adapter.liveEligibility().eligible, false);
});
