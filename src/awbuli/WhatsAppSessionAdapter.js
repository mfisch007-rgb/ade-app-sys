import path from "node:path";
import { pathToFileURL } from "node:url";

export const WHATSAPP_SESSION_ADAPTER_METHODS = Object.freeze([
  "startPairing",
  "confirmPairing",
  "getSession",
  "verifyInboundTest",
  "sendText",
  "reconnect",
  "disconnect",
  "health"
]);

function fail(code, detail) {
  const error = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  error.code = code;
  return error;
}

export function assertWhatsAppSessionAdapter(adapter) {
  if (!adapter || (typeof adapter !== "object" && typeof adapter !== "function")) {
    throw fail("WHATSAPP_ADAPTER_NOT_AVAILABLE", "a maintained linked-device adapter must be supplied");
  }
  const missing = WHATSAPP_SESSION_ADAPTER_METHODS.filter(
    (method) => typeof adapter[method] !== "function"
  );
  if (missing.length) throw fail("WHATSAPP_ADAPTER_INCOMPLETE", missing.join(", "));
  return adapter;
}

export async function resolveWhatsAppSessionAdapter({
  adapter = null,
  env = process.env,
  globalRoot = globalThis,
  store = null
} = {}) {
  const supplied = adapter || globalRoot.__ADE_WHATSAPP_SESSION_ADAPTER__ || null;
  if (supplied) return assertWhatsAppSessionAdapter(supplied);

  const modulePath = String(env.ADE_WHATSAPP_SESSION_ADAPTER_MODULE || "").trim();
  if (modulePath) {
    const loaded = await import(pathToFileURL(path.resolve(modulePath)).href);
    const candidate = loaded.default
      || (typeof loaded.createWhatsAppSessionAdapter === "function"
        ? loaded.createWhatsAppSessionAdapter()
        : loaded);
    return assertWhatsAppSessionAdapter(candidate);
  }

  if (String(env.ADE_WHATSAPP_BUILTIN_ADAPTER || "1") === "0") return null;
  const { createHybridWhatsAppAdapter } = await import("./HybridWhatsAppAdapter.js");
  const builtIn = createHybridWhatsAppAdapter({ store, env });
  return assertWhatsAppSessionAdapter(builtIn);
}
