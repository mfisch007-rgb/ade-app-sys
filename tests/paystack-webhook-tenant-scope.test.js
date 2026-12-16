import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import PaymentService from "../src/payments/PaymentService.js";

test("Paystack webhook tenant is resolved from server-created intent, not request hints", () => {
  const service = new PaymentService({ store: {
    readSection() { return { tenants: {}, entitlements: {}, pending: {} }; },
    writeSection() {}
  } });
  service._pending.set("ade-ref-a", { reference: "ade-ref-a", tenantScope: "tenant-a" });
  service._pending.set("ade-ref-b", { reference: "ade-ref-b", tenantScope: "tenant-b" });
  assert.equal(service.tenantScopeForReference("ade-ref-a"), "tenant-a");
  assert.equal(service.tenantScopeForReference("ade-ref-b"), "tenant-b");
  assert.equal(service.tenantScopeForReference("unknown"), null);

  const app = fs.readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const start = app.indexOf("app.post('/api/v1/payments/webhook/paystack'");
  const end = app.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const route = app.slice(start, end);
  assert.match(route, /paymentService\.tenantScopeForReference\(providerReference\)/);
  assert.doesNotMatch(route, /req\.query\.tenant|req\.body\?\.tenant|metadata\?\.tenant/);
});
