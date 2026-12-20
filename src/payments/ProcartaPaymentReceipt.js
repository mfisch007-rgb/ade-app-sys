/**
 * Official ADE payment receipt service.
 *
 * A PAID receipt is generated ONLY for verified payments (intent status
 * GRANTED via the signed webhook pipeline). Prepared, failed and refunded
 * payments are never receipted and never silently overwritten. The receipt
 * embeds public/ADE-LOGO-emblem.png exclusively for verified payments.
 *
 * Returns an editable receipt source (HTML) and an honest PDF availability
 * flag; a PDF is produced only when a renderer is supplied.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { nowIso } from "../capabilities/CapabilityRecord.js";

const LOGO_PATH = path.resolve("public/ADE-LOGO-emblem.png");
const RECEIPT_STATUS = Object.freeze(["PAID", "RECEIPT_NOT_ELIGIBLE"]);

function fail(code, detail) {
  const e = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  e.code = code;
  return e;
}

function ngnFromKobo(amountKobo) {
  const value = Number(amountKobo || 0);
  if (!Number.isFinite(value) || value < 0) return 0;
  return (value / 100).toFixed(2);
}

function readLogo() {
  try {
    if (!fs.existsSync(LOGO_PATH)) return null;
    const data = fs.readFileSync(LOGO_PATH);
    return `data:image/png;base64,${data.toString("base64")}`;
  } catch {
    return null;
  }
}

export class ProcartaPaymentReceipt {
  constructor({ paymentService = null, store = null, eventBus = null, renderToPdf = null } = {}) {
    this.paymentService = paymentService || null;
    this.store = store || null;
    this.eventBus = eventBus || null;
    this.renderToPdf = typeof renderToPdf === "function" ? renderToPdf : null;
    this._logo = readLogo();
    this.receipts = new Map(); // tenant-qualified receipt key -> record
    this._hydrationError = null;
    this._hydrate();
  }

  _key(reference, tenantScope) {
    return `${String(tenantScope || "default")}::${String(reference || "").trim()}`;
  }

  _hydrate() {
    try {
      const saved = this.store?.readSection?.("paymentReceipts");
      const entries = Array.isArray(saved) ? saved.map((item) => [this._key(item?.reference, item?.tenantScope), item]) : Object.entries(saved || {});
      for (const [key, value] of entries) if (key && value && typeof value === "object") this.receipts.set(key, { ...value });
    } catch (error) { this._hydrationError = error; }
  }

  reloadFromStore() {
    this.receipts.clear();
    this._hydrationError = null;
    this._hydrate();
    if (this._hydrationError) throw fail("PAYMENT_RECEIPT_STATE_UNAVAILABLE", String(this._hydrationError.message || this._hydrationError));
    return this.receipts.size;
  }

  _persist() {
    if (this._hydrationError) throw fail("PAYMENT_RECEIPT_STATE_UNAVAILABLE", "stored receipt state could not be read; refusing to overwrite it.");
    if (this.store?.writeSection) {
      try { this.store.writeSection("paymentReceipts", Object.fromEntries(this.receipts)); }
      catch (error) { throw fail("PAYMENT_RECEIPT_STORAGE_FAILED", String(error?.message || error)); }
    }
  }

  _audit(action, fields = {}) {
    try {
      this.eventBus?.publish?.("audit.log.created", { category: "PAYMENT_RECEIPT", action, at: nowIso(), ...fields });
    } catch {}
  }

  _clone(receipt) {
    return { ...receipt };
  }

  /**
   * Generate (or fetch the existing) official receipt for a payment reference.
   * Returns { status: "PAID", receipt, source } for verified payments.
   * Returns { status: "RECEIPT_NOT_ELIGIBLE", reason } for prepared/failed/
   * refunded payments — never generates and never silently overwrites.
   */
  generateReceipt({ reference, tenantScope = "default" } = {}) {
    const ref = String(reference || "").trim();
    if (!ref) throw fail("PAYMENT_REFERENCE_REQUIRED");
    if (!this.paymentService) throw fail("PAYMENT_SERVICE_UNAVAILABLE");

    const intent = this.paymentService.getIntent(ref);
    const scope = String(tenantScope || "default");
    if (!intent) {
      this._audit("RECEIPT_DECLINED", { reference, reason: "INTENT_NOT_FOUND", tenantScope });
      return { status: "RECEIPT_NOT_ELIGIBLE", reason: "no checkout intent exists for this reference", reference, tenantScope };
    }

    if (String(intent.tenantScope || "default") !== scope) {
      this._audit("RECEIPT_DECLINED", { reference: ref, reason: "TENANT_MISMATCH", tenantScope: scope });
      throw fail("PAYMENT_INTENT_TENANT_MISMATCH");
    }
    if (this._hydrationError) throw fail("PAYMENT_RECEIPT_STATE_UNAVAILABLE", "stored receipt state could not be read; refusing to issue a duplicate.");

    // Only verified (GRANTED) payments qualify. PREPARED / INITIALIZED /
    // INITIALIZATION_FAILED / PERSISTENCE_FAILED / REVOKED are ineligible.
    const isVerified = String(intent.status || "").toUpperCase() === "GRANTED" && Number(intent.amountKobo || 0) > 0;
    if (!isVerified) {
      this._audit("RECEIPT_DECLINED", { reference, reason: "PAYMENT_NOT_VERIFIED", intentStatus: intent.status, tenantScope });
      return {
        status: "RECEIPT_NOT_ELIGIBLE",
        reason: `payment is not verified (intent ${intent.status}); PAID receipts are issued only for verified charges`,
        reference,
        tenantScope,
        intentStatus: intent.status
      };
    }

    // Idempotent: an existing PAID receipt for this reference is returned.
    const key = this._key(ref, scope);
    const existing = this.receipts.get(key);
    if (existing) {
      this._audit("RECEIPT_RETRIEVED", { reference, tenantScope, receiptId: existing.id });
      return { status: "PAID", receipt: this._clone(existing), source: existing.source, duplicate: true };
    }

    const entitlement = this.paymentService.entitlementFor ? this.paymentService.entitlementFor(scope) : { plan: "COMMUNITY" };
    const paidAt = intent.grantedAt || intent.createdAt || nowIso();
    const amountNgn = ngnFromKobo(intent.amountKobo);
    const receiptId = `ade-rcpt-${crypto.randomBytes(8).toString("hex")}`;
    const source = this._receiptSource({ receiptId, reference, amountNgn, currency: String(intent.currency || "NGN"), tenantScope: scope, caseId: intent.caseId || null, quoteReference: intent.quoteReference || null, quoteVersion: intent.quoteVersion || null, paidAt, plan: entitlement.plan || "PROFESSIONAL", logo: this._logo });

    const receipt = {
      id: receiptId,
      reference,
      tenantScope: scope,
      status: "PAID",
      amountNgn: Number(amountNgn),
      amountKobo: Number(intent.amountKobo || 0),
      currency: String(intent.currency || "NGN"),
      caseId: intent.caseId || null,
      quoteReference: intent.quoteReference || null,
      quoteVersion: intent.quoteVersion || null,
      paidAt,
      plan: entitlement.plan || "PROFESSIONAL",
      logoEmbedded: Boolean(this._logo),
      source,
      generatedAt: nowIso(),
      generatedBy: "ADE_PAYMENT_RECEIPT_SERVICE"
    };
    this.receipts.set(key, receipt);
    try { this._persist(); } catch (error) { this.receipts.delete(key); throw error; }
    this._audit("RECEIPT_GENERATED", { reference, receiptId, tenantScope: scope, amountKobo: receipt.amountKobo, currency: receipt.currency });
    return { status: "PAID", receipt: this._clone(receipt), source };
  }

  getReceipt(reference, tenantScope = "default") {
    const receipt = this.receipts.get(this._key(reference, tenantScope));
    return receipt ? this._clone(receipt) : null;
  }

  listReceipts(tenantScope = null) {
    return [...this.receipts.values()]
      .filter((receipt) => tenantScope == null || String(receipt.tenantScope || "default") === String(tenantScope))
      .map((receipt) => this._clone(receipt));
  }

  _receiptSource({ receiptId, reference, amountNgn, currency, tenantScope, caseId, quoteReference, quoteVersion, paidAt, plan, logo }) {
    const logoMarkup = logo ? `<img src="${logo}" alt="ADE emblem" style="width:96px;height:96px;" />` : "<div style=\"width:96px;height:96px;border:1px dashed #ccc;color:#888;font-size:10px;\">ADE emblem</div>";
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>ADE Payment Receipt</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1a1a1a;line-height:1.5;} .receipt{border:1px solid #d9d9d9;border-radius:8px;padding:24px;max-width:720px;} .brand{display:flex;align-items:center;gap:12px;margin-bottom:16px;} .badge{display:inline-block;background:#e7f5e7;color:#1b6b1b;border:1px solid #1b6b1b;border-radius:4px;padding:2px 8px;font-size:12px;font-weight:700;} .muted{color:#5b5b5b;font-size:12px;} table{width:100%;border-collapse:collapse;margin-top:12px;} td,th{border-bottom:1px solid #eee;padding:8px 0;text-align:left;} th{width:40%;font-size:12px;color:#5b5b5b;} .total{font-size:16px;font-weight:700;color:#1a1a1a;}</style>
</head><body><div class="receipt"><div class="brand">${logoMarkup}<div><div style="font-size:20px;font-weight:800;">ADE Apex Community</div><div class="muted">Official Payment Receipt — ADE</div></div></div><div class="badge">PAID</div><table><tr><th>Receipt reference</th><td>${receiptId}</td></tr><tr><th>Payment reference</th><td>${reference}</td></tr><tr><th>Tenant</th><td>${tenantScope}</td></tr><tr><th>Case</th><td>${caseId || "—"}</td></tr><tr><th>Quote</th><td>${quoteReference || "—"} ${quoteVersion ? `(v${quoteVersion})` : ""}</td></tr><tr><th>Plan</th><td>${plan}</td></tr><tr><th>Amount</th><td class="total">${Number(amountNgn).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}</td></tr><tr><th>Status</th><td><span class="badge">PAID</span> — verified payment</td></tr><tr><th>Paid at</th><td>${paidAt}</td></tr><tr><th>Generated at</th><td>${nowIso()}</td></tr></table><p class="muted">This receipt is issued only for verified payments. Prepared, failed or refunded payments are not receipted.</p></div></body></html>`;
  }

  async generatePdf(reference, options = {}) {
    const result = this.generateReceipt({ reference, tenantScope: options.tenantScope });
    if (result.status !== "PAID") return { ...result, pdfAvailable: false, reason: "RECEIPT_NOT_ELIGIBLE" };
    const receipt = result.receipt;
    const render = options.renderToPdf || this.renderToPdf;
    if (typeof render !== "function") {
      return { id: receipt.id, reference, status: "PAID", pdfAvailable: false, reason: "NO_RENDERER", note: "Playwright/Chromium renderer not configured; PDF not claimed.", receipt };
    }
    let buffer;
    try {
      const rendered = await render(receipt.source);
      // Buffers and typed-array views expose an underlying .buffer too. Preserve
      // their byteOffset/byteLength instead of returning the entire backing pool.
      const candidate = Buffer.isBuffer(rendered) || ArrayBuffer.isView(rendered)
        ? rendered
        : rendered?.buffer ?? rendered;
      if (Buffer.isBuffer(candidate)) {
        buffer = candidate;
      } else if (ArrayBuffer.isView(candidate)) {
        buffer = Buffer.from(candidate.buffer, candidate.byteOffset, candidate.byteLength);
      } else if (candidate instanceof ArrayBuffer) {
        buffer = Buffer.from(candidate);
      } else {
        buffer = Buffer.from(candidate ?? "");
      }
    } catch (error) {
      const rendererUnavailable = ["PROCARTA_CHROMIUM_LAUNCH_FAILED", "PROCARTA_PDF_RENDERER_DEPENDENCY_MISSING"].includes(error?.code);
      return {
        id: receipt.id, reference, status: "PAID", pdfAvailable: false,
        reason: rendererUnavailable ? "NO_RENDERER" : "RENDER_FAILED",
        error: String(error?.message || error), receipt
      };
    }
    return { id: receipt.id, reference, status: "PAID", pdfAvailable: true, pdf: buffer, contentType: "application/pdf", receipt };
  }
}

export default ProcartaPaymentReceipt;
