import crypto from "node:crypto";

const DEFAULT_TOLERANCE_SECONDS = 300;

function decodeSecret(secret) {
  const value = String(secret || "").trim();
  if (!value) return null;
  if (!value.startsWith("whsec_")) return Buffer.from(value, "utf8");
  try {
    const decoded = Buffer.from(value.slice(6), "base64");
    return decoded.length ? decoded : null;
  } catch {
    return null;
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

/** Verify Resend's Svix webhook signature over the exact raw request body. */
export function verifyResendWebhook({
  id,
  timestamp,
  signature,
  rawBody,
  secret,
  now = Date.now(),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS
} = {}) {
  const key = decodeSecret(secret);
  if (!key || !id || !timestamp || !signature || typeof rawBody !== "string") return false;
  if (!/^\d+$/.test(String(timestamp))) return false;
  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(now / 1000) - seconds) > toleranceSeconds) return false;
  const expected = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return String(signature).split(/\s+/).some((part) => {
    const match = part.match(/^v1,([^,]+)$/);
    return match ? safeEqual(match[1], expected) : false;
  });
}

export function buildResendWebhookEvidence({ id, event, receivedAt = new Date().toISOString() } = {}) {
  if (!id || !event || typeof event !== "object" || Array.isArray(event)) {
    const error = new Error("RESEND_WEBHOOK_PAYLOAD_INVALID");
    error.code = "RESEND_WEBHOOK_PAYLOAD_INVALID";
    throw error;
  }
  const type = String(event.type || "").slice(0, 100);
  const data = event.data && typeof event.data === "object" ? event.data : {};
  let tenantId = "__unassigned__";
  const encodedTenant = data.tags && typeof data.tags === "object" && !Array.isArray(data.tags)
    ? data.tags.ade_tenant
    : null;
  if (encodedTenant !== undefined && encodedTenant !== null && encodedTenant !== "") {
    try {
      const encoded = String(encodedTenant);
      const decoded = Buffer.from(encoded, "base64url").toString("utf8");
      if (!decoded || decoded.length > 80 || Buffer.from(decoded, "utf8").toString("base64url") !== encoded) {
        throw new Error("invalid tenant tag");
      }
      tenantId = decoded;
    } catch {
      const error = new Error("RESEND_WEBHOOK_TENANT_INVALID");
      error.code = "RESEND_WEBHOOK_TENANT_INVALID";
      throw error;
    }
  }
  if (!type || !data.email_id) {
    const error = new Error("RESEND_WEBHOOK_PAYLOAD_INVALID");
    error.code = "RESEND_WEBHOOK_PAYLOAD_INVALID";
    throw error;
  }
  return Object.freeze({
    id: String(id).slice(0, 200),
    tenantId,
    type,
    emailId: String(data.email_id).slice(0, 200),
    createdAt: event.created_at ? String(event.created_at).slice(0, 80) : null,
    receivedAt
  });
}
