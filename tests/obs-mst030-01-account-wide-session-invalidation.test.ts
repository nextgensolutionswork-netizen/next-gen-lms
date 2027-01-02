import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import {
  clearPasswordResetCutoffsForTest,
  generateAuthCookieSignatureSync,
  isUserSessionInvalidatedByPasswordResetPersistent,
  revokeAuthSessionPersistent,
} from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

function makeRequest(user: UserProfile, iat?: number, path = '/api/students'): NextRequest {
  const nowSec = Math.floor(Date.now() / 1000);
  const payloadObj: Record<string, unknown> = {
    id: user.id,
    email: user.email,
    role: user.role,
    tenant_id: user.tenant_id,
    is_active: user.is_active,
    exp: nowSec + 3600,
    jti: `obs030-1-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
  };
  if (iat !== undefined) payloadObj.iat = iat;
  const payload = encodeURIComponent(JSON.stringify(payloadObj));
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: {
      cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`,
    },
  });
}

describe('OBS-MST030-01 — Account-Wide Session Invalidation on Password Reset', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];

  const userA: UserProfile = {
    id: 'obs030-pwreset-user-a',
    email: 'a@obs030pw.local',
    full_name: 'User A',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userB: UserProfile = {
    id: 'obs030-pwreset-user-b',
    email: 'b@obs030pw.local',
    full_name: 'User B',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    clearPasswordResetCutoffsForTest();
    savedUsers = [...store.users];
    store.users = [userA, userB];
  });

  afterEach(() => {
    clearPasswordResetCutoffsForTest();
    store.users = savedUsers;
  });

  it('rejects pre-reset, same-second, and missing-iat sessions for user A while preserving user B and post-reset sessions', async () => {
    const nowSec = Math.floor(Date.now() / 1000);

    // Before reset, user A and user B are both accepted
    const preA = await authenticatePaymentRequest(makeRequest(userA, nowSec - 10));
    expect(preA.id).toBe(userA.id);
    const preB = await authenticatePaymentRequest(makeRequest(userB, nowSec - 10));
    expect(preB.id).toBe(userB.id);

    // Persist account-wide password reset cutoff for user A
    await revokeAuthSessionPersistent([`pwreset:${userA.id}`], {
      userId: userA.id,
      reason: 'password_reset',
    });

    const resetCutoffSec = Math.floor(Date.now() / 1000);

    // Earlier session rejected
    await expect(
      authenticatePaymentRequest(makeRequest(userA, resetCutoffSec - 5))
    ).rejects.toThrow(/expired or been revoked/i);

    // Same-second session rejected (no ambiguous ordering)
    await expect(
      authenticatePaymentRequest(makeRequest(userA, resetCutoffSec))
    ).rejects.toThrow(/expired or been revoked/i);

    // Legacy missing-iat session rejected
    await expect(
      authenticatePaymentRequest(makeRequest(userA, undefined))
    ).rejects.toThrow(/expired or been revoked/i);

    // Post-reset session (strictly newer iat) accepted
    const postA = await authenticatePaymentRequest(makeRequest(userA, resetCutoffSec + 2));
    expect(postA.id).toBe(userA.id);

    // Unrelated account B remains valid
    const postB = await authenticatePaymentRequest(makeRequest(userB, resetCutoffSec - 10));
    expect(postB.id).toBe(userB.id);

    // Direct helper check
    expect(await isUserSessionInvalidatedByPasswordResetPersistent(userA.id, resetCutoffSec)).toBe(true);
    expect(await isUserSessionInvalidatedByPasswordResetPersistent(userA.id, resetCutoffSec + 1)).toBe(false);
    expect(await isUserSessionInvalidatedByPasswordResetPersistent(userB.id, resetCutoffSec - 10)).toBe(false);
  });
});
