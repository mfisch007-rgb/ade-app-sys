/**
 * ADE PROCARTA governed document service.
 *
 * Governed document lifecycle across 13 categories. SOG, SOP and Operational
 * Policies are strictly distinct kinds. Every document carries an editable
 * source, a SHA-256 checksum, a version, and a truthful status label
 * (DRAFT / UNAPPROVED / APPROVED). Approvals are versioned and immutable:
 * an approved version is locked; editing produces a new draft version.
 *
 * Reuses existing case, pricing and storage boundaries; publishes audit
 * events through the supplied eventBus. Never fabricates a PDF: downloadable
 * PDF is produced only when a renderer (Playwright/Chromium) is available,
 * and its availability is reported truthfully.
 */
import crypto from "node:crypto";
import { nowIso } from "../capabilities/CapabilityRecord.js";
import { PROCARTA_PRICING_VERSION } from "./ProcartaPricing.js";

function fail(code, detail) {
  const e = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  e.code = code;
  return e;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

const DOCUMENT_STATUS = Object.freeze(["DRAFT", "UNAPPROVED", "APPROVED"]);

// 13 governed PROCARTA document categories. SOG, SOP and Operational Policy
// are kept strictly distinct (kinds GOVERNANCE / PROCEDURE / POLICY).
const PROCARTA_DOCUMENT_CATEGORIES = Object.freeze({
  SOG: { key: "SOG", label: "Statement of Governance", kind: "GOVERNANCE" },
  SOP: { key: "SOP", label: "Standard Operating Procedure", kind: "PROCEDURE" },
  OPERATIONAL_POLICY: { key: "OPERATIONAL_POLICY", label: "Operational Policy", kind: "POLICY" },
  PAYMENT_TERMS: { key: "PAYMENT_TERMS", label: "Payment Terms", kind: "COMMERCIAL" },
  PRICING_SCHEDULE: { key: "PRICING_SCHEDULE", label: "Pricing Schedule", kind: "COMMERCIAL" },
  RECEIPT_TEMPLATE: { key: "RECEIPT_TEMPLATE", label: "Receipt Template", kind: "COMMERCIAL" },
  ENGAGEMENT_AGREEMENT: { key: "ENGAGEMENT_AGREEMENT", label: "Engagement Agreement", kind: "COMMERCIAL" },
  DATA_PROTECTION_POLICY: { key: "DATA_PROTECTION_POLICY", label: "Data Protection Policy", kind: "POLICY" },
  SECURITY_POLICY: { key: "SECURITY_POLICY", label: "Security Policy", kind: "POLICY" },
  AUDIT_POLICY: { key: "AUDIT_POLICY", label: "Audit Policy", kind: "POLICY" },
  RETENTION_POLICY: { key: "RETENTION_POLICY", label: "Retention Policy", kind: "POLICY" },
  CHANGE_MANAGEMENT_POLICY: { key: "CHANGE_MANAGEMENT_POLICY", label: "Change Management Policy", kind: "POLICY" },
  ESCALATION_POLICY: { key: "ESCALATION_POLICY", label: "Escalation Policy", kind: "POLICY" }
});

function categoryFor(key) {
  const entry = PROCARTA_DOCUMENT_CATEGORIES[String(key || "").toUpperCase()];
  if (!entry) throw fail("PROCARTA_DOCUMENT_CATEGORY_INVALID", `unknown category: ${key}`);
  return entry;
}

function nextVersion(current, bump) {
  const parts = String(current || "1.0.0").split(".").map(Number);
  if (parts.some((p) => !Number.isFinite(p))) throw fail("PROCARTA_DOCUMENT_VERSION_INVALID", `invalid version: ${current}`);
  const [major, minor, patch] = parts;
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export class ProcartaDocumentService {
  constructor({ store = null, artifactStorage = null, eventBus = null, renderToPdf = null, strictPersistence = false } = {}) {
    this.store = store;
    this.artifactStorage = artifactStorage;
    this.strictPersistence = strictPersistence === true;
    this.eventBus = eventBus;
    // injectable PDF renderer: (document) => Buffer, Uint8Array, ArrayBuffer, or { buffer }
    this.renderToPdf = typeof renderToPdf === "function" ? renderToPdf : null;
    this.documents = new Map(); // id -> document record
    this.pdfArtifacts = new Map(); // tenant/document/version -> immutable PDF artifact
    this._hydrationError = null;
    this._hydrate();
  }

  _audit(action, fields = {}) {
    try {
      this.eventBus?.publish?.("audit.log.created", { category: "PROCARTA_DOCUMENTS", action, at: nowIso(), ...fields });
    } catch {}
  }

  _hydrate() {
    try {
      const saved = this.store?.readSection?.("procartaDocuments");
      const list = Array.isArray(saved) ? saved : [];
      for (const doc of list) {
        if (doc?.id) this.documents.set(doc.id, { ...doc, approvals: Array.isArray(doc.approvals) ? [...doc.approvals] : [] });
      }
    } catch (error) {
      this._hydrationError = error;
    }
  }

  _assertHydrated() {
    if (this._hydrationError) throw fail("PROCARTA_DOCUMENT_STATE_UNAVAILABLE", "document state could not be read; refusing to mutate or overwrite it.");
  }

  // Refresh from the canonical provider before serving tenant-scoped reads or
  // applying a mutation. This prevents warm instances from serving stale lists.
  async refresh() {
    this._assertHydrated();
    if (this.store && typeof this.store.readSectionStrictAsync === "function") {
      const saved = await this.store.readSectionStrictAsync("procartaDocuments");
      if (saved !== undefined && saved !== null && !Array.isArray(saved)) {
        throw fail("PROCARTA_DOCUMENT_STATE_INVALID", "canonical document section is not a list.");
      }
      this.documents.clear();
      for (const doc of Array.isArray(saved) ? saved : []) {
        if (doc?.id) this.documents.set(doc.id, { ...doc, approvals: Array.isArray(doc.approvals) ? [...doc.approvals] : [] });
      }
      const artifacts = await this.store.readSectionStrictAsync("procartaPdfArtifacts");
      this.pdfArtifacts.clear();
      if (artifacts && typeof artifacts === "object" && !Array.isArray(artifacts)) {
        for (const [key, value] of Object.entries(artifacts)) this.pdfArtifacts.set(key, value);
      }
    } else if (this.strictPersistence) {
      throw fail("PROCARTA_DOCUMENT_STORAGE_UNAVAILABLE", "canonical storage does not support strict refresh.");
    }
    return this.listDocuments();
  }

  _persist() {
    this._assertHydrated();
    if (this.strictPersistence && (!this.store || typeof this.store.writeSection !== "function")) {
      throw fail("PROCARTA_DOCUMENT_STORAGE_UNAVAILABLE", "canonical document storage is not writable.");
    }
    try {
      this.store?.writeSection?.("procartaDocuments", this.list());
    } catch (error) {
      throw fail("PROCARTA_DOCUMENT_STORAGE_FAILED", String(error?.message || error));
    }
  }

  categories() {
    return { ...PROCARTA_DOCUMENT_CATEGORIES };
  }

  categoryLabel(key) {
    return categoryFor(key).label;
  }

  categoryKind(key) {
    return categoryFor(key).kind;
  }

  /**
   * Create a new governed document in DRAFT state (version 1.0.0).
   * SOG, SOP and Operational Policy categories are distinct and governed alike.
   */
  createDocument({ category, title, source = "", actor = "SYSTEM", caseId = null, tenantScope = "default" } = {}) {
    this._assertHydrated();
    const cat = categoryFor(category);
    const id = `doc-${crypto.randomBytes(8).toString("hex")}`;
    const version = "1.0.0";
    const checksum = sha256(String(source || ""));
    const document = {
      id,
      category: cat.key,
      categoryLabel: cat.label,
      categoryKind: cat.kind,
      title: String(title || "").slice(0, 200),
      source: String(source || ""),
      version,
      checksum,
      status: "DRAFT",
      approvals: [],
      caseId: caseId || null,
      tenantScope: String(tenantScope || "default").trim().slice(0, 80) || "default",
      createdBy: String(actor).slice(0, 120),
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    this.documents.set(id, document);
    this._persist();
    this._audit("PROCARTA_DOCUMENT_CREATED", { documentId: id, category: cat.key, kind: cat.kind, version, actor: String(actor).slice(0, 120), caseId });
    return { ...document };
  }

  getDocument(id) {
    const document = this.documents.get(String(id || "").trim());
    return document ? this._clone(document) : null;
  }

  listDocuments() {
    return this.list().map((d) => this._clone(d));
  }

  list() {
    return [...this.documents.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  _clone(document) {
    return {
      ...document,
      source: document.source,
      approvals: Array.isArray(document.approvals) ? [...document.approvals] : []
    };
  }

  getEditableSource(id) {
    const document = this.getDocument(id);
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    return { id: document.id, version: document.version, source: document.source, checksum: document.checksum, status: document.status };
  }

  /**
   * Update the editable source of a DRAFT or UNAPPROVED document.
   * An APPROVED version is immutable: use newVersion() to derive a draft.
   * Returns the updated document with a new patch version and checksum.
   */
  updateSource({ id, source, actor = "SYSTEM" } = {}) {
    this._assertHydrated();
    const document = this.documents.get(String(id || "").trim());
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    if (document.status === "APPROVED") throw fail("PROCARTA_DOCUMENT_VERSION_LOCKED", "approved version is immutable; create a new version to edit.");
    if (document.status !== "DRAFT" && document.status !== "UNAPPROVED") throw fail("PROCARTA_DOCUMENT_NOT_EDITABLE", `document is ${document.status}`);
    const next = {
      ...document,
      source: String(source || ""),
      version: nextVersion(document.version, "patch"),
      checksum: sha256(String(source || "")),
      status: "DRAFT", // source changed: truthful label returns to DRAFT until re-submitted
      updatedBy: String(actor).slice(0, 120),
      updatedAt: nowIso()
    };
    this.documents.set(id, next);
    this._persist();
    this._audit("PROCARTA_DOCUMENT_SOURCE_UPDATED", { documentId: id, category: document.category, version: next.version, actor: String(actor).slice(0, 120) });
    return this._clone(next);
  }

  /**
   * Submit a DRAFT document for approval. Status becomes UNAPPROVED (truthful:
   * submitted, not yet approved).
   */
  submitForApproval({ id, actor = "SYSTEM" } = {}) {
    this._assertHydrated();
    const document = this.documents.get(String(id || "").trim());
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    if (document.status !== "DRAFT") throw fail("PROCARTA_DOCUMENT_NOT_DRAFT", `only DRAFT documents can be submitted; current: ${document.status}`);
    const next = { ...document, status: "UNAPPROVED", submittedAt: nowIso(), submittedBy: String(actor).slice(0, 120), updatedAt: nowIso() };
    this.documents.set(id, next);
    this._persist();
    this._audit("PROCARTA_DOCUMENT_SUBMITTED", { documentId: id, category: document.category, version: document.version, actor: String(actor).slice(0, 120) });
    return this._clone(next);
  }

  /**
   * Approve an UNAPPROVED document. Records an immutable, versioned approval
   * and locks that version's source/checksum. Status becomes APPROVED.
   */
  approveDocument({ id, actor = "SYSTEM" } = {}) {
    this._assertHydrated();
    const document = this.documents.get(String(id || "").trim());
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    if (document.status !== "UNAPPROVED") throw fail("PROCARTA_DOCUMENT_NOT_UNAPPROVED", `only UNAPPROVED documents can be approved; current: ${document.status}`);
    const approval = {
      version: document.version,
      checksum: document.checksum,
      approvedBy: String(actor).slice(0, 120),
      approvedAt: nowIso(),
      immutable: true
    };
    const next = {
      ...document,
      status: "APPROVED",
      approvals: [...document.approvals, approval],
      approvedAt: approval.approvedAt,
      updatedAt: nowIso()
    };
    this.documents.set(id, next);
    this._persist();
    this._audit("PROCARTA_DOCUMENT_APPROVED", { documentId: id, category: document.category, version: document.version, checksum: document.checksum, actor: String(actor).slice(0, 120) });
    return this._clone(next);
  }

  /**
   * Derive a new draft version from an APPROVED document. The approved version
   * remains locked and immutable; the new version starts as DRAFT.
   */
  newVersion({ id, actor = "SYSTEM", bump = "minor" } = {}) {
    this._assertHydrated();
    const document = this.documents.get(String(id || "").trim());
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    if (document.status !== "APPROVED") throw fail("PROCARTA_DOCUMENT_NOT_APPROVED", `only APPROVED documents can be versioned; current: ${document.status}`);
    const version = nextVersion(document.version, bump);
    const next = {
      ...document,
      id: `doc-${crypto.randomBytes(8).toString("hex")}`, // new document identity for the new version
      version,
      source: document.source,
      checksum: document.checksum,
      status: "DRAFT",
      approvals: [],
      createdBy: String(actor).slice(0, 120),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      derivedFrom: document.id,
      derivedFromVersion: document.version
    };
    delete next.approvedAt;
    this.documents.set(next.id, next);
    this._persist();
    this._audit("PROCARTA_DOCUMENT_VERSIONED", { documentId: next.id, derivedFrom: document.id, category: document.category, version, actor: String(actor).slice(0, 120) });
    return this._clone(next);
  }

  /**
   * Verify a document's current checksum matches its source (integrity).
   */
  verifyIntegrity(id) {
    const document = this.getDocument(id);
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    const current = sha256(document.source);
    const valid = current === document.checksum;
    return { id: document.id, version: document.version, status: document.status, checksum: document.checksum, currentChecksum: current, valid };
  }

  _pdfArtifactKey(document) {
    return JSON.stringify([document.tenantScope, document.id, document.version]);
  }

  _pdfArtifactStorageKey(document) {
    return "procarta-pdf:" + [document.tenantScope, document.id, document.version].map((part) => encodeURIComponent(String(part))).join(":");
  }

  async _readPdfArtifact(document) {
    if (this.artifactStorage && typeof this.artifactStorage.get === "function") {
      try {
        const stored = await this.artifactStorage.get(this._pdfArtifactStorageKey(document), null);
        if (stored) return stored;
        const legacy = this._readPdfArtifacts()[this._pdfArtifactKey(document)] || null;
        if (legacy) {
          await this.artifactStorage.set(this._pdfArtifactStorageKey(document), legacy);
          return legacy;
        }
        return null;
      } catch (error) {
        throw fail("PROCARTA_PDF_STORAGE_FAILED", String(error?.message || error));
      }
    }
    if (this.strictPersistence && !this.store) {
      throw fail("PROCARTA_PDF_STORAGE_UNAVAILABLE", "no canonical PDF artifact store is configured.");
    }
    return this._readPdfArtifacts()[this._pdfArtifactKey(document)] || null;
  }

  _readPdfArtifacts() {
    if (this.strictPersistence && (!this.store || typeof this.store.readSection !== "function")) {
      throw fail("PROCARTA_PDF_STORAGE_UNAVAILABLE", "canonical artifact storage is not readable.");
    }
    try {
      const stored = this.store?.readSection?.("procartaPdfArtifacts");
      if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored;
      return Object.fromEntries(this.pdfArtifacts);
    } catch (error) {
      throw fail("PROCARTA_PDF_STORAGE_FAILED", String(error?.message || error));
    }
  }

  _restorePdfArtifact(document, artifact) {
    if (!artifact || artifact.documentChecksum !== document.checksum ||
        artifact.tenantScope !== document.tenantScope ||
        artifact.documentId !== document.id ||
        artifact.version !== document.version) {
      throw fail("PROCARTA_PDF_VERSION_IMMUTABLE", "an artifact already exists for this document version with different source evidence.");
    }
    const buffer = Buffer.from(String(artifact.bytesBase64 || ""), "base64");
    if (buffer.length <= 5 || buffer.length !== Number(artifact.sizeBytes) ||
        buffer.subarray(0, 5).toString("ascii") !== "%PDF-" ||
        sha256(buffer) !== artifact.pdfChecksum) {
      throw fail("PROCARTA_PDF_ARTIFACT_INTEGRITY_FAILED");
    }
    return {
      id: document.id,
      version: document.version,
      status: document.status,
      pdfAvailable: true,
      pdf: buffer,
      contentType: "application/pdf",
      artifact: {
        storageKey: artifact.storageKey,
        documentChecksum: artifact.documentChecksum,
        pdfChecksum: artifact.pdfChecksum,
        sizeBytes: artifact.sizeBytes,
        createdAt: artifact.createdAt,
        immutable: true
      }
    };
  }

  async _persistPdfArtifact(document, buffer) {
    const key = this._pdfArtifactKey(document);
    const existing = await this._readPdfArtifact(document);
    if (existing) return this._restorePdfArtifact(document, existing);
    const artifact = {
      storageKey: key,
      tenantScope: document.tenantScope,
      documentId: document.id,
      version: document.version,
      documentChecksum: document.checksum,
      pdfChecksum: sha256(buffer),
      contentType: "application/pdf",
      sizeBytes: buffer.length,
      bytesBase64: buffer.toString("base64"),
      createdAt: nowIso(),
      immutable: true
    };
    try {
      if (this.artifactStorage && typeof this.artifactStorage.insertIfAbsent === "function") {
        const claimed = await this.artifactStorage.insertIfAbsent(this._pdfArtifactStorageKey(document), artifact);
        const stored = claimed?.claimed ? artifact : claimed?.value;
        if (!stored) throw new Error("PDF artifact claim returned no stored value");
        this.pdfArtifacts.set(key, stored);
        return this._restorePdfArtifact(document, stored);
      }
      if (this.artifactStorage && typeof this.artifactStorage.set === "function") {
        await this.artifactStorage.set(this._pdfArtifactStorageKey(document), artifact);
        const stored = await this.artifactStorage.get(this._pdfArtifactStorageKey(document), null);
        if (!stored) throw new Error("PDF artifact read-back returned no record");
        this.pdfArtifacts.set(key, stored);
        return this._restorePdfArtifact(document, stored);
      }
      if (this.store && typeof this.store.writeSection === "function") {
        const artifacts = this._readPdfArtifacts();
        artifacts[key] = artifact;
        this.store.writeSection("procartaPdfArtifacts", artifacts);
        this.pdfArtifacts.set(key, artifact);
      } else if (this.strictPersistence || this.store) {
        throw new Error("canonical document store does not support artifact writes");
      } else {
        this.pdfArtifacts.set(key, artifact);
      }
    } catch (error) {
      throw fail("PROCARTA_PDF_STORAGE_FAILED", String(error?.message || error));
    }
    return this._restorePdfArtifact(document, artifact);
  }

  /**
   * Publish only approved document versions. The tenant/document/version key
   * is immutable and stores both the PDF bytes and their SHA-256 evidence in
   * the existing canonical runtime store.
   */
  async generatePdf(id, options = {}) {
    const document = this.getDocument(id);
    if (!document) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    const tenantScope = String(options.tenantScope ?? document.tenantScope).trim();
    if (!tenantScope || tenantScope !== document.tenantScope) throw fail("PROCARTA_DOCUMENT_NOT_FOUND");
    if (document.status !== "APPROVED") throw fail("PROCARTA_DOCUMENT_NOT_APPROVED");

    const key = this._pdfArtifactKey(document);
    const storedArtifact = await this._readPdfArtifact(document);
    if (storedArtifact) return this._restorePdfArtifact(document, storedArtifact);

    const render = options.renderToPdf || this.renderToPdf;
    if (typeof render !== "function") {
      this._audit("PROCARTA_PDF_UNAVAILABLE", { documentId: id, reason: "RENDERER_NOT_CONFIGURED" });
      return { id, version: document.version, status: document.status, pdfAvailable: false, reason: "RENDERER_NOT_CONFIGURED", note: "No PDF renderer is configured; no PDF bytes were created." };
    }

    let buffer;
    try {
      const result = await render(document);
      // Buffers and typed-array views expose an underlying .buffer too. Do not
      // unwrap those views: preserve their byteOffset/byteLength so the PDF
      // header is read from the actual returned bytes, not the whole pool.
      const candidate = Buffer.isBuffer(result) || ArrayBuffer.isView(result)
        ? result
        : result?.buffer ?? result;
      if (Buffer.isBuffer(candidate)) {
        buffer = candidate;
      } else if (ArrayBuffer.isView(candidate)) {
        buffer = Buffer.from(candidate.buffer, candidate.byteOffset, candidate.byteLength);
      } else if (candidate instanceof ArrayBuffer) {
        buffer = Buffer.from(candidate);
      } else {
        buffer = Buffer.from(candidate ?? "");
      }
      if (buffer.length <= 5 || buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw fail("PROCARTA_PDF_OUTPUT_INVALID", "renderer did not return a valid PDF file.");
      }
    } catch (error) {
      const reason = error?.code === "PROCARTA_CHROMIUM_LAUNCH_FAILED" ? "NO_RENDERER" : "RENDER_FAILED";
      this._audit("PROCARTA_PDF_FAILED", { documentId: id, version: document.version, reason, error: String(error?.message || error) });
      return { id, version: document.version, status: document.status, pdfAvailable: false, reason, error: String(error?.message || error) };
    }

    const persisted = await this._persistPdfArtifact(document, buffer);
    this._audit("PROCARTA_PDF_GENERATED", {
      documentId: id,
      version: document.version,
      tenantScope,
      bytes: persisted.pdf.length,
      pdfChecksum: persisted.artifact.pdfChecksum
    });
    return persisted;
  }
}

export const PROCARTA_DOCUMENT_CATEGORY_COUNT = Object.keys(PROCARTA_DOCUMENT_CATEGORIES).length;
export default ProcartaDocumentService;
