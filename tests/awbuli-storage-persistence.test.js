import { test } from "node:test";
import assert from "node:assert/strict";

import { WhatsAppSessionService } from "../src/awbuli/WhatsAppSessionService.js";
import { AwbuliMessagingService } from "../src/awbuli/AwbuliMessagingService.js";

function failingStore({ readFail = false, writeFail = false } = {}) {
  return {
    readSection: () => {
      if (readFail) throw new Error("STORAGE_READ_FAILED");
      return null;
    },
    writeSection: () => {
      if (writeFail) throw new Error("STORAGE_WRITE_FAILED");
    }
  };
}

function passingStore() {
  const sections = new Map();
  return {
    sections,
    readSection: (name) => sections.get(name) || null,
    writeSection: (name, value) => sections.set(name, value)
  };
}

test("awbuli-storage-1 — WhatsAppSessionService fails closed when storage read fails", () => {
  assert.throws(
    () => new WhatsAppSessionService({ store: failingStore({ readFail: true }) }),
    /STORAGE_READ_FAILED/
  );
});

test("awbuli-storage-2 — WhatsAppSessionService hydrates normally when storage read succeeds", () => {
  const store = passingStore();
  const sessions = new WhatsAppSessionService({ store });
  assert.deepEqual(sessions.list(), []);
});

test("awbuli-storage-3 — WhatsAppSessionService surfaces storage write failure on persist", async () => {
  const store = failingStore({ writeFail: true });
  const sessions = new WhatsAppSessionService({
    store,
    numberRegistry: {
      get: () => ({
        id: "WA-1",
        tenantScope: "default",
        state: "ENABLED",
        verification: {}
      })
    },
    adapter: {
      async startPairing() {
        return { started: true, pairingRef: "ref", code: "AB-1234-CD", qr: "data:" };
      },
      async confirmPairing() {
        return { linked: true, number: "+15550001111", sessionRef: "s", deviceRef: "d" };
      },
      async getSession() {
        return { linked: true, number: "+15550001111", sessionRef: "s", deviceRef: "d" };
      },
      async verifyInboundTest() {
        return { verified: true, messageId: "m", text: "x", from: "+1", to: "+2" };
      },
      async sendText() {
        return { providerMessageId: "pm-1", ack: { state: "DELIVERED" } };
      },
      async reconnect() {
        return { linked: true, number: "+15550001111", sessionRef: "s", deviceRef: "d" };
      },
      async disconnect() {
        return { disconnected: true };
      },
      async health() {
        return { linked: true, state: "CONNECTED" };
      }
    },
    entitlements: { check: async () => ({ allowed: true }) }
  });
  await assert.rejects(
    () =>
      sessions.create({
        numberId: "WA-1",
        method: "PHONE_NUMBER",
        phoneNumber: "+15550001111",
        actor: "tester"
      }),
    /STORAGE_WRITE_FAILED/
  );
});

test("awbuli-storage-4 — AwbuliMessagingService fails closed when storage read fails", () => {
  assert.throws(
    () => new AwbuliMessagingService({ store: failingStore({ readFail: true }) }),
    /STORAGE_READ_FAILED/
  );
});

test("awbuli-storage-5 — AwbuliMessagingService hydrates normally when storage read succeeds", () => {
  const store = passingStore();
  const messaging = new AwbuliMessagingService({ store });
  assert.deepEqual([...messaging.receipts.keys()], []);
});

test("awbuli-storage-6 — AwbuliMessagingService surfaces storage write failure on ingest", async () => {
  const store = failingStore({ writeFail: true });
  const messaging = new AwbuliMessagingService({
    store,
    numberRegistry: {
      findActiveByAddress: () => ({ id: "NUM-1", activation: { transportId: "TR-1" } })
    },
    transports: {
      getAuthorized: () => ({ available: true, transport: { id: "TR-1" } })
    },
    pipeline: {
      run: async () => ({ eventId: "evt-1", caseId: "case-1" })
    }
  });
  await assert.rejects(
    () =>
      messaging.ingest({
        transportId: "TR-1",
        tenantScope: "default",
        from: "+15550001111",
        to: "+15550002222",
        text: "hello",
        messageId: "msg-1"
      }),
    /STORAGE_WRITE_FAILED/
  );
});
