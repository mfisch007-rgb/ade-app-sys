import { test } from "node:test";
import assert from "node:assert/strict";
import { WhatsAppNumberRegistry } from "../src/ingestion/WhatsAppNumberRegistry.js";
import { AwbuliTransportRegistry } from "../src/awbuli/AwbuliTransportRegistry.js";
import { AwbuliMessagingService } from "../src/awbuli/AwbuliMessagingService.js";
import { WhatsAppSessionService } from "../src/awbuli/WhatsAppSessionService.js";

const LINKED_NUMBER = "+2348011111111";

function memoryStore() {
  const sections = new Map();
  return {
    sections,
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => { sections.set(name, value); }
  };
}

function fakeAdapter({ linked = false, inboundText = null, outboundAck = "DELIVERED" } = {}) {
  const adapter = {
    state: { linked },
    sends: [],
    calls: [],
    async startPairing({ method, phoneNumber }) {
      this.calls.push(["startPairing", method, phoneNumber]);
      return {
        started: true,
        pairingRef: "pair-ref-1",
        code: method === "PHONE_NUMBER" ? "AB-1234-CD" : null,
        qr: method === "QR" ? "data:image/png;base64,AAAA" : null
      };
    },
    async confirmPairing() {
      this.calls.push(["confirmPairing"]);
      this.state.linked = true;
      return { linked: true, number: LINKED_NUMBER, sessionRef: "session-ref-1", deviceRef: "device-ref-1" };
    },
    async getSession() {
      this.calls.push(["getSession"]);
      return this.state.linked
        ? { linked: true, number: LINKED_NUMBER, sessionRef: "session-ref-1", deviceRef: "device-ref-1" }
        : { linked: false };
    },
    async verifyInboundTest({ correlationId }) {
      this.calls.push(["verifyInboundTest", correlationId]);
      return {
        verified: true,
        messageId: "wamid-inbound-1",
        text: inboundText || `START ${correlationId}`,
        from: "+2348099999999",
        to: LINKED_NUMBER,
        senderName: "Test Sender"
      };
    },
    async sendText(input) {
      this.calls.push(["sendText", input.purpose || "BUSINESS_MESSAGE"]);
      this.sends.push(input);
      return {
        providerMessageId: `wamid-out-${this.sends.length}`,
        ack: { state: outboundAck, at: new Date().toISOString() }
      };
    },
    async reconnect() {
      this.calls.push(["reconnect"]);
      this.state.linked = true;
      return { linked: true, number: LINKED_NUMBER, sessionRef: "session-ref-1", deviceRef: "device-ref-1" };
    },
    async disconnect() {
      this.calls.push(["disconnect"]);
      this.state.linked = false;
      return { disconnected: true };
    },
    async health() {
      this.calls.push(["health"]);
      return { linked: this.state.linked, state: this.state.linked ? "CONNECTED" : "DISCONNECTED" };
    }
  };
  return adapter;
}

function setup({ adapter = null, gateState = "ENABLED", outboundAck = "DELIVERED", inboundText = null } = {}) {
  const activeAdapter = adapter || fakeAdapter({ outboundAck, inboundText });
  const store = memoryStore();
  const numbers = new WhatsAppNumberRegistry({ store });
  const transports = new AwbuliTransportRegistry();
  const pipelineCalls = [];
  const messaging = new AwbuliMessagingService({
    numberRegistry: numbers,
    transports,
    pipeline: {
      run: async (args) => {
        pipelineCalls.push(args);
        return { eventId: `evt-${pipelineCalls.length}`, caseId: `case-${pipelineCalls.length}` };
      }
    },
    store
  });
  const published = [];
  const hidden = [];
  const publisher = {
    publish: async (input) => { published.push(input); return true; },
    hide: async (input) => { hidden.push(input); return true; }
  };
  let enabled = gateState;
  const providerGate = { get: () => ({ state: enabled }) };
  const sessions = new WhatsAppSessionService({
    store,
    numberRegistry: numbers,
    transports,
    messaging,
    adapter: activeAdapter,
    publisher,
    providerGate,
    entitlements: { check: async () => ({ allowed: true, source: "TEST" }) }
  });
  const added = numbers.addNumber({ number: LINKED_NUMBER, tenantScope: "default", label: "Test line" });
  numbers.verifyNumber(added.id, { evidenceRef: "test", actor: "tester" });
  return {
    store, numbers, transports, messaging, pipelineCalls, published, hidden,
    sessions, adapter: activeAdapter, numberId: added.id,
    setGate: (state) => { enabled = state; }
  };
}

async function connectedSession(ctx, overrides = {}) {
  const created = await ctx.sessions.create({
    numberId: ctx.numberId,
    tenantScope: "default",
    method: overrides.method || "PHONE_NUMBER",
    phoneNumber: overrides.phoneNumber || LINKED_NUMBER,
    actor: "tester"
  });
  const confirmed = await ctx.sessions.confirmPairing(created.session.id, { actor: "tester" });
  return { created, confirmed, id: created.session.id };
}

test("awbuli-whatsapp-1 — no adapter means no session and no live claim", async () => {
  const store = memoryStore();
  const numbers = new WhatsAppNumberRegistry({ store });
  const added = numbers.addNumber({ number: LINKED_NUMBER });
  numbers.verifyNumber(added.id, {});
  const sessions = new WhatsAppSessionService({
    store,
    numberRegistry: numbers,
    resolveAdapter: async () => null
  });
  await assert.rejects(
    () => sessions.create({ numberId: added.id, method: "PHONE_NUMBER", phoneNumber: LINKED_NUMBER }),
    (error) => error.code === "WHATSAPP_ADAPTER_NOT_AVAILABLE"
  );
  assert.deepEqual(sessions.list(), []);
});

test("awbuli-whatsapp-2 — pairing is never a connection without adapter confirmation", async () => {
  const ctx = setup();
  const created = await ctx.sessions.create({
    numberId: ctx.numberId,
    method: "PHONE_NUMBER",
    phoneNumber: LINKED_NUMBER,
    actor: "tester"
  });
  assert.equal(created.session.state, "VERIFYING");
  assert.equal(created.session.publication, "HIDDEN");
  assert.equal(created.pairing.code, "AB-1234-CD");
  assert.notEqual(created.pairing.code, LINKED_NUMBER);
  const pending = await ctx.sessions.verify(created.session.id, { actor: "tester" });
  assert.equal(pending.success, false);
  assert.equal(pending.state, "VERIFYING");
  const persisted = JSON.stringify(ctx.store.readSection("whatsappSessions"));
  assert.equal(persisted.includes("AB-1234-CD"), false, "pairing code is not persisted");
  assert.equal(persisted.includes(LINKED_NUMBER), false, "linked number is not persisted in clear text");
});

test("awbuli-whatsapp-3 — full lifecycle requires real inbound and outbound evidence before LIVE", async () => {
  const ctx = setup();
  const { id, created } = await connectedSession(ctx);
  assert.equal(ctx.sessions.get(id).state, "CONNECTED");
  assert.equal(ctx.transports.list().length, 1);
  const activated = ctx.numbers.get(ctx.numberId);
  assert.equal(activated.state, "ENABLED");
  assert.equal(activated.activation.state, "ACTIVE");

  await assert.rejects(
    () => ctx.sessions.goLive(id, { actor: "tester" }),
    (error) => error.code === "TESTS_NOT_PASSED"
  );

  const inbound = await ctx.sessions.verifyInboundTest(id, { actor: "tester" });
  assert.equal(inbound.routing.routed, true);
  assert.equal(ctx.sessions.get(id).state, "INBOUND TEST PASSED");
  assert.equal(ctx.pipelineCalls.length, 1);

  const unacknowledged = setup({ outboundAck: "SENT" });
  const pending = await connectedSession(unacknowledged);
  await unacknowledged.sessions.verifyInboundTest(pending.id, { actor: "tester" });
  const weak = await unacknowledged.sessions.sendOutboundTest(pending.id, { to: LINKED_NUMBER, actor: "tester" });
  assert.equal(weak.success, false);
  assert.equal(weak.reason, "OUTBOUND_TEST_NOT_DELIVERED");
  assert.equal(unacknowledged.sessions.get(pending.id).state, "INBOUND TEST PASSED");

  ctx.setGate("CONFIGURED");
  const outbound = await ctx.sessions.sendOutboundTest(id, { to: LINKED_NUMBER, actor: "tester" });
  assert.equal(outbound.success, true);
  assert.equal(ctx.sessions.get(id).state, "OUTBOUND TEST PASSED");
  await assert.rejects(
    () => ctx.sessions.goLive(id, { actor: "tester" }),
    (error) => error.code === "PROVIDER_GATE_NOT_ENABLED"
  );

  ctx.setGate("ENABLED");
  const live = await ctx.sessions.goLive(id, { actor: "tester" });
  assert.equal(live.session.state, "LIVE");
  assert.equal(ctx.sessions.get(id).providerGate.allowed, true);
  assert.equal(created.session.state, "VERIFYING", "pairing response must not be mutated after confirmation");

  const published = await ctx.sessions.setPublication(id, { state: "PUBLISHED", actor: "tester" });
  assert.equal(published.session.publication, "PUBLISHED");
  assert.equal(ctx.published.length, 1);
  assert.equal(ctx.published[0].number, LINKED_NUMBER);

  const business = await ctx.sessions.send(id, { to: LINKED_NUMBER, text: "sold 2 bags", actor: "tester" });
  assert.equal(business.deliveryClaimed, false);
  assert.equal(business.providerMessageId, "wamid-out-2");

  const suspended = await ctx.sessions.suspend(id, { actor: "tester", reason: "operator review" });
  assert.equal(suspended.session.state, "SUSPENDED");
  assert.equal(suspended.session.publication, "HIDDEN");
  assert.equal(ctx.hidden.length, 1);
  assert.equal(ctx.numbers.get(ctx.numberId).state, "SUSPENDED");

  const reconnected = await ctx.sessions.reconnect(id, { actor: "tester", reason: "restored" });
  assert.equal(reconnected.session.state, "CONNECTED");
  await ctx.sessions.verifyInboundTest(id, { actor: "tester" });
  await ctx.sessions.sendOutboundTest(id, { to: LINKED_NUMBER, actor: "tester" });
  await ctx.sessions.goLive(id, { actor: "tester" });
  await ctx.sessions.setPublication(id, { state: "PUBLISHED", actor: "tester" });

  const disconnected = await ctx.sessions.disconnect(id, { actor: "tester", reason: "full teardown" });
  assert.equal(disconnected.session.state, "DISCONNECTED");
  assert.equal(disconnected.session.publication, "HIDDEN");
  assert.equal(disconnected.session.transportRegistered, false);
  assert.equal(disconnected.session.tests.inbound.passed, false);
  assert.equal(ctx.transports.list().length, 0);
  assert.equal(ctx.numbers.get(ctx.numberId).state, "SUSPENDED");
});

test("awbuli-whatsapp-4 — inbound evidence must match the confirmed linked line and correlation", async () => {
  const badCorrelation = setup({ inboundText: "START wrong-correlation" });
  const first = await connectedSession(badCorrelation);
  await assert.rejects(
    () => badCorrelation.sessions.verifyInboundTest(first.id, { actor: "tester" }),
    (error) => error.code === "INBOUND_TEST_CORRELATION_MISMATCH"
  );
  assert.equal(badCorrelation.pipelineCalls.length, 0);

  const badRecipient = setup();
  badRecipient.adapter.verifyInboundTest = async ({ correlationId }) => ({
    verified: true,
    messageId: "wamid-inbound-bad",
    text: `START ${correlationId}`,
    from: "+2348099999999",
    to: "+2348077777777"
  });
  const second = await connectedSession(badRecipient);
  await assert.rejects(
    () => badRecipient.sessions.verifyInboundTest(second.id, { actor: "tester" }),
    (error) => error.code === "INBOUND_TEST_RECIPIENT_MISMATCH"
  );
});

test("awbuli-whatsapp-5 — publication is blocked unless the session is LIVE", async () => {
  const ctx = setup();
  const { id } = await connectedSession(ctx);
  await assert.rejects(
    () => ctx.sessions.setPublication(id, { state: "PUBLISHED", actor: "tester" }),
    (error) => error.code === "SESSION_NOT_LIVE"
  );
  assert.equal(ctx.published.length, 0);
  assert.equal(ctx.sessions.getPublished(), null);
});
