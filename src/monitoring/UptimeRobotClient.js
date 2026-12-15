/** Real UptimeRobot v3 monitor verification. */
const API_BASE = "https://api.uptimerobot.com/v3";
function normalizeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    url.hash = "";
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    const normalized = url.toString();
    return normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
  } catch { return ""; }
}
export async function verifyUptimeRobotMonitor({ apiKey, monitorId, endpoint, fetchImpl = globalThis.fetch } = {}) {
  const key = String(apiKey || "").trim();
  const id = String(monitorId || "").trim();
  const expectedUrl = normalizeUrl(endpoint);
  if (!key) throw Object.assign(new Error("UPTIMEROBOT_API_KEY_REQUIRED"), { code: "UPTIMEROBOT_API_KEY_REQUIRED" });
  if (!id) throw Object.assign(new Error("UPTIMEROBOT_MONITOR_ID_REQUIRED"), { code: "UPTIMEROBOT_MONITOR_ID_REQUIRED" });
  if (!expectedUrl) throw Object.assign(new Error("UPTIMEROBOT_ENDPOINT_INVALID"), { code: "UPTIMEROBOT_ENDPOINT_INVALID" });
  const response = await fetchImpl(API_BASE + "/monitors?limit=200", {
    method: "GET", headers: { Authorization: "Bearer " + key, Accept: "application/json" }
  });
  if (!response.ok) throw Object.assign(new Error("UptimeRobot API rejected verification (HTTP " + response.status + ")."), { code: "UPTIMEROBOT_API_REJECTED" });
  const body = await response.json();
  const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.monitors) ? body.monitors : Array.isArray(body?.results) ? body.results : [];
  const monitor = rows.find((row) => String(row?.id ?? row?.monitorId ?? "") === id);
  if (!monitor || normalizeUrl(monitor.url || monitor.target || monitor.address) !== expectedUrl) {
    throw Object.assign(new Error("The configured monitor ID was not found with ADE's exact production health URL."), { code: "UPTIMEROBOT_MONITOR_NOT_FOUND" });
  }
  return { id: String(monitor.id ?? monitor.monitorId), url: normalizeUrl(monitor.url || monitor.target || monitor.address), status: String(monitor.status ?? monitor.state ?? "UNKNOWN"), interval: monitor.interval ?? monitor.checkInterval ?? null };
}
