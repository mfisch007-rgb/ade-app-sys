import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const css = fs.readFileSync(new URL("../public/ade-design-system.css", import.meta.url), "utf8");
const home = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const admin = fs.readFileSync(new URL("../public/admin/index.html", import.meta.url), "utf8");

function cssBraceBalance(source) {
  let depth = 0;
  let minimum = 0;
  let state = "code";
  let quote = "";
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (state === "comment") {
      if (char === "*" && next === "/") {
        state = "code";
        index += 1;
      }
      continue;
    }
    if (state === "string") {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === quote) state = "code";
      continue;
    }
    if (char === "/" && next === "*") {
      state = "comment";
      index += 1;
      continue;
    }
    if (char === "'" || char === '"') {
      state = "string";
      quote = char;
      continue;
    }
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      minimum = Math.min(minimum, depth);
    }
  }
  return { depth, minimum, state };
}

test("ADE design system: both public and admin surfaces load the shared stylesheet", () => {
  assert.ok(home.includes('href="/ade-design-system.css"'));
  assert.ok(admin.includes('href="/ade-design-system.css"'));
});

test("ADE design system: stylesheet has balanced blocks, strings and comments", () => {
  assert.deepEqual(cssBraceBalance(css), { depth: 0, minimum: 0, state: "code" });
});

test("ADE design system: enterprise public-shell refinements remain scoped and present", () => {
  for (const marker of [
    "ADE APEX — enterprise visual hierarchy and responsive polish",
    "ADE APEX — final cascade reconciliation",
    ".app .sectionHead",
    ".app .heroMain",
    ".app .product",
    ".app .footerInner",
    ".app .mobileMenu",
    "[data-theme=\"dark\"] .app .card"
  ]) {
    assert.ok(css.includes(marker), `missing public design-system marker: ${marker}`);
  }
});

test("ADE design system: admin console refinements remain isolated from the public shell", () => {
  for (const marker of [
    "ADE APEX — admin command console cohesion",
    "body > header",
    "body > .tabs",
    "body > main#app"
  ]) {
    assert.ok(css.includes(marker), `missing admin design-system marker: ${marker}`);
  }
  assert.ok(css.includes("body > main#app .card"));
});

test("ADE design system: responsive and reduced-motion contracts remain present", () => {
  for (const marker of [
    "@media (max-width: 1180px)",
    "@media (max-width: 900px)",
    "@media (max-width: 720px)",
    "@media (max-width: 480px)",
    "@media (prefers-reduced-motion: reduce)"
  ]) {
    assert.ok(css.includes(marker), `missing responsive/accessibility marker: ${marker}`);
  }
  assert.ok(css.includes("min-height: 42px"));
});


test("ADE design system: admin content is width-contained and dark identity text remains readable", () => {
  assert.ok(css.includes("body > main#app.grid > *"));
  assert.ok(css.includes("body > main#app.grid table"));
  assert.ok(css.includes('[data-theme="dark"] .app .topMottoLine'));
  assert.ok(css.includes('[data-theme="dark"] .app .topIdentity .idSub'));
});

test("ADE production storage diagnostic: script syntax is valid without contacting production", () => {
  const scriptPath = fileURLToPath(new URL("../scripts/verify-production-storage.mjs", import.meta.url));
  assert.doesNotThrow(() => {
    execFileSync(process.execPath, ["--check", scriptPath], { stdio: "pipe" });
  });
});
