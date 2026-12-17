export class VideoStudioEngine {
  renderAsset(assetType) {
    const error = new Error("MEDIA_RENDER_PIPELINE_NOT_CONFIGURED: no video/audio/image file was produced.");
    error.code = "MEDIA_RENDER_PIPELINE_NOT_CONFIGURED";
    error.assetType = String(assetType || "unknown").slice(0, 40);
    throw error;
  }
}
export default VideoStudioEngine;
