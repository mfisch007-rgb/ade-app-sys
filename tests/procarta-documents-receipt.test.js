import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import ProcartaDocumentService from "../src/procarta/ProcartaDocumentService.js";
import ProcartaPaymentReceipt from "../src/payments/ProcartaPaymentReceipt.js";

/* ──────────────────────────────────────────────────────────────
   Stage 2 — PROCARTA governed documents + ADE payment receipt
   ────────────────────────────────────────────────────────────── */

function stubPaymentService(intent, entitlement = { plan: "PROFESSIONAL" }) {
  return {
    getIntent: () => intent,
    entitlementFor: () => entitlement
  };
}

function verifiedIntent({ reference = "ade-pay-verified", status = "GRANTED", amountKobo = 20962500, currency = "NGN", tenantScope = "default", caseId = "CASE-1", quoteReference = "ade-q-1", quoteVersion = "2026-12-17.1", grantedAt = "2026-12-18T00:00:00.000Z" } = {}) {
  return { reference, status, amountKobo, currency, tenantScope, caseId, quoteReference, quoteVersion, grantedAt, createdAt: grantedAt };
}

test("Stage 2: exposes exactly 13 governed PROCARTA categories", () => {
  const svc = new ProcartaDocumentService();
  const categories = svc.categories();
  assert.equal(Object.keys(categories).length, 13, "must be 13 categories");
  assert.equal(svc.categoryLabel("SOG"), "Statement of Governance");
  assert.equal(svc.categoryLabel("SOP"), "Standard Operating Procedure");
  assert.equal(svc.categoryLabel("OPERATIONAL_POLICY"), "Operational Policy");
});

test("Stage 2: SOG, SOP and Operational Policy are strictly distinct kinds", () => {
  const svc = new ProcartaDocumentService();
  assert.equal(svc.categoryKind("SOG"), "GOVERNANCE");
  assert.equal(svc.categoryKind("SOP"), "PROCEDURE");
  assert.equal(svc.categoryKind("OPERATIONAL_POLICY"), "POLICY");
  assert.notEqual(svc.categoryKind("SOG"), svc.categoryKind("SOP"));
  assert.notEqual(svc.categoryKind("SOG"), svc.categoryKind("OPERATIONAL_POLICY"));
  assert.notEqual(svc.categoryKind("SOP"), svc.categoryKind("OPERATIONAL_POLICY"));
  assert.throws(() => svc.categoryKind("NOPE"), /PROCARTA_DOCUMENT_CATEGORY_INVALID/);
});

test("Stage 2: createDocument is DRAFT with version 1.0.0 and SHA-256 checksum", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "SOG", title: "Governance", source: "source-content", actor: "admin" });
  assert.equal(doc.status, "DRAFT");
  assert.equal(doc.version, "1.0.0");
  assert.equal(doc.category, "SOG");
  assert.equal(doc.categoryKind, "GOVERNANCE");
  assert.equal(doc.checksum, crypto.createHash("sha256").update("source-content").digest("hex"));
  assert.equal(doc.source, "source-content");
  assert.ok(doc.id);
  assert.ok(doc.createdAt);
  const fetched = svc.getDocument(doc.id);
  assert.equal(fetched.status, "DRAFT");
  assert.equal(fetched.checksum, doc.checksum);
});

test("Stage 2: updateSource on DRAFT bumps patch version and refreshes checksum", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "SOP", title: "Procedure", source: "v1", actor: "admin" });
  const updated = svc.updateSource({ id: doc.id, source: "v2", actor: "admin" });
  assert.equal(updated.status, "DRAFT");
  assert.equal(updated.version, "1.0.1");
  assert.notEqual(updated.checksum, doc.checksum);
  assert.equal(updated.checksum, crypto.createHash("sha256").update("v2").digest("hex"));
  assert.equal(updated.source, "v2");
});

test("Stage 2: updateSource on APPROVED document is rejected (version locked)", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "OPERATIONAL_POLICY", title: "Policy", source: "v1", actor: "admin" });
  svc.submitForApproval({ id: doc.id, actor: "admin" });
  svc.approveDocument({ id: doc.id, actor: "admin" });
  assert.throws(() => svc.updateSource({ id: doc.id, source: "tampered", actor: "admin" }), /PROCARTA_DOCUMENT_VERSION_LOCKED/);
  const still = svc.getDocument(doc.id);
  assert.equal(still.status, "APPROVED");
  assert.equal(still.source, "v1");
  assert.equal(still.checksum, crypto.createHash("sha256").update("v1").digest("hex"));
});

test("Stage 2: submitForApproval marks UNAPPROVED (truthful, not approved)", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "PAYMENT_TERMS", title: "Terms", source: "terms", actor: "admin" });
  const submitted = svc.submitForApproval({ id: doc.id, actor: "admin" });
  assert.equal(submitted.status, "UNAPPROVED");
  assert.ok(submitted.submittedAt);
  assert.equal(svc.getDocument(doc.id).status, "UNAPPROVED");
});

test("Stage 2: approveDocument records an immutable, versioned approval and locks the version", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "SECURITY_POLICY", title: "Security", source: "sec-v1", actor: "admin" });
  svc.submitForApproval({ id: doc.id, actor: "admin" });
  const approved = svc.approveDocument({ id: doc.id, actor: "auditor" });
  assert.equal(approved.status, "APPROVED");
  assert.equal(approved.version, "1.0.0");
  assert.equal(approved.approvals.length, 1);
  assert.equal(approved.approvals[0].version, "1.0.0");
  assert.equal(approved.approvals[0].checksum, crypto.createHash("sha256").update("sec-v1").digest("hex"));
  assert.equal(approved.approvals[0].approvedBy, "auditor");
  assert.equal(approved.approvals[0].immutable, true);
  // the service records the approval once and never mutates it; the stored
  // record must match what was approved.
  assert.equal(svc.getDocument(doc.id).approvals[0].checksum, crypto.createHash("sha256").update("sec-v1").digest("hex"));
  assert.equal(svc.getDocument(doc.id).approvals[0].approvedBy, "auditor");
  assert.equal(svc.getDocument(doc.id).approvals[0].immutable, true);
  assert.throws(() => svc.approveDocument({ id: doc.id, actor: "auditor" }), /PROCARTA_DOCUMENT_NOT_UNAPPROVED/);
});

test("Stage 2: newVersion derives a draft from APPROVED without touching the locked version", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "RETENTION_POLICY", title: "Retention", source: "retain-v1", actor: "admin" });
  svc.submitForApproval({ id: doc.id, actor: "admin" });
  svc.approveDocument({ id: doc.id, actor: "admin" });
  const derived = svc.newVersion({ id: doc.id, actor: "admin", bump: "minor" });
  assert.equal(derived.status, "DRAFT");
  assert.equal(derived.version, "1.1.0");
  assert.notEqual(derived.id, doc.id);
  assert.equal(derived.derivedFrom, doc.id);
  assert.equal(derived.derivedFromVersion, "1.0.0");
  assert.equal(svc.getDocument(doc.id).status, "APPROVED", "original approved version remains locked");
  assert.equal(svc.getDocument(doc.id).version, "1.0.0");
  assert.equal(svc.listDocuments().length, 2);
});

test("Stage 2: verifyIntegrity reports valid checksum and flags tampering", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "AUDIT_POLICY", title: "Audit", source: "audit", actor: "admin" });
  const integrity = svc.verifyIntegrity(doc.id);
  assert.equal(integrity.valid, true);
  assert.equal(integrity.checksum, integrity.currentChecksum);
  // tamper the stored source directly
  const stored = svc.getDocument(doc.id);
  const tampered = { ...stored, source: "tampered" };
  svc.documents.set(doc.id, tampered);
  const after = svc.verifyIntegrity(doc.id);
  assert.equal(after.valid, false);
  assert.notEqual(after.checksum, after.currentChecksum);
});

test("Stage 2: generatePdf without a renderer is honest and does not claim a PDF", () => {
  const svc = new ProcartaDocumentService();
  const doc = svc.createDocument({ category: "CHANGE_MANAGEMENT_POLICY", title: "Change", source: "change", actor: "admin" });
  svc.submitForApproval({ id: doc.id, actor: "admin" });
  svc.approveDocument({ id: doc.id, actor: "approver" });
  return svc.generatePdf(doc.id).then((result) => {
    assert.equal(result.pdfAvailable, false);
    assert.equal(result.reason, "RENDERER_NOT_CONFIGURED");
    assert.ok(/no PDF bytes were created/.test(result.note || ""));
    assert.equal(result.pdf, undefined);
  });
});

test("Stage 2: generatePdf with a renderer produces a PDF and reports availability", async () => {
  const svc = new ProcartaDocumentService({ renderToPdf: async (doc) => ({ buffer: Buffer.from(`%PDF-1.4\\n${doc.id}\\n%%EOF\\n`) }) });
  const doc = svc.createDocument({ category: "ESCALATION_POLICY", title: "Escalation", source: "esc", actor: "admin" });
  svc.submitForApproval({ id: doc.id, actor: "admin" });
  svc.approveDocument({ id: doc.id, actor: "approver" });
  const result = await svc.generatePdf(doc.id);
  assert.equal(result.pdfAvailable, true);
  assert.equal(result.contentType, "application/pdf");
  assert.ok(Buffer.isBuffer(result.pdf));
  assert.equal(result.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
});

test("Stage 2: unknown document is rejected across operations", () => {
  const svc = new ProcartaDocumentService();
  assert.equal(svc.getDocument("doc-missing"), null);
  assert.throws(() => svc.updateSource({ id: "doc-missing", source: "x" }), /PROCARTA_DOCUMENT_NOT_FOUND/);
  assert.rejects(svc.generatePdf("doc-missing"), /PROCARTA_DOCUMENT_NOT_FOUND/);
});

test("Stage 2: receipt is PAID only for verified payments and embeds the ADE logo", () => {
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(verifiedIntent()) });
  const result = receiptSvc.generateReceipt({ reference: "ade-pay-verified" });
  assert.equal(result.status, "PAID");
  assert.equal(result.receipt.status, "PAID");
  assert.equal(result.receipt.amountKobo, 20962500);
  assert.equal(result.receipt.amountNgn, 209625);
  assert.equal(result.receipt.currency, "NGN");
  assert.equal(result.receipt.logoEmbedded, true);
  assert.ok(result.receipt.source.includes("data:image/png;base64,"), "logo must be embedded for verified payments");
  assert.ok(result.receipt.source.includes('<span class="badge">PAID</span>'));
  assert.ok(result.receipt.source.includes("ade-pay-verified"));
});

test("Stage 2: receipt is not generated for a PREPARED intent (no silent overwrite)", () => {
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(verifiedIntent({ status: "PREPARED", amountKobo: 0 })) });
  const result = receiptSvc.generateReceipt({ reference: "ade-pay-prepared" });
  assert.equal(result.status, "RECEIPT_NOT_ELIGIBLE");
  assert.ok(/not verified/.test(result.reason));
  assert.equal(result.receipt, undefined);
  assert.equal(receiptSvc.getReceipt("ade-pay-prepared"), null);
});

test("Stage 2: receipt is not generated for a failed or refunded intent", () => {
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(verifiedIntent({ status: "REVOKED", amountKobo: 20962500 })) });
  const failed = receiptSvc.generateReceipt({ reference: "ade-pay-failed" });
  assert.equal(failed.status, "RECEIPT_NOT_ELIGIBLE");
  assert.equal(receiptSvc.listReceipts().length, 0);
});

test("Stage 2: receipt is idempotent for the same verified reference", () => {
  const intent = verifiedIntent({ reference: "ade-pay-idem" });
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(intent) });
  const first = receiptSvc.generateReceipt({ reference: "ade-pay-idem" });
  const second = receiptSvc.generateReceipt({ reference: "ade-pay-idem" });
  assert.equal(second.duplicate, true);
  assert.equal(second.receipt.id, first.receipt.id);
  assert.equal(receiptSvc.listReceipts().length, 1);
});

test("Stage 2: receipt survives restart and is isolated by tenant", () => {
  const sections = {};
  const store = {
    readSection(key) { return sections[key] ?? null; },
    writeSection(key, value) { sections[key] = structuredClone(value); }
  };
  const intent = verifiedIntent({ reference: "ade-pay-durable", tenantScope: "tenant-a" });
  const paymentService = stubPaymentService(intent);
  const firstService = new ProcartaPaymentReceipt({ paymentService, store });
  const first = firstService.generateReceipt({ reference: intent.reference, tenantScope: "tenant-a" });
  const restarted = new ProcartaPaymentReceipt({ paymentService, store });
  assert.equal(restarted.getReceipt(intent.reference, "tenant-a").id, first.receipt.id);
  assert.equal(restarted.getReceipt(intent.reference, "tenant-b"), null);
  assert.equal(restarted.listReceipts("tenant-b").length, 0);
});

test("Stage 2: receipt PDF is not claimed without a renderer", async () => {
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(verifiedIntent()) });
  const result = await receiptSvc.generatePdf("ade-pay-verified");
  assert.equal(result.status, "PAID");
  assert.equal(result.pdfAvailable, false);
  assert.equal(result.reason, "NO_RENDERER");
  assert.equal(result.pdf, undefined);
});

test("Stage 2: receipt PDF is produced when a renderer is supplied", async () => {
  const receiptSvc = new ProcartaPaymentReceipt({ paymentService: stubPaymentService(verifiedIntent()), renderToPdf: async (source) => Buffer.from(`RECEIPT-PDF-${source.slice(0, 8)}`) });
  const result = await receiptSvc.generatePdf("ade-pay-verified");
  assert.equal(result.pdfAvailable, true);
  assert.equal(result.contentType, "application/pdf");
  assert.ok(Buffer.isBuffer(result.pdf));
  assert.ok(result.receipt.logoEmbedded);
});

test("Stage 2: missing reference and missing payment service are rejected", () => {
  assert.throws(() => new ProcartaPaymentReceipt({}).generateReceipt({}), /PAYMENT_REFERENCE_REQUIRED/);
  assert.throws(() => new ProcartaPaymentReceipt({ paymentService: null }).generateReceipt({ reference: "x" }), /PAYMENT_SERVICE_UNAVAILABLE/);
});

before(async () => { });
after(async () => { });

test("Receipt PDF renderer returns real PDF bytes and rejects cross-tenant, unpaid, missing and survives restart", async () => {
  const sections = {};
  const store = {
    readSection(key) { return sections[key] ?? null; },
    writeSection(key, value) { sections[key] = structuredClone(value); }
  };
  const intents = new Map([
    ["paid-a", verifiedIntent({ reference: "paid-a", tenantScope: "tenant-a" })],
    ["unpaid-a", verifiedIntent({ reference: "unpaid-a", tenantScope: "tenant-a", status: "PREPARED", amountKobo: 0 })]
  ]);
  const paymentService = {
    getIntent: (reference) => intents.get(reference) || null,
    entitlementFor: () => ({ plan: "PROFESSIONAL" })
  };
  const renderer = async () => Buffer.from("%PDF-1.4\\nreceipt\\n%%EOF\\n");
  const service = new ProcartaPaymentReceipt({ paymentService, store, renderToPdf: renderer });
  const pdf = await service.generatePdf("paid-a", { tenantScope: "tenant-a" });
  assert.equal(pdf.pdfAvailable, true);
  assert.equal(pdf.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  await assert.rejects(service.generatePdf("paid-a", { tenantScope: "tenant-b" }), /PAYMENT_INTENT_TENANT_MISMATCH/);
  assert.equal((await service.generatePdf("unpaid-a", { tenantScope: "tenant-a" })).status, "RECEIPT_NOT_ELIGIBLE");
  assert.equal((await service.generatePdf("missing-a", { tenantScope: "tenant-a" })).status, "RECEIPT_NOT_ELIGIBLE");
  const restarted = new ProcartaPaymentReceipt({ paymentService, store, renderToPdf: renderer });
  assert.equal(restarted.getReceipt("paid-a", "tenant-a").status, "PAID");
  assert.equal(restarted.getReceipt("paid-a", "tenant-b"), null);
});


test("PROCARTA production mode refuses document writes without the canonical store", () => {
  const svc = new ProcartaDocumentService({ strictPersistence: true });
  assert.throws(
    () => svc.createDocument({ category: "SOP", title: "Must not silently disappear", source: "test" }),
    /PROCARTA_DOCUMENT_STORAGE_UNAVAILABLE/
  );
});

test("PROCARTA refresh rehydrates document records from the canonical store", async () => {
  const sections = { procartaDocuments: [], procartaPdfArtifacts: {} };
  const store = {
    readSection(key) { return sections[key]; },
    writeSection(key, value) { sections[key] = structuredClone(value); },
    async readSectionStrictAsync(key) { return structuredClone(sections[key]); }
  };
  const first = new ProcartaDocumentService({ store, strictPersistence: true });
  const created = first.createDocument({ category: "SOP", title: "Durable SOP", source: "Step one" });
  const second = new ProcartaDocumentService({ store, strictPersistence: true });
  await second.refresh();
  assert.equal(second.getDocument(created.id).title, "Durable SOP");
  assert.equal(second.listDocuments().length, 1);
});

test("PROCARTA PDF artifact is recovered from canonical storage after service recreation", async () => {
  const sections = { procartaDocuments: [], procartaPdfArtifacts: {} };
  const store = {
    readSection(key) { return sections[key]; },
    writeSection(key, value) { sections[key] = structuredClone(value); },
    async readSectionStrictAsync(key) { return structuredClone(sections[key]); }
  };
  const first = new ProcartaDocumentService({
    store, strictPersistence: true,
    renderToPdf: async () => Buffer.from("%PDF-1.4\\nDurable artifact\\n%%EOF\\n")
  });
  const draft = first.createDocument({ category: "SOP", title: "Approved SOP", source: "Evidence" });
  first.submitForApproval({ id: draft.id });
  first.approveDocument({ id: draft.id });
  const generated = await first.generatePdf(draft.id, { tenantScope: "default" });
  assert.equal(generated.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  const second = new ProcartaDocumentService({ store, strictPersistence: true });
  await second.refresh();
  const restored = await second.generatePdf(draft.id, { tenantScope: "default", renderToPdf: async () => { throw new Error("renderer must not be called"); } });
  assert.equal(restored.pdfChecksum || restored.artifact.pdfChecksum, generated.artifact.pdfChecksum);
  assert.equal(restored.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
});


test("PROCARTA stores PDF artifacts under a separate durable provider key", async () => {
  const sections = { procartaDocuments: [], procartaPdfArtifacts: {} };
  const artifacts = new Map();
  const store = {
    readSection(key) { return sections[key]; },
    writeSection(key, value) { sections[key] = structuredClone(value); },
    async readSectionStrictAsync(key) { return structuredClone(sections[key]); }
  };
  const artifactStorage = {
    async get(key, fallback = null) { return artifacts.has(key) ? structuredClone(artifacts.get(key)) : fallback; },
    async set(key, value) { artifacts.set(key, structuredClone(value)); return value; },
    async insertIfAbsent(key, value) {
      if (artifacts.has(key)) return { claimed: false, value: structuredClone(artifacts.get(key)) };
      artifacts.set(key, structuredClone(value));
      return { claimed: true, value };
    }
  };
  const svc = new ProcartaDocumentService({
    store, artifactStorage, strictPersistence: true,
    renderToPdf: async () => Buffer.from("%PDF-1.4\\nSeparate artifact\\n%%EOF\\n")
  });
  const doc = svc.createDocument({ category: "SOP", title: "PDF artifact", source: "Approved content" });
  svc.submitForApproval({ id: doc.id });
  svc.approveDocument({ id: doc.id });
  const pdf = await svc.generatePdf(doc.id, { tenantScope: "default" });
  assert.equal(pdf.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal(artifacts.size, 1);
  assert.match([...artifacts.keys()][0], /^procarta-pdf:/);
  assert.equal(sections.procartaPdfArtifacts && Object.keys(sections.procartaPdfArtifacts).length, 0);
});
