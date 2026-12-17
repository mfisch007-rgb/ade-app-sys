import crypto from "node:crypto";

function fail(code, detail = "") {
  const error = new Error(code + (detail ? ": " + detail : ""));
  error.code = code;
  return error;
}
function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c])).slice(0,180);
}
function color(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value) : fallback;
}

/** No-key native template compositor. Creates vector promotional artwork,
 * not AI raster synthesis; unsupported media types fail honestly. */
export class NativePromoProvider {
  constructor({ assetStore, store = null } = {}) {
    if (!assetStore || typeof assetStore.create !== "function") throw fail("MEDIA_ASSET_STORE_REQUIRED");
    this.assetStore = assetStore;
    this.store = store;
  }
  #jobKey(tenant, id) { return "media:native-render-job:v1:" + encodeURIComponent(tenant) + ":" + id; }
  async get({ tenantId, jobId } = {}) {
    const tenant = String(tenantId || "").trim().slice(0, 80);
    const id = String(jobId || "").slice(0, 120);
    if (!tenant) throw fail("MEDIA_TENANT_REQUIRED");
    if (!id || !this.store || typeof this.store.get !== "function") return null;
    const job = await this.store.get(this.#jobKey(tenant,id), null);
    if (!job || job.tenantId !== tenant) return null;
    const { tenantId: _tenantId, ...safe } = job;
    return safe;
  }
  async create({ tenantId, type="image", prompt="", options={}, createdBy=null } = {}) {
    const tenant=String(tenantId || "").trim().slice(0,80);
    if (!tenant) throw fail("MEDIA_TENANT_REQUIRED");
    if (String(type).toLowerCase() !== "image") throw fail("MEDIA_NATIVE_TYPE_NOT_SUPPORTED","ADE Native currently creates promotional images only; video/audio are not simulated.");
    const brief=String(prompt || "").trim().slice(0,1000);
    if (!brief) throw fail("MEDIA_PROMPT_REQUIRED");
    const o=options && typeof options==="object" && !Array.isArray(options) ? options : {};
    const ratio=String(o.aspectRatio || "1:1");
    const [w,h]=ratio==="16:9"?[1200,675]:ratio==="9:16"?[675,1200]:[1080,1080];
    const accent=color(o.accentColor,"#E53935"), bg=color(o.backgroundColor,"#051422"), fg=color(o.textColor,"#FFFFFF");
    const brand=escapeXml(o.brand || "ADE"), headline=escapeXml(o.headline || brief);
    const sub=escapeXml(o.subheadline || "Built to move your business forward.");
    const cta=escapeXml(o.callToAction || "LEARN MORE");
    const id="native-"+crypto.randomUUID();
    const x=Math.round(w*.07);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+
      '<rect width="'+w+'" height="'+h+'" fill="'+bg+'"/>'+
      '<circle cx="'+Math.round(w*.82)+'" cy="'+Math.round(h*.18)+'" r="'+Math.round(Math.min(w,h)*.22)+'" fill="'+accent+'" opacity=".18"/>'+
      '<path d="M0 '+Math.round(h*.78)+' L'+w+' '+Math.round(h*.58)+' L'+w+' '+h+' L0 '+h+' Z" fill="'+accent+'" opacity=".13"/>'+
      '<rect x="'+x+'" y="'+Math.round(h*.12)+'" width="'+Math.round(w*.12)+'" height="8" rx="4" fill="'+accent+'"/>'+
      '<text x="'+x+'" y="'+Math.round(h*.24)+'" fill="'+accent+'" font-family="Arial,sans-serif" font-size="'+Math.round(w*.035)+'" font-weight="700">'+brand+'</text>'+
      '<text x="'+x+'" y="'+Math.round(h*.43)+'" fill="'+fg+'" font-family="Arial,sans-serif" font-size="'+Math.round(w*.065)+'" font-weight="700">'+headline+'</text>'+
      '<text x="'+x+'" y="'+Math.round(h*.53)+'" fill="'+fg+'" opacity=".82" font-family="Arial,sans-serif" font-size="'+Math.round(w*.026)+'">'+sub+'</text>'+
      '<rect x="'+x+'" y="'+Math.round(h*.63)+'" width="'+Math.round(w*.34)+'" height="'+Math.round(h*.075)+'" rx="10" fill="'+accent+'"/>'+
      '<text x="'+Math.round(w*.24)+'" y="'+Math.round(h*.68)+'" fill="#FFFFFF" text-anchor="middle" dominant-baseline="middle" font-family="Arial,sans-serif" font-size="'+Math.round(w*.022)+'" font-weight="700">'+cta+'</text>'+
      '<text x="'+x+'" y="'+Math.round(h*.91)+'" fill="'+fg+'" opacity=".55" font-family="Arial,sans-serif" font-size="'+Math.round(w*.018)+'">ADE NATIVE DESIGN • TEMPLATE COMPOSITION</text></svg>';
    const asset=await this.assetStore.create({tenantId:tenant,name:"ade-promo-"+id+".svg",mimeType:"image/svg+xml",bytes:Buffer.from(svg,"utf8"),createdBy,description:"ADE Native promotional vector composition",trustedGeneratedSvg:true});
    const job = { id, type:"image", provider:"ADE_NATIVE", model:"ADE_VECTOR_PROMO_V1", generationMode:"TEMPLATE_COMPOSITION", status:"SUCCEEDED", outputAvailable:true, asset, tenantId:tenant, createdAt:new Date().toISOString(), note:"Real SVG promotional artwork composed locally without an external provider or key. Template-based design, not AI image synthesis." };
    if (this.store && typeof this.store.set === "function") await this.store.set(this.#jobKey(tenant,id), job);
    const { tenantId: _tenantId, ...safe } = job;
    return safe;
  }
}
export default NativePromoProvider;
