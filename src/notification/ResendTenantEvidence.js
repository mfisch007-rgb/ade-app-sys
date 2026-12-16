/**
 * Tenant partitioning for Resend delivery evidence.
 * Legacy array storage is treated as the default tenant only; it is never
 * exposed to a different authenticated tenant.
 */
export function appendResendTenantEvidence(existing, evidence, limit = 1000) {
  const byTenant = Object.create(null);
  if (Array.isArray(existing)) {
    byTenant.default_tenant = existing;
  } else if (existing && typeof existing === "object") {
    for (const [key, value] of Object.entries(existing)) {
      if (Array.isArray(value)) byTenant[key] = value;
    }
  }
  const tenantId = String(evidence?.tenantId || "default_tenant").slice(0, 80);
  const rows = byTenant[tenantId] || [];
  if (rows.some((row) => row?.id === evidence?.id)) {
    return { duplicate: true, store: byTenant };
  }
  byTenant[tenantId] = [...rows, evidence].slice(-Math.max(1, Number(limit) || 1000));
  return { duplicate: false, store: byTenant };
}

export function readResendTenantEvidence(existing, tenantId, limit = 50) {
  const key = String(tenantId || "default_tenant").slice(0, 80);
  const rows = Array.isArray(existing)
    ? (key === "default_tenant" ? existing : [])
    : Array.isArray(existing?.[key]) ? existing[key] : [];
  return rows.slice(-Math.max(1, Number(limit) || 50)).reverse();
}
