export type ReferenceDatasetName =
  | 'courses'
  | 'institutes'
  | 'counsellors'
  | 'consultants';

export interface ReferenceCacheScope {
  dataset: ReferenceDatasetName;
  tenantId: string;
  userId?: string | null;
  role?: string | null;
  instituteId?: string | null;
  params?: Record<string, string | number | boolean | null | undefined>;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const DEFAULT_TTLS_MS: Record<ReferenceDatasetName, number> = {
  courses: 5 * 60 * 1000,      // Category A: 5 minutes
  institutes: 5 * 60 * 1000,   // Category B: 5 minutes, user+tenant+role scoped
  counsellors: 2 * 60 * 1000,  // Category B: 2 minutes, user+tenant+role scoped
  consultants: 2 * 60 * 1000,  // Category B: 2 minutes, user+tenant+institute+role scoped
};

const PERMISSION_SENSITIVE_DATASETS = new Set<ReferenceDatasetName>([
  'institutes',
  'counsellors',
  'consultants',
]);

const valueCache = new Map<string, CacheEntry<unknown>>();
const inFlightCache = new Map<string, Promise<unknown>>();

export function buildScopedReferenceCacheKey(scope: ReferenceCacheScope): string | null {
  const tenant = (scope.tenantId || '').trim();
  if (!tenant) return null;

  if (PERMISSION_SENSITIVE_DATASETS.has(scope.dataset)) {
    if (!scope.userId || !scope.role) {
      // Fail closed: never share or cache permission-sensitive data without verified user & role
      return null;
    }
  }

  const normalizedParams = scope.params
    ? Object.keys(scope.params)
        .sort()
        .map((k) => `${k}=${String(scope.params![k] ?? '')}`)
        .join('&')
    : '';

  return [
    `ds:${scope.dataset}`,
    `t:${tenant}`,
    `u:${scope.userId || 'anon'}`,
    `r:${scope.role || 'none'}`,
    `i:${scope.instituteId || 'all'}`,
    `p:${normalizedParams}`,
  ].join('|');
}

export async function getOrFetchScopedReferenceData<T>(
  scope: ReferenceCacheScope,
  fetcher: () => Promise<T>,
  options: { ttlMs?: number; forceRefresh?: boolean } = {}
): Promise<T> {
  const key = buildScopedReferenceCacheKey(scope);
  if (!key) {
    // Fail closed: bypass cache when authorization scope is incomplete
    return fetcher();
  }

  const now = Date.now();
  if (!options.forceRefresh) {
    const cached = valueCache.get(key) as CacheEntry<T> | undefined;
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
    const existingFlight = inFlightCache.get(key) as Promise<T> | undefined;
    if (existingFlight) {
      return existingFlight;
    }
  }

  const ttlMs = options.ttlMs ?? DEFAULT_TTLS_MS[scope.dataset];
  const promise = fetcher()
    .then((result) => {
      valueCache.set(key, {
        value: result,
        expiresAt: Date.now() + ttlMs,
      });
      return result;
    })
    .finally(() => {
      inFlightCache.delete(key);
    });

  inFlightCache.set(key, promise);
  return promise;
}

export function invalidateReferenceCache(dataset?: ReferenceDatasetName): void {
  if (!dataset) {
    clearAllReferenceCaches();
    return;
  }
  const prefix = `ds:${dataset}|`;
  for (const key of Array.from(valueCache.keys())) {
    if (key.startsWith(prefix)) valueCache.delete(key);
  }
  for (const key of Array.from(inFlightCache.keys())) {
    if (key.startsWith(prefix)) inFlightCache.delete(key);
  }
}

export function clearAllReferenceCaches(): void {
  valueCache.clear();
  inFlightCache.clear();
}

export function getReferenceCacheStats(): { entries: number; inFlight: number } {
  return {
    entries: valueCache.size,
    inFlight: inFlightCache.size,
  };
}
