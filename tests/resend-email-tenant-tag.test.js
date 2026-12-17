import { test } from "node:test";
import assert from "node:assert/strict";
import { ResendEmailConnector } from "../src/notification/ResendEmailConnector.js";

test("Resend sends include an opaque ADE tenant tag for webhook correlation", async () => {
  let request;
  const connector = new ResendEmailConnector({
    apiKey: "re_test_key",
    sender: "ADE <notifications@vibranthopecarefoundation.com.ng>",
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return new Response(JSON.stringify({ id: "re_test_email" }), { status: 200 });
    }
  });
  const result = await connector.send({
    to: "customer@example.com",
    subject: "ADE test",
    text: "test",
    tenantId: "tenant_acme_42"
  });
  assert.equal(result.id, "re_test_email");
  assert.deepEqual(request.tags, [{
    name: "ade_tenant",
    value: Buffer.from("tenant_acme_42", "utf8").toString("base64url")
  }]);
});


test("Resend prefers tenant-vault credentials and retains the platform-managed delivery fallback", async () => {
  const authorizations = [];
  const connector = new ResendEmailConnector({
    apiKey: "re_platform_default_only",
    secrets: { getSecret: (name) => name === "ADE_RESEND_tenant-a" ? "re_tenant_a_key" : null },
    sender: "ADE <notifications@vibranthopecarefoundation.com.ng>",
    fetchImpl: async (_url, options) => {
      authorizations.push(options.headers.Authorization);
      return new Response(JSON.stringify({ id: "re_tenant_email" }), { status: 200 });
    }
  });
  await connector.send({ to: "a@example.com", subject: "Tenant A", text: "test", tenantId: "tenant-a" });
  assert.deepEqual(authorizations, ["Bearer re_tenant_a_key"]);
  await connector.send({ to: "b@example.com", subject: "Tenant B", text: "test", tenantId: "tenant-b" });
  assert.deepEqual(authorizations, ["Bearer re_tenant_a_key", "Bearer re_platform_default_only"]);
  await connector.send({ to: "default@example.com", subject: "Default", text: "test", tenantId: "default_tenant" });
  assert.deepEqual(authorizations, ["Bearer re_tenant_a_key", "Bearer re_platform_default_only", "Bearer re_platform_default_only"]);
});
