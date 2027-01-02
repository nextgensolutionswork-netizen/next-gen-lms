import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { POST as createUserPost } from '@/app/api/users/route';
import { generateTemporaryPassword } from '@/lib/security/password';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

function makeCookie(user: UserProfile): string {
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
      jti: `mst030-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
    })
  );
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
}

describe('MST-030 — Weak Temporary Passwords & Plaintext Disclosure (USR-003)', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedAuditLogs: any[];

  const adminA: UserProfile = {
    id: 'mst030-admin-a',
    email: 'admin-a@mst030.local',
    full_name: 'Admin A',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    savedUsers = [...store.users];
    savedAuditLogs = [...store.auditLogs];
    store.users = [adminA];
    store.auditLogs = [];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.auditLogs = savedAuditLogs;
  });

  it('generates unique high-entropy CSPRNG temporary passwords without predictable TempPass@ prefix', () => {
    const samples = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const pwd = generateTemporaryPassword();
      expect(pwd.length).toBeGreaterThanOrEqual(36);
      expect(pwd).not.toMatch(/^TempPass@\d{6}$/i);
      expect(pwd).toMatch(/[A-Z]/);
      expect(pwd).toMatch(/[a-z]/);
      expect(pwd).toMatch(/\d/);
      expect(pwd).toMatch(/[!@#$%^&*()_\-+=]/);
      samples.add(pwd);
    }
    expect(samples.size).toBe(200);
  });

  it('rejects insufficient entropy byteLength (< 24 bytes)', () => {
    expect(() => generateTemporaryPassword(8)).toThrow(/at least 24 random bytes/i);
    expect(() => generateTemporaryPassword(16)).toThrow(/at least 24 random bytes/i);
  });

  it('removes Math.random TempPass@ and generated_password disclosure from users API and UI', () => {
    const routeSrc = readFileSync(
      path.resolve(process.cwd(), 'app/api/users/route.ts'),
      'utf8'
    );
    expect(routeSrc).not.toContain('TempPass@');
    expect(routeSrc).not.toContain('Math.random()');
    expect(routeSrc).not.toContain('generated_password');
    expect(routeSrc).toContain('generateTemporaryPassword()');
    expect(routeSrc).toContain('password_reset_required');

    const uiSrc = readFileSync(
      path.resolve(process.cwd(), 'app/(dashboard)/users/page.tsx'),
      'utf8'
    );
    expect(uiSrc).not.toContain('generated_password');
    expect(uiSrc).not.toContain('with password:');
  });

  it('never returns plaintext password or generated_password in POST /api/users response or audit log', async () => {
    const req = new NextRequest('http://localhost:3000/api/users', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: makeCookie(adminA),
      },
      body: JSON.stringify({
        full_name: 'New Staff MST030',
        email: 'new-staff@mst030.local',
        role: 'counsellor',
      }),
    });

    const res = await createUserPost(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body).not.toHaveProperty('generated_password');
    expect(body).not.toHaveProperty('password');
    expect(JSON.stringify(body)).not.toContain('TempPass@');

    const createdAudit = store.auditLogs.find((a: any) => a.action === 'USER_CREATED');
    expect(createdAudit).toBeDefined();
    expect(JSON.stringify(createdAudit)).not.toContain('generated_password');
    expect(JSON.stringify(createdAudit)).not.toContain('TempPass@');
  });
});
