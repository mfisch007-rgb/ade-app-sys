import { test } from "node:test";
import assert from "node:assert/strict";
import NativePromoProvider from "../src/media/NativePromoProvider.js";

test("ADE Native creates real tenant-scoped promotional SVG artwork without provider credentials", async () => {
  let saved=null;
  const provider=new NativePromoProvider({assetStore:{async create(input){saved=input;return {assetId:"asset-a",name:input.name,mimeType:input.mimeType,bytes:input.bytes.length};}}});
  const result=await provider.create({tenantId:"org-a",prompt:"Reduce operational waste",options:{brand:"ADE",aspectRatio:"16:9",headline:"Run smarter operations"}});
  assert.equal(result.status,"SUCCEEDED");
  assert.equal(result.outputAvailable,true);
  assert.equal(result.provider,"ADE_NATIVE");
  assert.equal(saved.tenantId,"org-a");
  assert.equal(saved.mimeType,"image/svg+xml");
  assert.equal(saved.trustedGeneratedSvg,true);
  assert.match(saved.bytes.toString("utf8"),/^<svg/);
  assert.match(saved.bytes.toString("utf8"),/Run smarter operations/);
});
test("ADE Native rejects video rather than claiming a fake render", async () => {
  const provider=new NativePromoProvider({assetStore:{async create(){throw new Error("should not run");}}});
  await assert.rejects(provider.create({tenantId:"org-a",type:"video",prompt:"promo"}),/MEDIA_NATIVE_TYPE_NOT_SUPPORTED/);
});
test("ADE Native escapes prompt markup", async () => {
  let saved;
  const provider=new NativePromoProvider({assetStore:{async create(input){saved=input;return {assetId:"x"};}}});
  await provider.create({tenantId:"org-a",prompt:'<script>alert("x")</script>'});
  assert.equal(saved.bytes.toString("utf8").includes("<script>"),false);
  assert.equal(saved.bytes.toString("utf8").includes("&lt;script&gt;"),true);
});
