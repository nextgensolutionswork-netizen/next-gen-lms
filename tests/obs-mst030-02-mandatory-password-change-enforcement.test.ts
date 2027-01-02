import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

function makeRequest(user: UserProfile, pathname: string): NextRequest {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      role: user.role,
      tenant_id: user.tenant_id,
      is_active: user.is_active,
      iat: nowSec,
      exp: nowSec + 3600,
      jti: `obs030-2-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
    })
  );
  return new NextRequest(`http://localhost:3000${pathname}`, {
    headers: {
      cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`,
    },
  });
}

describe('OBS-MST030-02 — Persistent Server-Side Mandatory Password Change Enforcement', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];

  const pendingStudent: UserProfile = {
    id: 'obs030-pending-stu',
    email: 'pending@obs030.local',
    full_name: 'Pending Student',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    must_change_password: true,
    created_at: now,
    updated_at: now,
  };

  const normalStudent: UserProfile = {
    id: 'obs030-normal-stu',
    email: 'normal@obs030.local',
    full_name: 'Normal Student',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    savedUsers = [...store.users];
    store.users = [{ ...pendingStudent }, { ...normalStudent }];
  });

  afterEach(() => {
    store.users = savedUsers;
  });

  it('denies pending-activation users on protected API routes with PASSWORD_CHANGE_REQUIRED', async () => {
    for (const path of ['/api/students', '/api/ticketing', '/api/quizzes/submit', '/api/storage/signed-url']) {
      await expect(
        authenticatePaymentRequest(makeRequest(pendingStudent, path))
      ).rejects.toThrow(/PASSWORD_CHANGE_REQUIRED/);
    }
  });

  it('allows pending-activation users only on narrowly allowlisted recovery/logout/session routes', async () => {
    for (const path of ['/api/auth/logout', '/api/auth/session', '/api/auth/change-password', '/api/users/reset-password']) {
      const user = await authenticatePaymentRequest(makeRequest(pendingStudent, path));
      expect(user.id).toBe(pendingStudent.id);
    }
  });

  it('does not lock out normal existing accounts without must_change_password', async () => {
    const user = await authenticatePaymentRequest(makeRequest(normalStudent, '/api/students'));
    expect(user.id).toBe(normalStudent.id);
  });

  it('grants normal protected access once must_change_password is cleared server-side', async () => {
    store.users[0].must_change_password = false;
    const user = await authenticatePaymentRequest(makeRequest(store.users[0], '/api/students'));
    expect(user.id).toBe(pendingStudent.id);
  });
});
