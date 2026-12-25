import fs from "node:fs";

/**
 * Serverless-safe PROCARTA PDF renderer.
 * The HTML shell is the canonical ADE document template; source content is
 * escaped before insertion so document text cannot execute in the renderer.
 */
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

export const PROCARTA_PDF_TEMPLATE_VERSION = "1.0.0";

export function buildProcartaDocumentHtml(document) {
  const title = escapeHtml(document?.title || "PROCARTA Document");
  const category = escapeHtml(document?.categoryLabel || document?.category || "DOCUMENT");
  const status = escapeHtml(document?.status || "DRAFT");
  const version = escapeHtml(document?.version || "1.0.0");
  const id = escapeHtml(document?.id || "");
  const checksum = escapeHtml(document?.checksum || "");
  const tenant = escapeHtml(document?.tenantScope || "");
  const source = escapeHtml(document?.source || "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${title}</title>
<style>
  @page { size: A4; margin: 18mm 17mm 20mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #172536; font: 10.5pt/1.55 Arial, Helvetica, sans-serif; }
  header { border-bottom: 3px solid #102c4a; padding: 0 0 13px; margin-bottom: 25px; }
  .brand { color: #102c4a; font-size: 18pt; font-weight: 700; letter-spacing: 2px; }
  .subbrand { color: #637487; font-size: 8pt; letter-spacing: 1.2px; margin-top: 3px; }
  h1 { color: #102c4a; font-size: 21pt; line-height: 1.2; margin: 0 0 8px; }
  .meta { color: #5c6d7e; font-size: 8.5pt; margin: 0 0 22px; }
  .status { display: inline-block; border: 1px solid #9aa9b7; border-radius: 3px; padding: 2px 7px; margin-left: 7px; }
  .content { white-space: pre-wrap; overflow-wrap: anywhere; font: 10pt/1.65 Arial, Helvetica, sans-serif; }
  footer { position: fixed; bottom: -12mm; left: 0; right: 0; border-top: 1px solid #d6dee6; padding-top: 6px; color: #718092; font-size: 7pt; }
  .checksum { overflow-wrap: anywhere; }
</style>
</head>
<body>
<header><div class="brand">ADE</div><div class="subbrand">PROCARTA · GOVERNED BUSINESS DOCUMENT</div></header>
<main>
  <h1>${title}</h1>
  <p class="meta">${category} · VERSION ${version}<span class="status">${status}</span></p>
  <section class="content">${source}</section>
</main>
<footer>Document ${id} · Tenant ${tenant} · Template ${PROCARTA_PDF_TEMPLATE_VERSION}<br><span class="checksum">Content SHA-256: ${checksum}</span></footer>
</body>
</html>`;
}

export async function renderProcartaDocumentPdf(document) {
  let playwright;
  let serverlessChromium;
  try {
    [playwright, serverlessChromium] = await Promise.all([
      import("playwright-core"),
      import("@sparticuz/chromium")
    ]);
  } catch (error) {
    error.code = "PROCARTA_PDF_RENDERER_DEPENDENCY_MISSING";
    throw error;
  }

  const isServerless = Boolean(
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_VERSION ||
    process.env.LAMBDA_TASK_ROOT
  );
  const chromium = serverlessChromium?.default || serverlessChromium;
  let browser;
  try {
    let executablePath =
      process.env.CHROME_EXECUTABLE_PATH ||
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
      "";
    let launchArgs = ["--no-sandbox", "--disable-setuid-sandbox"];

    if (isServerless) {
      if (!chromium || typeof chromium.executablePath !== "function") {
        throw new Error("SPARTICUZ_CHROMIUM_UNAVAILABLE");
      }
      executablePath = await chromium.executablePath();
      launchArgs = chromium.args;
    } else if (executablePath && !fs.existsSync(executablePath)) {
      throw new Error(`CHROME_EXECUTABLE_NOT_FOUND: ${executablePath}`);
    }

    const launchOptions = {
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      ...(isServerless ? { args: launchArgs } : {})
    };
    browser = await playwright.chromium.launch(launchOptions);
  } catch (error) {
    error.code = "PROCARTA_CHROMIUM_LAUNCH_FAILED";
    throw error;
  }

  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1800 },
      deviceScaleFactor: 1
    });
    await page.setContent(buildProcartaDocumentHtml(document), { waitUntil: "load" });
    const bytes = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
      margin: { top: "18mm", right: "17mm", bottom: "20mm", left: "17mm" }
    });
    return Buffer.from(bytes);
  } finally {
    await browser.close().catch(() => {});
  }
}
