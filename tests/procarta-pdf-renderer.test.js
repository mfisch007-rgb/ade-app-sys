import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ProcartaDocumentService from "../src/procarta/ProcartaDocumentService.js";
import { renderProcartaDocumentPdf } from "../src/procarta/ProcartaPdfRenderer.js";

function durableStore() {
  const sections = {};
  return {
    readSection(name) { return structuredClone(sections[name] ?? null); },
    writeSection(name, value) { sections[name] = structuredClone(value); },
    async flush() {},
    sections
  };
}

test("PROCARTA serverless Chromium renders real, immutable, tenant-scoped PDF bytes", async () => {
  const store = durableStore();
  const service = new ProcartaDocumentService({ store, renderToPdf: renderProcartaDocumentPdf });
  const document = service.createDocument({
    category: "SOP",
    title: "Approved Operations Procedure",
    source: "Purpose\\nScope\\nAccountable role\\nProcedure and controls.",
    actor: "reviewer-1",
    tenantScope: "tenant-alpha"
  });
  service.submitForApproval({ id: document.id, actor: "reviewer-1" });
  service.approveDocument({ id: document.id, actor: "approver-2" });

  // GitHub's Linux runner has no locally installed Playwright browser. Exercise
  // the same Sparticuz path used by Vercel there; Windows developer runs keep
  // using their locally installed Chromium.
  const priorVercel = process.env.VERCEL;
  if (process.env.CI === "true" && process.platform !== "win32") process.env.VERCEL = "1";
  let result;
  try {
    result = await service.generatePdf(document.id, { tenantScope: "tenant-alpha" });
  } finally {
    if (priorVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = priorVercel;
  }
  assert.equal(result.pdfAvailable, true, "PDF render failed: " + (result.reason || "unknown") + "; " + (result.error || "no renderer error supplied"));
  assert.equal(result.contentType, "application/pdf");
  assert.ok(Buffer.isBuffer(result.pdf));
  assert.ok(result.pdf.length > 1000, "PDF must contain non-empty rendered document bytes");
  assert.equal(result.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.equal(result.artifact.immutable, true);
  assert.equal(result.artifact.documentChecksum, document.checksum);
  assert.equal(result.artifact.pdfChecksum.length, 64);
  assert.equal(result.artifact.sizeBytes, result.pdf.length);

  await assert.rejects(
    service.generatePdf(document.id, { tenantScope: "tenant-beta" }),
    /PROCARTA_DOCUMENT_NOT_FOUND/
  );

  const restarted = new ProcartaDocumentService({
    store,
    renderToPdf: async () => { throw new Error("cached immutable artifact should not be rendered again"); }
  });
  const restored = await restarted.generatePdf(document.id, { tenantScope: "tenant-alpha" });
  assert.equal(restored.artifact.pdfChecksum, result.artifact.pdfChecksum);
  assert.deepEqual(restored.pdf, result.pdf);
});

test("PROCARTA local Chromium path rejects a missing executable before launch", async () => {
  const previous = {
    vercel: process.env.VERCEL,
    awsLambda: process.env.AWS_LAMBDA_FUNCTION_VERSION,
    lambdaRoot: process.env.LAMBDA_TASK_ROOT,
    chrome: process.env.CHROME_EXECUTABLE_PATH,
    playwrightChrome: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  };
  try {
    process.env.VERCEL = "";
    delete process.env.AWS_LAMBDA_FUNCTION_VERSION;
    delete process.env.LAMBDA_TASK_ROOT;
    process.env.CHROME_EXECUTABLE_PATH = "__ADE_MISSING_CHROMIUM_EXECUTABLE__";
    delete process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    await assert.rejects(
      () => renderProcartaDocumentPdf({ title: "Missing executable path" }),
      (error) => error?.code === "PROCARTA_CHROMIUM_LAUNCH_FAILED"
        && String(error?.message || "").includes("CHROME_EXECUTABLE_NOT_FOUND")
    );
  } finally {
    for (const [key, value] of [
      ["VERCEL", previous.vercel],
      ["AWS_LAMBDA_FUNCTION_VERSION", previous.awsLambda],
      ["LAMBDA_TASK_ROOT", previous.lambdaRoot],
      ["CHROME_EXECUTABLE_PATH", previous.chrome],
      ["PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH", previous.playwrightChrome]
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("PROCARTA PDF validation preserves Buffer and typed-array byte offsets", async () => {
  const pdf = Buffer.from("%PDF-1.7\nADE offset-safe PDF\n%%EOF");
  const padded = Buffer.concat([Buffer.from("prefix"), pdf, Buffer.from("suffix")]);
  const bufferView = padded.subarray(6, padded.length - 6);
  const typedView = new Uint8Array(padded.buffer, padded.byteOffset + 6, pdf.length);

  for (const [name, renderToPdf] of [
    ["Buffer", async () => bufferView],
    ["wrapped Uint8Array", async () => ({ buffer: typedView })]
  ]) {
    const service = new ProcartaDocumentService({ store: durableStore(), renderToPdf });
    const document = service.createDocument({
      category: "SOP", title: name + " byte view", source: "Offset regression",
      actor: "reviewer", tenantScope: "tenant-offset"
    });
    service.submitForApproval({ id: document.id, actor: "reviewer" });
    service.approveDocument({ id: document.id, actor: "approver" });
    const result = await service.generatePdf(document.id, { tenantScope: "tenant-offset" });
    assert.equal(result.pdfAvailable, true, name + " must preserve the PDF view");
    assert.deepEqual(result.pdf, pdf);
    assert.equal(result.pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  }
});

test("PROCARTA NO_RENDERER is reserved for an actual Chromium launch failure", async () => {
  const makeApproved = (renderer) => {
    const service = new ProcartaDocumentService({ store: durableStore(), renderToPdf: renderer });
    const document = service.createDocument({
      category: "SOP", title: "Failure classification", source: "Controlled content",
      actor: "reviewer", tenantScope: "tenant-failure"
    });
    service.submitForApproval({ id: document.id, actor: "reviewer" });
    service.approveDocument({ id: document.id, actor: "approver" });
    return { service, document };
  };
  const launchFailure = new Error("Chromium executable could not launch");
  launchFailure.code = "PROCARTA_CHROMIUM_LAUNCH_FAILED";
  const unavailable = makeApproved(async () => { throw launchFailure; });
  const noRenderer = await unavailable.service.generatePdf(unavailable.document.id, { tenantScope: "tenant-failure" });
  assert.equal(noRenderer.reason, "NO_RENDERER");
  assert.equal(noRenderer.pdf, undefined);

  const renderFailure = makeApproved(async () => { throw new Error("page.pdf failed after browser launch"); });
  const failedRender = await renderFailure.service.generatePdf(renderFailure.document.id, { tenantScope: "tenant-failure" });
  assert.equal(failedRender.reason, "RENDER_FAILED");
  assert.notEqual(failedRender.reason, "NO_RENDERER");
});

test("Vercel serverless function explicitly bundles Sparticuz Chromium assets", () => {
  const config = JSON.parse(fs.readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const apiBuild = config.builds.find((build) => build.src === "api/index.js");
  assert.ok(apiBuild, "canonical Vercel API entrypoint must remain unchanged");
  assert.ok(
    apiBuild.config?.includeFiles?.includes("node_modules/@sparticuz/chromium/bin/**"),
    "compressed Chromium binaries and runtime libraries must be included in the serverless function"
  );
});
