import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET as getUpcomingDues } from '@/app/api/fees/upcoming-dues/route';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';

function makeAuthRequest(url: string, role: string, fallbackId: string) {
  const existing = (store.users || []).find((u) => u.role === role);
  const payload = JSON.stringify({
    id: existing?.id || fallbackId,
    email: existing?.email || `${role}@next-gen.test`,
    full_name: existing?.full_name || `Test ${role}`,
    role,
    is_active: true,
    tenant_id: existing?.tenant_id || 'default',
  });
  const sig = generateAuthCookieSignatureSync(payload);
  const req = new NextRequest(url);
  req.cookies.set(AUTH_COOKIE_NAME, payload);
  req.cookies.set(AUTH_SIG_COOKIE_NAME, sig);
  return req;
}

describe('Phase 3C: Consultant Dashboard Permission Guards', () => {
  it('blocks direct GET /api/fees/upcoming-dues with 403 for consultant', async () => {
    const prevUsers = store.users;
    store.users = [
      ...prevUsers,
      {
        id: 'usr-consultant-test',
        email: 'consultant-test@next-gen.test',
        full_name: 'Consultant Test',
        role: 'consultant',
        is_active: true,
        tenant_id: 'default',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];
    try {
      const req = makeAuthRequest('http://localhost:3000/api/fees/upcoming-dues', 'consultant', 'usr-consultant-test');
      const res = await getUpcomingDues(req);
      expect(res.status).toBe(403);
      const json = await res.json();
      expect(json.success).toBe(false);
    } finally {
      store.users = prevUsers;
    }
  });

  it('allows GET /api/fees/upcoming-dues for accountant and super_admin', async () => {
    const accReq = makeAuthRequest('http://localhost:3000/api/fees/upcoming-dues', 'accountant', 'usr-accountant');
    const accRes = await getUpcomingDues(accReq);
    expect(accRes.status).toBe(200);

    const saReq = makeAuthRequest('http://localhost:3000/api/fees/upcoming-dues', 'super_admin', 'usr-superadmin');
    const saRes = await getUpcomingDues(saReq);
    expect(saRes.status).toBe(200);
  });

  it('gates upcoming-dues fetch in DashboardPage behind canViewUpcomingDues', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'app/(dashboard)/dashboard/page.tsx'),
      'utf8'
    );
    expect(src).toContain('canViewUpcomingDues');
    expect(src).toContain("if (!canViewUpcomingDues) return;");
  });
});
