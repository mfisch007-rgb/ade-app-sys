const API_ROOT = '/api/v1';
export const ALLOWED_SCOPES = Object.freeze(['trading.binary', 'trading.forex', 'gaming.capabilities', 'trading_and_gaming.all']);
async function request(path, options = {}) {
  const token = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ade_admin_token') : null;
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...options.headers };
  const response = await fetch(API_ROOT + path, { credentials: 'same-origin', ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || 'API_REQUEST_FAILED'); error.status = response.status; error.body = body; throw error; }
  return body;
}
export async function fetchCapabilities() { return request('/capabilities'); }
export async function executeSearch(query) { return request('/search', { method: 'POST', body: JSON.stringify({ query }) }); }
export async function verifyPin(pin) { return request('/auth/pin', { method: 'POST', body: JSON.stringify({ pin }) }); }
export async function fetchQueueStatus() { return request('/queue/status'); }
export async function fetchConnectorSessions() { return request('/connectors/sessions', { cache: 'no-store' }); }
export async function fetchMyEntitlements() { return request('/trading/entitlements/me'); }
export async function fetchAccountSession() { return request('/account/session'); }
export async function grantEntitlementScope(userId, scope) { if (!ALLOWED_SCOPES.includes(scope)) throw new Error('INVALID_SCOPE'); return request('/admin/trading/entitlements/' + encodeURIComponent(userId) + '/scopes/' + encodeURIComponent(scope), { method: 'POST' }); }
export async function revokeEntitlementScope(userId, scope) { if (!ALLOWED_SCOPES.includes(scope)) throw new Error('INVALID_SCOPE'); return request('/admin/trading/entitlements/' + encodeURIComponent(userId) + '/scopes/' + encodeURIComponent(scope), { method: 'DELETE' }); }
export async function revealConnectorSessions() { return request('/connectors/sessions/reveal', { method: 'POST', body: '{}' }); }
