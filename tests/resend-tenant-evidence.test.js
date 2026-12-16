import { test } from "node:test";
import assert from "node:assert/strict";
import { appendResendTenantEvidence, readResendTenantEvidence } from "../src/notification/ResendTenantEvidence.js";

test("Resend evidence writes and reads are isolated by authenticated tenant", () => {
  const a = { id: "evt-a", tenantId: "tenant-a", type: "email.delivered" };
  const b = { id: "evt-b", tenantId: "tenant-b", type: "email.bounced" };
  const first = appendResendTenantEvidence({}, a);
  const second = appendResendTenantEvidence(first.store, b);
  assert.deepEqual(readResendTenantEvidence(second.store, "tenant-a").map((row) => row.id), ["evt-a"]);
  assert.deepEqual(readResendTenantEvidence(second.store, "tenant-b").map((row) => row.id), ["evt-b"]);
  assert.deepEqual(readResendTenantEvidence(second.store, "tenant-c"), []);
});

test("Resend evidence deduplicates within tenant and migrates legacy array only to default tenant", () => {
  const legacy = [{ id: "old" }];
  const migrated = appendResendTenantEvidence(legacy, { id: "new", tenantId: "tenant-a" });
  assert.deepEqual(readResendTenantEvidence(migrated.store, "default_tenant"), [], "unscoped legacy evidence must remain hidden");
  assert.deepEqual(migrated.store.__unassigned__.map((row) => row.id), ["old"], "legacy evidence is retained in quarantine");
  assert.deepEqual(readResendTenantEvidence(migrated.store, "tenant-a").map((row) => row.id), ["new"]);
  const duplicate = appendResendTenantEvidence(migrated.store, { id: "new", tenantId: "tenant-a" });
  assert.equal(duplicate.duplicate, true);
});

test("flat legacy arrays are never exposed before tenant attribution exists", () => {
  assert.deepEqual(readResendTenantEvidence([{ id: "unscoped-old-event" }], "default_tenant"), []);
  assert.deepEqual(readResendTenantEvidence([{ id: "unscoped-old-event" }], "tenant-a"), []);
});
