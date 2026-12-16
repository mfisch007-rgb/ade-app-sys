/**
 * Tenant partitioning for Resend delivery evidence.
 * Legacy/unscoped events are quarantined and never exposed to any tenant.
 */
export function appendResendTenantEvidence(existing, evidence, limit = 1000) {
  const byTenant = Object.create(null);
  if (Array.isArray(existing)) {
    byTenant.__unassigned__ = existing;
  } else if (existing && typeof existing === "object") {
    for (const [key, value] of Object.entries(existing)) {
      if (Array.isArray(value)) byTenant[key] = value;
    }
  }
  const tenantId = String(evidence?.tenantId || "__unassigned__").slice(0, 80);
  const rows = byTenant[tenantId] || [];
  if (rows.some((row) => row?.id === evidence?.id)) {
    return { duplicate: true, store: byTenant };
  }
  byTenant[tenantId] = [...rows, evidence].slice(-Math.max(1, Number(limit) || 1000));
  return { duplicate: false, store: byTenant };
}

export function readResendTenantEvidence(existing, tenantId, limit = 50) {
  const key = String(tenantId || "default_tenant").slice(0, 80);
  // An old flat array has no trustworthy tenant attribution. Never show it
  // to the default tenant (or any other tenant); append() retains it in quarantine.
  const rows = Array.isArray(existing)
    ? []
    : Array.isArray(existing?.[key]) ? existing[key] : [];
  return rows.slice(-Math.max(1, Number(limit) || 50)).reverse();
}
