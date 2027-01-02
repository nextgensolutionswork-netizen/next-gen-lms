import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as crmHistoryGet } from '@/app/api/crm/history/route';
import { DELETE as adminDelete } from '@/app/api/admin/delete/route';
import { generateAuthCookieSignature, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, getAuthCookieSecret, clearRevokedAuthSessionsForTest } from '@/lib/security/auth-cookie';
import { proxy } from '@/proxy';
import { store } from '@/lib/services/data-store';

async function makeSuperAdminCookies() {
  const sa = store.users.find((u) => u.role === 'super_admin') || {
    id: 'user-superadmin-001',
    email: 'superadmin@next-generpsolutions.com',
    full_name: 'Super Admin',
    role: 'super_admin',
    is_active: true,
    tenant_id: 'default',
  };
  const payload = encodeURIComponent(JSON.stringify(sa));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

describe('Phase 1 Super Admin Remediation Regression Suite', () => {
  beforeEach(() => {
    clearRevokedAuthSessionsForTest();
  });
  it('DEF-SA-002: POST /api/auth/logout clears custom auth cookies AND sb-* Supabase cookies', async () => {
    const cookieHeader = `${await makeSuperAdminCookies()}; sb-tgohtdzwehhjfahtgovq-auth-token=fake-token; sb-tgohtdzwehhjfahtgovq-auth-token.0=chunk0`;
    const req = new NextRequest('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        cookie: cookieHeader,
        origin: 'http://localhost:3000',
      },
    });
    const res = await logoutPost(req);
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith(`${AUTH_COOKIE_NAME}=;`) || c.includes(`${AUTH_COOKIE_NAME}=`))).toBe(true);
    expect(setCookies.some((c) => c.startsWith(`${AUTH_SIG_COOKIE_NAME}=;`) || c.includes(`${AUTH_SIG_COOKIE_NAME}=`))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('sb-tgohtdzwehhjfahtgovq-auth-token=') && c.includes('Max-Age=0'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('sb-tgohtdzwehhjfahtgovq-auth-token.0=') && c.includes('Max-Age=0'))).toBe(true);
  });

  it('DEF-SA-006: GET /api/crm/history returns 400 when leadId is missing', async () => {
    const cookieHeader = await makeSuperAdminCookies();
    const req = new NextRequest('http://localhost:3000/api/crm/history', {
      method: 'GET',
      headers: { cookie: cookieHeader },
    });
    const res = await crmHistoryGet(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
  });

  it('DEF-SA-013: DELETE /api/admin/delete returns 400 for empty body (and 401 when unauthenticated)', async () => {
    const unauthReq = new NextRequest('http://localhost:3000/api/admin/delete', { method: 'DELETE' });
    const unauthRes = await adminDelete(unauthReq);
    expect(unauthRes.status).toBe(401);

    const cookieHeader = await makeSuperAdminCookies();
    const emptyBodyReq = new NextRequest('http://localhost:3000/api/admin/delete', {
      method: 'DELETE',
      headers: { cookie: cookieHeader },
    });
    const emptyRes = await adminDelete(emptyBodyReq);
    expect(emptyRes.status).toBe(400);
    const json = await emptyRes.json();
    expect(json.success).toBe(false);
  });

  it('DEF-SA-011: proxy redirects authenticated super_admin away from /portal to /dashboard', async () => {
    const cookieHeader = await makeSuperAdminCookies();
    const req = new NextRequest('http://localhost:3000/portal', {
      method: 'GET',
      headers: { cookie: cookieHeader },
    });
    const res = await proxy(req);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/dashboard');
  });

  it('DEF-SA-009: /accounts/installments redirects to /accounts/fees', () => {
    const content = fs.readFileSync(
      path.join(process.cwd(), 'app/(dashboard)/accounts/installments/page.tsx'),
      'utf8'
    );
    expect(content).toContain("redirect('/accounts/fees')");
  });
});
