import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  buildScopedReferenceCacheKey,
  getOrFetchScopedReferenceData,
  invalidateReferenceCache,
  clearAllReferenceCaches,
  getReferenceCacheStats,
} from '@/lib/services/reference-cache';

const root = process.cwd();

describe('Phase 3 — Authentication & Reference Cache Optimization', () => {
  beforeEach(() => {
    clearAllReferenceCaches();
    vi.restoreAllMocks();
  });

  it('isolates cache keys by dataset, tenant, user, role, and institute and fails closed on empty scope', () => {
    // Empty tenant fails closed
    expect(buildScopedReferenceCacheKey({ dataset: 'courses', tenantId: '' })).toBeNull();

    // Category B (permission-sensitive) fails closed without userId or role
    expect(
      buildScopedReferenceCacheKey({ dataset: 'counsellors', tenantId: 'default', userId: null, role: 'admin' })
    ).toBeNull();
    expect(
      buildScopedReferenceCacheKey({ dataset: 'consultants', tenantId: 'default', userId: 'u-1', role: null })
    ).toBeNull();

    const k1 = buildScopedReferenceCacheKey({
      dataset: 'consultants',
      tenantId: 'tenant-a',
      userId: 'u-1',
      role: 'admin',
      instituteId: 'inst-1',
    });
    const k2 = buildScopedReferenceCacheKey({
      dataset: 'consultants',
      tenantId: 'tenant-b',
      userId: 'u-1',
      role: 'admin',
      instituteId: 'inst-1',
    });
    const k3 = buildScopedReferenceCacheKey({
      dataset: 'consultants',
      tenantId: 'tenant-a',
      userId: 'u-2',
      role: 'counsellor',
      instituteId: 'inst-1',
    });

    expect(k1).toBeTruthy();
    expect(k1).not.toBe(k2);
    expect(k1).not.toBe(k3);
  });

  it('deduplicates concurrent in-flight requests and caches within TTL', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return [{ id: 'crs-1', name: 'SAP FICO' }];
    };

    const [a, b, c] = await Promise.all([
      getOrFetchScopedReferenceData({ dataset: 'courses', tenantId: 'default' }, fetcher),
      getOrFetchScopedReferenceData({ dataset: 'courses', tenantId: 'default' }, fetcher),
      getOrFetchScopedReferenceData({ dataset: 'courses', tenantId: 'default' }, fetcher),
    ]);

    expect(calls).toBe(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);

    // Subsequent call hits cache
    await getOrFetchScopedReferenceData({ dataset: 'courses', tenantId: 'default' }, fetcher);
    expect(calls).toBe(1);
  });

  it('expires entries after TTL and supports targeted dataset invalidation and logout cleanup', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      return [{ call: calls }];
    };

    await getOrFetchScopedReferenceData(
      { dataset: 'courses', tenantId: 'default' },
      fetcher,
      { ttlMs: 10 }
    );
    expect(calls).toBe(1);

    await new Promise((r) => setTimeout(r, 20));
    const afterExpiry = await getOrFetchScopedReferenceData(
      { dataset: 'courses', tenantId: 'default' },
      fetcher,
      { ttlMs: 5000 }
    );
    expect(calls).toBe(2);
    expect(afterExpiry).toEqual([{ call: 2 }]);

    // Targeted invalidation
    invalidateReferenceCache('courses');
    await getOrFetchScopedReferenceData(
      { dataset: 'courses', tenantId: 'default' },
      fetcher,
      { ttlMs: 5000 }
    );
    expect(calls).toBe(3);

    // Full clear on logout
    clearAllReferenceCaches();
    expect(getReferenceCacheStats().entries).toBe(0);
  });

  it('does not poison cache on fetcher rejection', async () => {
    let attempt = 0;
    const flakyFetcher = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('Network error');
      return ['recovered'];
    };

    await expect(
      getOrFetchScopedReferenceData({ dataset: 'courses', tenantId: 'default' }, flakyFetcher)
    ).rejects.toThrow('Network error');

    const res = await getOrFetchScopedReferenceData(
      { dataset: 'courses', tenantId: 'default' },
      flakyFetcher
    );
    expect(res).toEqual(['recovered']);
    expect(attempt).toBe(2);
  });

  it('verifies AuthProvider deduplication, explicit profile columns, and logout cache clearing', () => {
    const authSrc = fs.readFileSync(
      path.join(root, 'components/providers/auth-provider.tsx'),
      'utf8'
    );
    expect(authSrc).toContain('inFlightProfileLoads');
    expect(authSrc).toContain('clearAllReferenceCaches()');
    expect(authSrc).not.toContain(".from('profiles')\n      .select('*')");

    const counsellorsSrc = fs.readFileSync(
      path.join(root, 'app/api/counsellors/route.ts'),
      'utf8'
    );
    expect(counsellorsSrc).not.toContain(".select('*')");
  });
});
