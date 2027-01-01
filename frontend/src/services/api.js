const API_ROOT = '/api/v1';
export const ALLOWED_SCOPES = Object.freeze(['trading.binary', 'trading.forex', 'gaming.capabilities', 'trading_and_gaming.all']);
async function request(path, options = {}) {
  const token = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('ade_admin_token') : null;
  const headers = { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...options.headers };
  const response = await fetch(API_ROOT + path, { credentials: 'same-origin', ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || 'API_REQUEST_FAILED'); error.status = response.status; error.body = body; throw error; }
  if (body?.token && typeof sessionStorage !== 'undefined') sessionStorage.setItem('ade_admin_token', body.token);
  return body;
}
export async function fetchCapabilities() { return request('/capabilities'); }
export async function executeSearch(query) { return request('/search', { method: 'POST', body: JSON.stringify({ query }) }); }
export async function verifyPin(pin) {
  const session = await request('/account/session');
  const persona = String(session?.claims?.persona || session?.identity?.persona || '').toUpperCase();
  if (persona === 'WORKFORCE') return request('/account/pin', { method: 'POST', body: JSON.stringify({ pin }) });
  if (persona === 'ADMIN') return request('/auth/pin', { method: 'POST', body: JSON.stringify({ pin }) });
  throw new Error('PIN_STEP_UP_NOT_AVAILABLE_FOR_THIS_SESSION');
}
export async function fetchQueueStatus() { return request('/queue/status'); }
export async function fetchConnectorSessions() { return request('/connectors/sessions', { cache: 'no-store' }); }
export async function fetchMyEntitlements() { return request('/trading/entitlements/me'); }
export async function fetchAccountSession() { return request('/account/session'); }
export async function grantEntitlementScope(userId, scope) { if (!ALLOWED_SCOPES.includes(scope)) throw new Error('INVALID_SCOPE'); return request('/admin/trading/entitlements/' + encodeURIComponent(userId) + '/scopes/' + encodeURIComponent(scope), { method: 'POST' }); }
export async function revokeEntitlementScope(userId, scope) { if (!ALLOWED_SCOPES.includes(scope)) throw new Error('INVALID_SCOPE'); return request('/admin/trading/entitlements/' + encodeURIComponent(userId) + '/scopes/' + encodeURIComponent(scope), { method: 'DELETE' }); }
export async function revealConnectorSessions() { return request('/connectors/sessions/reveal', { method: 'POST', body: '{}' }); }

export async function fetchWorkforce() { return request('/workforce'); }
export async function fetchAccountableOfficers() { return request('/workforce/accountable-officers', { cache: 'no-store' }); }
export async function grantAccountableOfficer(personId) { return request('/workforce/accountable-officers/grant', { method: 'POST', body: JSON.stringify({ personId }) }); }
export async function revokeAccountableOfficer(personId) { return request('/workforce/accountable-officers/revoke', { method: 'POST', body: JSON.stringify({ personId }) }); }
export async function fetchProcartaDocuments() { return request('/procarta/documents', { cache: 'no-store' }); }
export async function approveProcartaDocument(id) { return request('/procarta/documents/' + encodeURIComponent(id) + '/approve', { method: 'POST', body: '{}' }); }
export async function fetchAuditTimeline(limit = 100) { return request('/audit?limit=' + encodeURIComponent(limit), { cache: 'no-store' }); }
export async function fetchLiveFeeds() { return request('/engagement/live-feeds', { cache: 'no-store' }); }
export async function fetchMarketSignals() { return request('/market/signals', { cache: 'no-store' }); }
export async function fetchCommercialOverview() { return request('/commercial/overview', { cache: 'no-store' }); }
export async function fetchCommercialOrganizations() { return request('/commercial/organizations', { cache: 'no-store' }); }
