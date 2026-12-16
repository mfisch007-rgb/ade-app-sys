import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { BusinessWhatsAppAdapter } from "../src/awbuli/BusinessWhatsAppAdapter.js";

const APP_SECRET = "test-app-secret";
const env = {
  ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID: "1234567890",
  ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN: "test-access-token",
  ADE_WHATSAPP_BUSINESS_APP_SECRET: APP_SECRET,
  ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN: "test-verify-token",
  ADE_WHATSAPP_BUSINESS_API_BASE: "https://graph.example.test",
  ADE_WHATSAPP_BUSINESS_API_VERSION: "v23.0"
};
const webhook = {
  object: "whatsapp_business_account",
  entry: [{ changes: [{ value: {
    metadata: { phone_number_id: "1234567890", display_phone_number: "+2348031234567" },
    messages: [{ id: "wamid.persist.1", from: "2348099999999", timestamp: "1797457000", type: "text", text: { body: "ADE durable receipt" } }]
  }}]}]
};
function signed(raw) {
  return { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(raw).digest("hex") };
}

test("Business WhatsApp receipts rehydrate from RuntimeConfigStore section and persist durably", async () => {
  const sections = new Map();
  const store = {
    read() { return Object.fromEntries(sections); },
    readSection(name) { return sections.get(name); },
    async writeSectionAsync(name, value) { sections.set(name, structuredClone(value)); },
    async flush() { return true; }
  };
  const adapter = new BusinessWhatsAppAdapter({ env, store, fetchImpl: async () => new Response(JSON.stringify({ messages: [{ id: "wamid.persist.out" }] }), { status: 200 }) });
  const raw = JSON.stringify(webhook);
  const result = await adapter.receiveWebhook({ rawBody: raw, headers: signed(raw) });
  assert.equal(result.messages.length, 1);
  assert.ok(sections.get("whatsappProviderReceipts").inbound.length === 1);
  const restarted = new BusinessWhatsAppAdapter({ env, store, fetchImpl: async () => new Response(JSON.stringify({}), { status: 200 }) });
  assert.equal((await restarted.verifyInboundTest({ correlationId: "ADE durable receipt" })).verified, true);
});

test("Business WhatsApp webhook fails closed when durable receipt write fails", async () => {
  const store = {
    read() { return {}; },
    readSection() { return null; },
    async writeSectionAsync() { throw new Error("storage unavailable"); },
    async flush() { return true; }
  };
  const adapter = new BusinessWhatsAppAdapter({ env, store });
  const raw = JSON.stringify(webhook);
  await assert.rejects(adapter.receiveWebhook({ rawBody: raw, headers: signed(raw) }), /storage unavailable/);
});
