import test from "node:test";
import assert from "node:assert/strict";

import { FBSAdapter } from "../../src/trading/adapters/FBSAdapter.js";
import { IQOptionAdapter } from "../../src/trading/adapters/IQOptionAdapter.js";
import { ExpertOptionAdapter } from "../../src/trading/adapters/ExpertOptionAdapter.js";
import { PocketOptionAdapter } from "../../src/trading/adapters/PocketOptionAdapter.js";
import { Bet9jaAdapter } from "../../src/trading/adapters/Bet9jaAdapter.js";
import { BetKingAdapter } from "../../src/trading/adapters/BetKingAdapter.js";
import { BetPawaAdapter } from "../../src/trading/adapters/BetPawaAdapter.js";
import { SportyBetAdapter } from "../../src/trading/adapters/SportyBetAdapter.js";
import { ADAPTER_CLASSES } from "../../src/trading/adapters/index.js";
import { SEED_VENUES, VenueRegistry } from "../../src/trading/VenueRegistry.js";

const marker = Object.freeze({
  cookie: "ADE_TEST_COOKIE_VALUE_7f31",
  ssid: "ADE_TEST_SSID_VALUE_8a42",
  password: "ADE_TEST_PASSWORD_VALUE_9b53",
  token: "ADE_TEST_ACCESS_TOKEN_VALUE_ac64"
});

function providerAdapters() {
  return [
    new FBSAdapter({
      FBS_API_TOKEN: marker.token,
      FBS_MT5_LOGIN: "ADE_TEST_LOGIN",
      FBS_MT5_PASSWORD: marker.password
    }),
    new IQOptionAdapter({
      IQ_OPTION_SSID: marker.ssid,
      IQ_OPTION_EMAIL: "operator@example.invalid",
      IQ_OPTION_PASSWORD: marker.password
    }),
    new ExpertOptionAdapter({
      EXPERT_OPTION_TOKEN: marker.token,
      EXPERT_OPTION_EMAIL: "operator@example.invalid",
      EXPERT_OPTION_PASSWORD: marker.password
    }),
    new PocketOptionAdapter({ POCKET_OPTION_SSID: marker.ssid })
  ];
}

function assertNoSecretValues(value, context) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  for (const secret of Object.values(marker)) {
    assert.equal(
      serialized.includes(secret),
      false,
      `${context} exposed a provider secret value`
    );
  }
}

test("FBS, IQ Option, ExpertOption and Pocket Option status/error payloads redact credential material", () => {
  for (const adapter of providerAdapters()) {
    adapter.state.lastError = [
      "provider failure",
      `cookie=${marker.cookie}`,
      `ssid=${marker.ssid}`,
      `password=${marker.password}`,
      `token=${marker.token}`
    ].join(" ");

    const status = adapter.getStatus();
    assertNoSecretValues(status, `${adapter.providerId} getStatus()`);
    assertNoSecretValues(status.errorState, `${adapter.providerId} errorState`);
  }
});

test("provider state-change audit events never publish cookies, SSIDs, passwords or tokens", () => {
  for (const adapter of providerAdapters()) {
    const events = [];
    adapter.eventBus = {
      publish(topic, payload) {
        events.push({ topic, payload });
        return Promise.resolve({ success: true });
      }
    };

    adapter._setConnectionState(
      "ERROR",
      `authentication failed: cookie=${marker.cookie}; ssid=${marker.ssid}; password=${marker.password}; token=${marker.token}`
    );

    assert.equal(events.length, 1);
    assert.equal(events[0].topic, "MARKET_DATA_STATE_CHANGE");
    assertNoSecretValues(events[0].payload, `${adapter.providerId} audit event`);
  }
});

test("operator-configured provider metadata remains available without exposing secret values", () => {
  const [fbs, iq, expert, pocket] = providerAdapters();

  assert.equal(fbs.loadCredentials().FBS_MT5_LOGIN, "ADE_TEST_LOGIN");
  assert.equal(fbs.loadCredentials().FBS_MT5_PASSWORD, marker.password);
  assert.equal(iq.loadCredentials().IQ_OPTION_SSID, marker.ssid);
  assert.equal(iq.loadCredentials().IQ_OPTION_PASSWORD, marker.password);
  assert.equal(expert.loadCredentials().EXPERT_OPTION_TOKEN, marker.token);
  assert.equal(expert.loadCredentials().EXPERT_OPTION_PASSWORD, marker.password);
  assert.equal(pocket.loadCredentials().POCKET_OPTION_SSID, marker.ssid);

  for (const adapter of [fbs, iq, expert, pocket]) {
    const status = adapter.getStatus();
    assertNoSecretValues(status, `${adapter.providerId} status metadata`);
    assert.equal(status.configKeys.some((key) => /token|password|ssid|login/i.test(key)), false);
  }
});

test("FBS, IQ Option, ExpertOption and Pocket Option never transmit live orders", async () => {
  const cases = [
    {
      adapter: new FBSAdapter({ FBS_API_TOKEN: marker.token }),
      expectedMode: "LIVE_IF_APPROVED"
    },
    {
      adapter: new IQOptionAdapter({ IQ_OPTION_SSID: marker.ssid }),
      expectedMode: "LIVE_IF_APPROVED"
    },
    {
      adapter: new ExpertOptionAdapter({ EXPERT_OPTION_TOKEN: marker.token }),
      expectedMode: "PAPER"
    },
    {
      adapter: new PocketOptionAdapter({ POCKET_OPTION_SSID: marker.ssid }),
      expectedMode: null
    }
  ];

  for (const { adapter, expectedMode } of cases) {
    const result = await adapter.executeOrder({
      symbol: "EURUSD",
      side: "BUY",
      amount: 1
    });
    assert.equal(result.success, false, `${adapter.providerId} must not claim order success`);
    assert.notEqual(result.executed, true, `${adapter.providerId} must not report live transmission`);
    if (expectedMode) assert.equal(result.mode, expectedMode);
  }
});

test("Deriv is a venue-catalogue entry only and has no concrete registered adapter", () => {
  const registry = new VenueRegistry();
  const deriv = registry.get("deriv");

  assert.ok(deriv, "Deriv should remain discoverable in the venue catalogue");
  assert.equal(deriv.status, "NOT_CONFIGURED");
  assert.equal(ADAPTER_CLASSES.deriv, undefined);
  assert.equal(registry.liveEligibility("deriv").eligible, false);
  assert.equal(registry.liveEligibility("deriv").mode, "PAPER_ONLY");
});

test("bookmaker adapters remain data-only and return NOT_SUPPORTED for execution", async () => {
  for (const Adapter of [Bet9jaAdapter, BetKingAdapter, BetPawaAdapter, SportyBetAdapter]) {
    const adapter = new Adapter({});
    assert.deepEqual(adapter.capabilities.execution, []);

    const result = await adapter.executeOrder({
      fixtureId: "ADE-TEST-FIXTURE",
      selection: "HOME"
    });

    assert.equal(result.success, false);
    assert.equal(result.mode, "NOT_SUPPORTED");
  }
});

test("venue catalogue accurately describes retained operator-configured browser session fallbacks", () => {
  const fbs = new FBSAdapter({});
  const iq = new IQOptionAdapter({});
  const expert = new ExpertOptionAdapter({});

  assert.match(SEED_VENUES.find((venue) => venue.id === "fbs").note, /web-terminal session fallback/i);
  assert.match(SEED_VENUES.find((venue) => venue.id === "iq-option").note, /browser fallback/i);
  assert.match(SEED_VENUES.find((venue) => venue.id === "expert-option").note, /explicit operator-consented browser-session token fallback/i);

  assert.equal(typeof fbs._authenticateWebTerminal, "function");
  assert.equal(typeof iq._extractSSIDViaBrowser, "function");
  assert.equal(typeof expert._extractTokenViaBrowser, "function");
  assert.ok(SEED_VENUES.find((venue) => venue.id === "iq-option").authMethods.includes("OPERATOR_CONFIGURED_BROWSER_SESSION"));
  assert.ok(SEED_VENUES.find((venue) => venue.id === "expert-option").authMethods.includes("OPERATOR_CONFIGURED_BROWSER_SESSION"));
});
