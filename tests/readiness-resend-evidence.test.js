import { test } from "node:test";
import assert from "node:assert/strict";
import { SystemReadinessCentre, READINESS_STATUS } from "../src/ops/SystemReadinessCentre.js";

test("Resend readiness is derived from signed delivery evidence and scoped to the authenticated tenant", async () => {
  const store = {
    readSection() {
      return {
        "tenant-a": [{ id: "evt-a", tenantId: "tenant-a", type: "email.delivered", receivedAt: "2026-12-16T10:00:00.000Z" }],
        "tenant-b": [{ id: "evt-b", tenantId: "tenant-b", type: "email.bounced", receivedAt: "2026-12-16T10:01:00.000Z" }]
      };
    }
  };
  const build = (tenantScope) => new SystemReadinessCentre({
    env: { NODE_ENV: "production", VERCEL_ENV: "production" },
    emailConnector: { status: () => ({ provider: "RESEND", configured: true }) },
    emailEvidenceStore: store
  }).build({ tenantScope });
  const [a, b] = await Promise.all([build("tenant-a"), build("tenant-b")]);
  const emailA = a.entries.find((entry) => entry.id === "email.notifications");
  const emailB = b.entries.find((entry) => entry.id === "email.notifications");
  assert.equal(emailA.validated, true);
  assert.equal(emailA.status, READINESS_STATUS.READY);
  assert.equal(emailA.evidence.deliveryConfirmed, true);
  assert.equal(emailB.validated, false);
  assert.equal(emailB.status, READINESS_STATUS.VERIFICATION_REQUIRED);
  assert.equal(emailB.evidence.deliveryConfirmed, false);
});
