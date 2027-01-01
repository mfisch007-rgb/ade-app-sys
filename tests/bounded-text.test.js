import test from "node:test";
import assert from "node:assert/strict";
import { boundedText } from "../src/utils/boundedText.js";

test("boundedText trims surrounding whitespace and preserves text", () => {
  assert.equal(boundedText("  recovery checkpoint  ", 160), "recovery checkpoint");
});

test("boundedText enforces the requested maximum length", () => {
  assert.equal(boundedText("abcdefgh", 5), "abcde");
});

test("boundedText returns null for non-string input", () => {
  assert.equal(boundedText(undefined), null);
  assert.equal(boundedText(null), null);
  assert.equal(boundedText(42), null);
  assert.equal(boundedText({ reason: "checkpoint" }), null);
});

test("boundedText uses the default maximum length", () => {
  assert.equal(boundedText("x".repeat(2100)).length, 2000);
});
