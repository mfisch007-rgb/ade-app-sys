import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { buildResendWebhookEvidence, verifyResendWebhook } from "../src/notification/ResendWebhookVerifier.js";

function signed({ rawBody, secret = "unit-test-secret", id = "evt-hook-1", timestamp = "1797379200" } = {}) {
  const signature = crypto.createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return { id, timestamp, signature: `v1,${signature}`, rawBody, secret, now: Number(timestamp) * 1000 };
}

test("Resend Svix signature accepts an exact signed raw payload", () => {
  const input = signed({ rawBody: '{"type":"email.delivered"}' });
  assert.equal(verifyResendWebhook(input), true);
});

test("Resend Svix signature rejects body tampering and wrong secret", () => {
  const input = signed({ rawBody: '{"type":"email.delivered"}' });
  assert.equal(verifyResendWebhook({ ...input, rawBody: '{"type":"email.bounced"}' }), false);
  assert.equal(verifyResendWebhook({ ...input, secret: "wrong-secret" }), false);
});

test("Resend Svix signature rejects missing headers and stale timestamps", () => {
  const input = signed({ rawBody: '{"type":"email.delivered"}' });
  assert.equal(verifyResendWebhook({ ...input, id: "" }), false);
  assert.equal(verifyResendWebhook({ ...input, now: input.now + 600_000 }), false);
});

test("Resend webhook evidence retains only event identity and delivery linkage", () => {
  const evidence = buildResendWebhookEvidence({
    id: "evt-hook-2",
    event: { type: "email.delivered", created_at: "2026-12-15T00:00:00Z", data: { email_id: "re_123", to: ["private@example.com"], subject: "private subject" } },
    receivedAt: "2026-12-15T00:00:01Z"
  });
  assert.deepEqual(evidence, {
    id: "evt-hook-2",
    type: "email.delivered",
    emailId: "re_123",
    createdAt: "2026-12-15T00:00:00Z",
    receivedAt: "2026-12-15T00:00:01Z"
  });
  assert.equal("to" in evidence, false);
  assert.equal("subject" in evidence, false);
});

test("Resend webhook evidence rejects malformed provider payloads", () => {
  assert.throws(
    () => buildResendWebhookEvidence({ id: "evt", event: { type: "email.delivered", data: {} } }),
    (error) => error.code === "RESEND_WEBHOOK_PAYLOAD_INVALID"
  );
});
