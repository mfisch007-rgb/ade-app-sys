import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BusinessWhatsAppAdapter } from "../src/awbuli/BusinessWhatsAppAdapter.js";
import { BaileysWhatsAppAdapter } from "../src/awbuli/BaileysWhatsAppAdapter.js";

const PHONE_ID = "1234567890";
const DISPLAY = "+2348031234567";
const APP_SECRET = "test-app-secret";
const ACCESS_TOKEN = "test-access-token";
const VERIFY_TOKEN = "test-verify-token";

function memoryStore() {
  const sections = new Map();
  return {
    read: (name) => sections.get(name) || null,
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => { sections.set(name, structuredClone(value)); }
  };
}

function businessEnv() {
  return {
    ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID: PHONE_ID,
    ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN: ACCESS_TOKEN,
    ADE_WHATSAPP_BUSINESS_APP_SECRET: APP_SECRET,
    ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN: VERIFY_TOKEN,
    ADE_WHATSAPP_BUSINESS_API_BASE: "https://graph.example.test",
    ADE_WHATSAPP_BUSINESS_API_VERSION: "v23.0"
  };
}

function signature(raw) {
  return `sha256=${crypto.createHmac("sha256", APP_SECRET).update(raw).digest("hex")}`;
}

function fakeFetch(calls) {
  return async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (options.method === "GET") {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            display_phone_number: DISPLAY,
            verified_name: "ADE Test Business",
            code_verification_status: "VERIFIED",
            quality_rating: "GREEN"
          };
        }
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { messages: [{ id: "wamid.out.1" }] };
      }
    };
  };
}

function webhookPayload(correlationId, { includeMessage = true, status = "delivered" } = {}) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba-1",
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: PHONE_ID, display_phone_number: DISPLAY },
          ...(includeMessage ? {
            messages: [{
              id: "wamid.in.1",
              from: "2348099999999",
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: "text",
              text: { body: `START ${correlationId}` }
            }],
            contacts: [{ profile: { name: "Inbound Tester" }, wa_id: "2348099999999" }]
          } : {}),
          statuses: [{
            id: "wamid.out.1",
            status,
            timestamp: String(Math.floor(Date.now() / 1000)),
            recipient_id: "2348031234567"
          }]
        }
      }]
    }]
  };
}

test("business adapter does not report complete readiness without webhook verify token", () => {
  const env = businessEnv();
  delete env.ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN;
  const adapter = new BusinessWhatsAppAdapter({ env, store: memoryStore(), fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  const status = adapter.configurationStatus();
  assert.equal(status.apiAuthenticationConfigured, true);
  assert.equal(status.webhookAuthenticationConfigured, false);
  assert.equal(status.configured, false);
  assert.equal(status.readiness, "CONFIGURATION_REQUIRED");
  assert.equal(adapter.verifyChallenge({ mode: "subscribe", token: VERIFY_TOKEN, challenge: "abc" }).reason, "VERIFY_TOKEN_NOT_CONFIGURED");
});

test("business adapter validates provider credentials and sends text without claiming delivery", async () => {
  const calls = [];
  const adapter = new BusinessWhatsAppAdapter({
    env: businessEnv(),
    store: memoryStore(),
    fetchImpl: fakeFetch(calls)
  });
  assert.equal(adapter.configurationStatus().configured, true);
  const pairing = await adapter.startPairing();
  assert.equal(pairing.linked, true);
  assert.equal(pairing.number, "2348031234567");
  assert.equal(pairing.qr, null);

  const sent = await adapter.sendText({ to: "+234 803 123 4567", text: "hello", correlationId: "corr-1" });
  assert.equal(sent.providerMessageId, "wamid.out.1");
  assert.equal(sent.ack.state, "ACCEPTED");
  const post = calls.find((row) => row.options.method === "POST");
  assert.match(post.url, new RegExp(`/${PHONE_ID}/messages$`));
  assert.equal(JSON.parse(post.options.body).to, "2348031234567");
});

test("business adapter verifies webhook HMAC, deduplicates, and exposes receipts", async () => {
  const adapter = new BusinessWhatsAppAdapter({
    env: businessEnv(),
    store: memoryStore(),
    fetchImpl: fakeFetch([])
  });
  const correlationId = "corr-inbound-123";
  const raw = JSON.stringify(webhookPayload(correlationId));
  const headers = { "x-hub-signature-256": signature(raw) };

  const first = await adapter.receiveWebhook({ rawBody: raw, headers });
  assert.equal(first.verified, true);
  assert.equal(first.messages.length, 1);
  assert.equal(first.statuses.length, 1);
  assert.equal(first.messages[0].text, `START ${correlationId}`);

  const duplicate = await adapter.receiveWebhook({ rawBody: raw, headers });
  assert.equal(duplicate.messages.length, 0, "message ingestion must be idempotent");
  assert.equal(duplicate.statuses.length, 1);

  const evidence = await adapter.verifyInboundTest({ correlationId });
  assert.equal(evidence.verified, true);
  assert.equal(evidence.to, "2348031234567");
  assert.equal(evidence.from, "2348099999999");

  const delivery = await adapter.deliveryStatus({ providerMessageId: "wamid.out.1" });
  assert.deepEqual(delivery.state, "DELIVERED");
});

test("business adapter rejects unsigned or forged webhooks", async () => {
  const adapter = new BusinessWhatsAppAdapter({
    env: businessEnv(),
    store: memoryStore(),
    fetchImpl: fakeFetch([])
  });
  const raw = JSON.stringify(webhookPayload("corr"));
  await assert.rejects(
    () => adapter.receiveWebhook({ rawBody: raw, headers: {} }),
    (error) => error.code === "WEBHOOK_SIGNATURE_MISSING"
  );
  await assert.rejects(
    () => adapter.receiveWebhook({ rawBody: raw, headers: { "x-hub-signature-256": "sha256=deadbeef" } }),
    (error) => error.code === "WEBHOOK_SIGNATURE_INVALID"
  );
});

test("business adapter challenge requires the configured verify token", () => {
  const adapter = new BusinessWhatsAppAdapter({ env: businessEnv(), store: memoryStore() });
  assert.deepEqual(
    adapter.verifyChallenge({ mode: "subscribe", token: VERIFY_TOKEN, challenge: "abc" }),
    { verified: true, challenge: "abc" }
  );
  assert.equal(adapter.verifyChallenge({ mode: "subscribe", token: "wrong", challenge: "abc" }).verified, false);
});

function fakeBaileysDeps() {
  return {
    makeWASocket: () => { throw new Error("socketFactory must be used"); },
    useMultiFileAuthState: async () => ({ state: { creds: {}, keys: {} } }),
    fetchLatestBaileysVersion: null,
    makeCacheableSignalKeyStore: (keys) => keys,
    qrToDataUrl: async () => "data:image/png;base64,AAAA"
  };
}

function fakeSocketFactory({ emitsQr = true, phoneCode = "ABCD-EFGH" } = {}) {
  const sockets = [];
  const factory = async () => {
    const handlers = new Map();
    const socket = {
      user: { id: "2348011111111:12@s.whatsapp.net", name: "ADE" },
      sent: [],
      ended: false,
      ev: {
        on(event, handler) {
          const list = handlers.get(event) || [];
          list.push(handler);
          handlers.set(event, list);
        },
        removeAllListeners() {}
      },
      async requestPairingCode(number) {
        this.pairingNumber = number;
        return phoneCode;
      },
      async sendMessage(jid, payload) {
        this.sent.push({ jid, payload });
        return { key: { id: "wamid.mobile.1" } };
      },
      async end() {
        this.ended = true;
      },
      async logout() {
        this.loggedOut = true;
      },
      emit(event, value) {
        for (const handler of handlers.get(event) || []) handler(value);
      }
    };
    sockets.push(socket);
    if (emitsQr) {
      setTimeout(() => {
        socket.emit("connection.update", { qr: "2@fake-qr-payload" });
      }, 20);
    } else {
      setTimeout(() => {
        socket.emit("connection.update", { connection: "open" });
      }, 20);
    }
    return socket;
  };
  return { factory, sockets };
}

test("mobile adapter returns a QR data URL and never claims a link before confirmation", async () => {
  const authRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ade-wa-auth-"));
  const { factory, sockets } = fakeSocketFactory();
  const adapter = new BaileysWhatsAppAdapter({
    env: { ADE_WHATSAPP_MOBILE_ENABLED: "1" },
    authRoot,
    socketFactory: factory,
    qrEncoder: async (payload) => `data:image/png;base64,${Buffer.from(payload).toString("base64")}`,
    deps: fakeBaileysDeps(),
    pairingTimeoutMs: 5000
  });
  try {
    const started = await adapter.startPairing({ sessionId: "WAS-TEST-QR", method: "QR" });
    assert.equal(started.started, true);
    assert.equal(started.linked, false);
    assert.match(started.qr, /^data:image\/png;base64,/);
    assert.equal((await adapter.getSession({ sessionId: "WAS-TEST-QR" })).linked, false);

    sockets[0].emit("connection.update", { connection: "open" });
    const linked = await adapter.getSession({ sessionId: "WAS-TEST-QR" });
    assert.equal(linked.linked, true);
    assert.equal(linked.number, "2348011111111");
    assert.equal((await adapter.health({ sessionId: "WAS-TEST-QR" })).linked, true);
  } finally {
    await adapter.shutdown();
    fs.rmSync(authRoot, { recursive: true, force: true });
  }
});

test("mobile adapter requests a real pairing code and verifies inbound/delivery evidence", async () => {
  const authRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ade-wa-auth-"));
  const { factory, sockets } = fakeSocketFactory({ phoneCode: "WXYZ-1234" });
  const adapter = new BaileysWhatsAppAdapter({
    env: { ADE_WHATSAPP_MOBILE_ENABLED: "1" },
    authRoot,
    socketFactory: factory,
    qrEncoder: async () => "data:image/png;base64,AAAA",
    deps: fakeBaileysDeps(),
    pairingTimeoutMs: 5000
  });
  try {
    const started = await adapter.startPairing({
      sessionId: "WAS-TEST-CODE",
      method: "PHONE_NUMBER",
      phoneNumber: "+234 801 111 1111"
    });
    assert.equal(started.code, "WXYZ-1234");
    assert.equal(sockets[0].pairingNumber, "2348011111111");
    sockets[0].emit("connection.update", { connection: "open" });

    sockets[0].emit("messages.upsert", {
      messages: [{
        key: { id: "wamid.in.1", remoteJid: "2348099999999@s.whatsapp.net", fromMe: false },
        message: { conversation: "START corr-mobile" },
        messageTimestamp: Math.floor(Date.now() / 1000),
        pushName: "Tester"
      }]
    });
    const evidence = await adapter.verifyInboundTest({ sessionId: "WAS-TEST-CODE", correlationId: "corr-mobile" });
    assert.equal(evidence.verified, true);
    assert.equal(evidence.to, "2348011111111");

    const sent = await adapter.sendText({
      sessionId: "WAS-TEST-CODE",
      to: "2348099999999",
      text: "hello"
    });
    assert.equal(sent.providerMessageId, "wamid.mobile.1");
    sockets[0].emit("messages.update", [{ key: { id: "wamid.mobile.1" }, update: { status: 3 } }]);
    assert.equal((await adapter.deliveryStatus({ providerMessageId: "wamid.mobile.1" })).state, "DELIVERED");
  } finally {
    await adapter.shutdown();
    fs.rmSync(authRoot, { recursive: true, force: true });
  }
});
