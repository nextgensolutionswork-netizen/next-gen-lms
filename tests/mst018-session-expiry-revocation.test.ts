import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  clearRevokedAuthSessionsForTest,
  generateAuthCookieSignatureSync,
  getSessionRevocationKey,
  isAuthSessionExpired,
  isAuthSessionRevoked,
  isAuthSessionRevokedPersistent,
  revokeAuthSession,
  revokeAuthSessionPersistent,
} from '@/lib/security/auth-cookie';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { store } from '@/lib/services/data-store';

describe('MST-018 — Persistent Session Expiry & Distributed Revocation', () => {
  const TEST_USER = {
    id: 'usr-mst018-test',
    email: 'mst018@test.local',
    full_name: 'MST018 User',
    role: 'admin' as const,
    tenant_id: 'default',
    is_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  let savedUsers: typeof store.users;

  beforeEach(() => {
    clearRevokedAuthSessionsForTest();
    savedUsers = [...store.users];
    store.users.push(TEST_USER);
  });

  afterEach(() => {
    vi.doUnmock('@/lib/supabase/db');
    vi.doUnmock('@/lib/supabase/admin');
    vi.restoreAllMocks();
    clearRevokedAuthSessionsForTest();
    store.users = savedUsers;
  });

  const makeSignedReq = (payloadObj: Record<string, unknown>, url = 'http://localhost:3000/api/auth/logout') => {
    const encoded = encodeURIComponent(JSON.stringify(payloadObj));
    const sig = generateAuthCookieSignatureSync(encoded);
    return {
      encoded,
      sig,
      request: new NextRequest(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          cookie: `${AUTH_COOKIE_NAME}=${encoded}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
        },
      }),
    };
  };

  it('isAuthSessionExpired() rejects past, zero, negative, and non-numeric exp values and accepts future exp', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(isAuthSessionExpired({ exp: now - 10 })).toBe(true);
    expect(isAuthSessionExpired({ exp: now })).toBe(true);
    expect(isAuthSessionExpired({ exp: 0 })).toBe(true);
    expect(isAuthSessionExpired({ exp: -100 })).toBe(true);
    expect(isAuthSessionExpired({ exp: 'not-a-number' })).toBe(true);
    expect(isAuthSessionExpired({ exp: now + 3600 })).toBe(false);
    expect(isAuthSessionExpired({})).toBe(false);
  });

  it('authenticatePaymentRequest() rejects an expired session even when HMAC signature is valid', async () => {
    const now = Math.floor(Date.now() / 1000);
    const { request } = makeSignedReq(
      { id: TEST_USER.id, email: TEST_USER.email, role: TEST_USER.role, exp: now - 60, jti: 'jti-expired-1' },
      'http://localhost:3000/api/fees/payments'
    );
    await expect(authenticatePaymentRequest(request)).rejects.toThrow(/expired|revoked/i);
  });

  it('logout revokes the active session jti so replaying the exact cookie+signature is rejected', async () => {
    const now = Math.floor(Date.now() / 1000);
    const payloadObj = {
      id: TEST_USER.id,
      email: TEST_USER.email,
      role: TEST_USER.role,
      iat: now,
      exp: now + 3600,
      jti: 'jti-logout-replay-1',
    };

    const before = makeSignedReq(payloadObj, 'http://localhost:3000/api/fees/payments');
    const actor = await authenticatePaymentRequest(before.request);
    expect(actor.id).toBe(TEST_USER.id);

    const logoutPair = makeSignedReq(payloadObj, 'http://localhost:3000/api/auth/logout');
    const logoutRes = await logoutPost(logoutPair.request);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.cookies.get(AUTH_COOKIE_NAME)?.httpOnly).toBe(true);
    expect(logoutRes.cookies.get(AUTH_COOKIE_NAME)?.maxAge).toBe(0);
    expect(logoutRes.cookies.get(AUTH_SIG_COOKIE_NAME)?.httpOnly).toBe(true);
    expect(logoutRes.cookies.get(AUTH_SIG_COOKIE_NAME)?.maxAge).toBe(0);

    const replay = makeSignedReq(payloadObj, 'http://localhost:3000/api/fees/payments');
    await expect(authenticatePaymentRequest(replay.request)).rejects.toThrow(/expired|revoked/i);
  });

  it('revocation key falls back to SHA-256 hash of signature when jti is absent', () => {
    const key = getSessionRevocationKey({}, 'deadbeef'.repeat(8));
    expect(key.startsWith('sig:')).toBe(true);
    revokeAuthSession(key, Math.floor(Date.now() / 1000) + 60);
    expect(isAuthSessionRevoked(key)).toBe(true);
  });

  it('does not prematurely evict unexpired revocations beyond 10,000 entries', () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    revokeAuthSession('jti:keep-oldest', exp);
    for (let i = 0; i < 10_050; i++) {
      revokeAuthSession(`jti:bulk-${i}`, exp);
    }
    expect(isAuthSessionRevoked('jti:keep-oldest')).toBe(true);
    expect(isAuthSessionRevoked('jti:bulk-10049')).toBe(true);
  });

  it('enforces persistent revocation across simulated restart / independent instance (empty local cache)', async () => {
    vi.resetModules();
    const dbRows = new Map<string, { revocation_key: string; expires_at: string }>();

    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        from: () => ({
          upsert: async (rows: Array<{ revocation_key: string; expires_at: string }>) => {
            for (const r of rows) dbRows.set(r.revocation_key, r);
            return { error: null };
          },
          select: () => ({
            in: (col: string, vals: string[]) => ({
              gt: (_c2: string, nowIso: string) => ({
                limit: async () => ({
                  data: vals
                    .map((v) => dbRows.get(v))
                    .filter((r): r is { revocation_key: string; expires_at: string } => Boolean(r && r.expires_at > nowIso))
                    .slice(0, 1),
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    }));

    const mod = await import('@/lib/security/auth-cookie');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    await mod.revokeAuthSessionPersistent(['jti:dist-1'], { expiresAtSec: exp, userId: TEST_USER.id });

    // Simulate process restart / second instance with completely empty local map
    mod.clearRevokedAuthSessionsForTest();
    expect(await mod.isAuthSessionRevokedPersistent(['jti:dist-1'])).toBe(true);
    expect(await mod.isAuthSessionRevokedPersistent(['jti:never-revoked'])).toBe(false);
  });

  it('fails closed when persistent revocation DB lookup errors or table is missing', async () => {
    vi.resetModules();
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        from: () => ({
          select: () => ({
            in: () => ({
              gt: () => ({
                limit: async () => ({
                  data: null,
                  error: { message: 'relation public.revoked_auth_sessions does not exist' },
                }),
              }),
            }),
          }),
        }),
      }),
    }));

    const mod = await import('@/lib/security/auth-cookie');
    mod.clearRevokedAuthSessionsForTest();
    expect(await mod.isAuthSessionRevokedPersistent(['jti:any-session'])).toBe(true);
  });

  it('logout returns 503 (no false success) when persistent revocation write fails', async () => {
    vi.resetModules();
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        from: () => ({
          upsert: async () => ({ error: { message: 'database unavailable' } }),
        }),
      }),
    }));

    const { POST } = await import('@/app/api/auth/logout/route');
    const now = Math.floor(Date.now() / 1000);
    const { request } = makeSignedReq(
      { id: TEST_USER.id, email: TEST_USER.email, role: TEST_USER.role, iat: now, exp: now + 3600, jti: 'jti-fail-write' },
      'http://localhost:3000/api/auth/logout'
    );
    const res = await POST(request);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    // Browser cookies are still cleared
    expect(res.cookies.get(AUTH_COOKIE_NAME)?.maxAge).toBe(0);
    expect(res.cookies.get(AUTH_SIG_COOKIE_NAME)?.maxAge).toBe(0);
  });
});
