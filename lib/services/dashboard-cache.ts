const ENHANCEMENTS_CACHE_TTL_MS = 15_000;
const enhancementsCache = new Map<string, { payload: any; expiresAt: number }>();

export function getCachedDashboardEnhancements(key: string): any | null {
  const cached = enhancementsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }
  if (cached) {
    enhancementsCache.delete(key);
  }
  return null;
}

export function setCachedDashboardEnhancements(key: string, payload: any): void {
  enhancementsCache.set(key, {
    payload,
    expiresAt: Date.now() + ENHANCEMENTS_CACHE_TTL_MS,
  });
}

export function clearDashboardEnhancementsCache(): void {
  enhancementsCache.clear();
}
