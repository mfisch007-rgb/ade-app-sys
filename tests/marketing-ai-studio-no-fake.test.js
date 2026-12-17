import { test } from "node:test";
import assert from "node:assert/strict";
import MarketingAIStudio from "../src/modules/MarketingAIStudio.js";

test("legacy MarketingAIStudio never fabricates a video URL when providers are unconfigured", async () => {
  const published = [];
  const studio = new MarketingAIStudio({ eventBus: { async publish(topic, payload) { published.push({ topic, payload }); } } });
  const result = await studio.generateMediaAsset({ title: "ADE campaign", provider: "unitool.ai" });
  assert.equal(result.status, "FAILED");
  assert.match(result.error, /MARKETING_PROVIDER_CREDENTIALS_REQUIRED/);
  assert.equal(result.videoUrl, undefined);
  assert.equal(published.some((event) => event.topic === "marketing.video.generated"), false);
});

test("legacy MarketingAIStudio refuses unimplemented Google and fallback video adapters", async () => {
  const studio = new MarketingAIStudio();
  const google = await studio.generateMediaAsset({ provider: "google" });
  const fallback = await studio.generateMediaAsset({ provider: "ade-native" });
  assert.equal(google.status, "FAILED");
  assert.match(google.error, /MARKETING_PROVIDER_NOT_IMPLEMENTED/);
  assert.equal(fallback.status, "FAILED");
  assert.match(fallback.error, /MARKETING_NATIVE_VIDEO_NOT_AVAILABLE/);
});
