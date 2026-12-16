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
