const CRM_SUMMARY_CACHE_TTL_MS = 15_000;
const crmSummaryCache = new Map<string, { payload: any; expiresAt: number }>();

export function getCachedCrmSummary(cacheKey: string): any | undefined {
  const cached = crmSummaryCache.get(cacheKey);
  if (!cached) return undefined;
  if (Date.now() > cached.expiresAt) {
    crmSummaryCache.delete(cacheKey);
    return undefined;
  }
  return cached.payload;
}

export function setCachedCrmSummary(cacheKey: string, payload: any): void {
  if (crmSummaryCache.size > 200) crmSummaryCache.clear();
  crmSummaryCache.set(cacheKey, {
    payload,
    expiresAt: Date.now() + CRM_SUMMARY_CACHE_TTL_MS,
  });
}

export function invalidateCrmSummaryCache(tenantId?: string): void {
  if (!tenantId) {
    crmSummaryCache.clear();
    return;
  }
  const prefix = `${tenantId}:`;
  for (const key of Array.from(crmSummaryCache.keys())) {
    if (key.startsWith(prefix)) {
      crmSummaryCache.delete(key);
    }
  }
}
