import test from "node:test";
import assert from "node:assert/strict";
import { FBSAdapter } from "../../src/trading/adapters/FBSAdapter.js";

test("FBS candles fail closed when no authenticated official feed exists", async () => {
  const adapter = new FBSAdapter();
  adapter.config.FBS_API_TOKEN = undefined;
  adapter._apiBase = null;
  await assert.rejects(
    adapter._doFetchCandles("EURUSD", "M1", 20),
    /FBS_MARKET_DATA_NOT_CONFIGURED/
  );
});

test("FBS quotes never substitute hard-coded sample prices", async () => {
  const adapter = new FBSAdapter();
  await assert.rejects(
    adapter._doFetchQuotes(["EURUSD"]),
    /FBS_QUOTES_UNAVAILABLE/
  );
});

test("FBS account never returns a fabricated default balance", async () => {
  const adapter = new FBSAdapter();
  adapter.config.FBS_API_TOKEN = undefined;
  adapter._apiBase = null;
  await assert.rejects(
    adapter.fetchAccount(),
    /FBS_ACCOUNT_NOT_CONNECTED/
  );
});
