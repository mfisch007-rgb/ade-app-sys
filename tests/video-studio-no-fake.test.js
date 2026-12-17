import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const VideoStudioEngine = require("../media/VideoStudioEngine.js");

test("legacy VideoStudioEngine never reports RENDERED without producing a file", () => {
  const engine = new VideoStudioEngine();
  assert.throws(() => engine.renderAsset("video"), (error) => {
    assert.equal(error.code, "MEDIA_RENDER_PIPELINE_NOT_CONFIGURED");
    assert.match(error.message, /no video\/audio\/image file was produced/);
    return true;
  });
});
