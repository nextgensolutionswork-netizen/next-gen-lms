import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  authenticatePaymentRequest,
  resolveLocalUserIdentity,
} from '@/lib/auth/payment-session';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { Student, UserProfile } from '@/types';

function makeSignedRequest(payloadObj: Record<string, unknown>) {
  const nowSec = Math.floor(Date.now() / 1000);
  const full = {
    iat: nowSec,
    exp: nowSec + 3600,
    jti: `obs-mst019-${Math.random().toString(36).slice(2, 10)}`,
    ...payloadObj,
  };
  const encoded = encodeURIComponent(JSON.stringify(full));
  const sig = generateAuthCookieSignatureSync(encoded);
  return new NextRequest('http://localhost:3000/api/fees/payments', {
    method: 'GET',
    headers: {
      cookie: `next_gen_auth_user=${encoded}; next_gen_auth_user_sig=${sig}`,
    },
  });
}

describe('OBS-MST019-01 — Deterministic Authoritative Identity Resolution', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedStudents: Student[];

  const userAdminFirst: UserProfile = {
    id: 'obs-user-admin',
    email: 'shared@obs.local',
    full_name: 'Admin Sharing Email',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userStudentSecond: UserProfile = {
    id: 'obs-user-student',
    email: 'shared@obs.local',
    full_name: 'Student Authoritative',
    role: 'student',
    tenant_id: 'tenant-beta',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userUnique: UserProfile = {
    id: 'obs-user-unique',
    email: 'Unique.User@OBS.local',
    full_name: 'Unique User',
    role: 'accountant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const userInactive: UserProfile = {
    id: 'obs-user-inactive',
    email: 'inactive@obs.local',
    full_name: 'Inactive User',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: false,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    store.users = [userAdminFirst, userStudentSecond, userUnique, userInactive];
    store.students = [];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
  });

  describe('resolveLocalUserIdentity unit matrix', () => {
    it('selects authoritative ID regardless of array ordering and ignores earlier email collision', () => {
      const forward = resolveLocalUserIdentity(
        [userAdminFirst, userStudentSecond],
        userStudentSecond.id,
        userStudentSecond.email
      );
      const reversed = resolveLocalUserIdentity(
        [userStudentSecond, userAdminFirst],
        userStudentSecond.id,
        userStudentSecond.email
      );
      expect(forward?.id).toBe(userStudentSecond.id);
      expect(forward?.role).toBe('student');
      expect(forward?.tenant_id).toBe('tenant-beta');
      expect(reversed?.id).toBe(userStudentSecond.id);
    });

    it('resolves authoritative ID even when email in session conflicts', () => {
      const matched = resolveLocalUserIdentity(
        [userAdminFirst, userStudentSecond],
        userStudentSecond.id,
        'different@obs.local'
      );
      expect(matched?.id).toBe(userStudentSecond.id);
    });

    it('rejects unknown authoritative ID instead of falling back to another user email', () => {
      const matched = resolveLocalUserIdentity(
        [userAdminFirst, userUnique],
        'obs-non-existent-id',
        userAdminFirst.email
      );
      expect(matched).toBeUndefined();
    });

    it('rejects duplicate authoritative IDs (fail closed)', () => {
      const duplicate = { ...userStudentSecond, role: 'super_admin' as const };
      const matched = resolveLocalUserIdentity(
        [userStudentSecond, duplicate],
        userStudentSecond.id,
        userStudentSecond.email
      );
      expect(matched).toBeUndefined();
    });

    it('allows legacy email fallback only when ID is absent and normalized email is unique', () => {
      const unique = resolveLocalUserIdentity(
        [userAdminFirst, userUnique],
        '',
        '  unique.user@obs.local  '
      );
      expect(unique?.id).toBe(userUnique.id);

      const ambiguous = resolveLocalUserIdentity(
        [userAdminFirst, userStudentSecond],
        undefined,
        '  SHARED@OBS.LOCAL '
      );
      expect(ambiguous).toBeUndefined();
    });

    it('returns undefined when both ID and email are missing', () => {
      expect(resolveLocalUserIdentity(store.users, '', '   ')).toBeUndefined();
    });
  });

  describe('authenticatePaymentRequest integration matrix', () => {
    it('does not select an earlier email-colliding admin when authoritative ID belongs to a student', async () => {
      const req = makeSignedRequest({
        id: userStudentSecond.id,
        email: userStudentSecond.email,
        role: 'super_admin',
        tenant_id: 'tenant-alpha',
      });
      const resolved = await authenticatePaymentRequest(req);
      expect(resolved.id).toBe(userStudentSecond.id);
      expect(resolved.role).toBe('student');
      expect(resolved.tenant_id).toBe('tenant-beta');
    });

    it('rejects unknown authoritative ID even when email matches an active admin', async () => {
      const req = makeSignedRequest({
        id: 'obs-unknown-user',
        email: userAdminFirst.email,
      });
      await expect(authenticatePaymentRequest(req)).rejects.toThrow(/Unauthorized/i);
    });

    it('rejects inactive user matched by authoritative ID', async () => {
      const req = makeSignedRequest({
        id: userInactive.id,
        email: userInactive.email,
      });
      await expect(authenticatePaymentRequest(req)).rejects.toThrow(/Active user required/i);
    });

    it('rejects expired signed sessions even with valid authoritative ID', async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const req = makeSignedRequest({
        id: userUnique.id,
        email: userUnique.email,
        iat: nowSec - 7200,
        exp: nowSec - 60,
      });
      await expect(authenticatePaymentRequest(req)).rejects.toThrow(/expired|revoked/i);
    });

    it('does not falsely block an active student due to another student sharing the same email with Revoked access', async () => {
      store.students = [
        {
          id: 'stu-revoked-other',
          user_id: 'other-user-id',
          email: userStudentSecond.email,
          portal_access_status: 'Revoked',
        } as unknown as Student,
        {
          id: 'stu-active-own',
          user_id: userStudentSecond.id,
          email: userStudentSecond.email,
          portal_access_status: 'Active',
        } as unknown as Student,
      ];
      const req = makeSignedRequest({
        id: userStudentSecond.id,
        email: userStudentSecond.email,
      });
      const resolved = await authenticatePaymentRequest(req);
      expect(resolved.id).toBe(userStudentSecond.id);
    });

    it('live lookup source guard never falls back to email when targetId is supplied', () => {
      const src = fs.readFileSync(
        path.join(process.cwd(), 'lib/auth/payment-session.ts'),
        'utf8'
      );
      expect(src).toContain('Never fall back to email when an authoritative targetId was supplied');
      expect(src).toContain('Array.isArray(profilesByEmail) && profilesByEmail.length === 1');
      expect(src).toContain('resolveLocalUserIdentity(store.users, targetId, targetEmail)');
    });
  });
});
