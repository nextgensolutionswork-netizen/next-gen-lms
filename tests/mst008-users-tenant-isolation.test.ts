import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

let mockActor: UserProfile | null = null;

vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: vi.fn(async (_req: NextRequest, opts?: { allowedRoles?: string[] }) => {
    if (!mockActor) {
      return {
        user: null,
        errorResponse: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 }),
      };
    }
    if (opts?.allowedRoles && !opts.allowedRoles.includes(mockActor.role)) {
      return {
        user: null,
        errorResponse: new Response(JSON.stringify({ success: false, error: 'Forbidden' }), { status: 403 }),
      };
    }
    return { user: mockActor, errorResponse: null };
  }),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return { ...actual, isLiveSupabaseEnabled: vi.fn(() => false) };
});

import { GET as usersGET, PATCH as usersPATCH } from '@/app/api/users/route';
import { POST as resetPasswordPOST } from '@/app/api/users/reset-password/route';

function makeUser(id: string, role: UserProfile['role'], tenant_id: string): UserProfile {
  return {
    id,
    email: `${id}@mst008.test`,
    full_name: `User ${id}`,
    role,
    is_active: true,
    tenant_id,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

describe('MST-008 — User Administration Tenant Isolation', () => {
  const adminA = makeUser('usr-adm-a', 'admin', 'tenant-a');
  const staffA = makeUser('usr-stf-a', 'counsellor', 'tenant-a');
  const adminB = makeUser('usr-adm-b', 'admin', 'tenant-b');
  const staffB = makeUser('usr-stf-b', 'counsellor', 'tenant-b');
  const superAdmin = makeUser('usr-sa', 'super_admin', 'default');

  beforeEach(() => {
    mockActor = null;
    store.users = [
      { ...adminA },
      { ...staffA },
      { ...adminB },
      { ...staffB },
      { ...superAdmin },
    ];
  });

  it('scopes GET /api/users strictly to actor tenant for admin, while super_admin sees all', async () => {
    mockActor = adminA;
    const resA = await usersGET(new NextRequest('http://localhost/api/users'));
    expect(resA.status).toBe(200);
    const jsonA = await resA.json();
    expect(jsonA.users.map((u: UserProfile) => u.id).sort()).toEqual(['usr-adm-a', 'usr-stf-a']);

    mockActor = superAdmin;
    const resSA = await usersGET(new NextRequest('http://localhost/api/users'));
    expect(resSA.status).toBe(200);
    const jsonSA = await resSA.json();
    expect(jsonSA.users).toHaveLength(5);
  });

  it('blocks cross-tenant PATCH /api/users with HTTP 403 and preserves target user unchanged', async () => {
    mockActor = adminB;
    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Hijacked',
          is_active: false,
          role: 'accountant',
        }),
      })
    );
    expect(res.status).toBe(403);

    const untouched = store.users.find((u) => u.id === staffA.id);
    expect(untouched?.full_name).toBe('User usr-stf-a');
    expect(untouched?.is_active).toBe(true);
    expect(untouched?.role).toBe('counsellor');
  });

  it('allows same-tenant PATCH /api/users for admin', async () => {
    mockActor = adminA;
    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Updated Same Tenant',
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.user.full_name).toBe('Updated Same Tenant');
    expect(json.user.tenant_id).toBe('tenant-a');
  });

  it('blocks cross-tenant POST /api/users/reset-password with HTTP 403', async () => {
    mockActor = adminB;
    const res = await resetPasswordPOST(
      new NextRequest('http://localhost/api/users/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          user_id: staffA.id,
          new_password: 'SyntheticTestPassword123!',
        }),
      })
    );
    expect(res.status).toBe(403);
  });

  it('allows same-tenant POST /api/users/reset-password for admin', async () => {
    mockActor = adminA;
    const res = await resetPasswordPOST(
      new NextRequest('http://localhost/api/users/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          user_id: staffA.id,
          new_password: 'SyntheticTestPassword123!',
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
  });
});
