import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

let mockActor: UserProfile | null = null;
const mockAuthCreateUser = vi.fn();
const mockAuthInviteUser = vi.fn();
const mockAuthUpdateUserById = vi.fn();
const mockAuthDeleteUser = vi.fn();
const mockProfileSelectMaybeSingle = vi.fn();
const mockProfileUpsert = vi.fn();
const mockProfileUpdate = vi.fn();
const mockCourseScopeDelete = vi.fn();
const mockCourseScopeInsert = vi.fn();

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
  return { ...actual, isLiveSupabaseEnabled: vi.fn(() => true) };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        createUser: (...args: unknown[]) => mockAuthCreateUser(...args),
        inviteUserByEmail: (...args: unknown[]) => mockAuthInviteUser(...args),
        updateUserById: (...args: unknown[]) => mockAuthUpdateUserById(...args),
        deleteUser: (...args: unknown[]) => mockAuthDeleteUser(...args),
      },
    },
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => mockProfileSelectMaybeSingle(),
            }),
          }),
          upsert: (payload: unknown) => mockProfileUpsert(payload),
          update: (payload: unknown) => ({
            eq: (col1: string, val1: string) => {
              const chain: any = {
                eq: (col2: string, val2: string) => mockProfileUpdate(payload, { [col1]: val1, [col2]: val2 }),
                then: (resolve: any, reject: any) =>
                  Promise.resolve(mockProfileUpdate(payload, { [col1]: val1 })).then(resolve, reject),
              };
              return chain;
            },
          }),
        };
      }
      if (table === 'user_course_scopes') {
        return {
          delete: () => ({
            eq: (col: string, val: string) => mockCourseScopeDelete(col, val),
          }),
          insert: (rows: unknown) => mockCourseScopeInsert(rows),
        };
      }
      throw new Error(`Unexpected table mock: ${table}`);
    },
  })),
}));

import { PATCH as usersPATCH, POST as usersPOST } from '@/app/api/users/route';

function makeUser(id: string, role: UserProfile['role'], tenant_id: string): UserProfile {
  const now = new Date().toISOString();
  return {
    id,
    email: `${id}@mst031.test`,
    full_name: `User ${id}`,
    role,
    is_active: true,
    tenant_id,
    created_at: now,
    updated_at: now,
  };
}

describe('MST-031 — User Provisioning False Success (USR-004, USR-005, BUG-002)', () => {
  const superAdmin = makeUser('usr-sa-031', 'super_admin', 'default');
  const adminA = makeUser('usr-adm-a-031', 'admin', 'tenant-a');
  const staffA = makeUser('usr-stf-a-031', 'counsellor', 'tenant-a');

  let savedUsers: UserProfile[];
  let savedAuditLogs: any[];

  beforeEach(() => {
    vi.clearAllMocks();
    savedUsers = [...store.users];
    savedAuditLogs = [...store.auditLogs];
    store.users = [{ ...superAdmin }, { ...adminA }, { ...staffA }];
    store.auditLogs = [];
    mockActor = adminA;

    mockProfileSelectMaybeSingle.mockResolvedValue({ data: null, error: null });
    mockAuthCreateUser.mockResolvedValue({ data: { user: { id: 'auth-new-031' } }, error: null });
    mockAuthInviteUser.mockResolvedValue({ data: { user: { id: 'auth-new-031' } }, error: null });
    mockAuthUpdateUserById.mockResolvedValue({ data: { user: { id: staffA.id } }, error: null });
    mockAuthDeleteUser.mockResolvedValue({ data: {}, error: null });
    mockProfileUpsert.mockResolvedValue({ error: null });
    mockProfileUpdate.mockResolvedValue({ data: [{ id: staffA.id }], error: null });
    mockCourseScopeDelete.mockResolvedValue({ error: null });
    mockCourseScopeInsert.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    store.users = savedUsers;
    store.auditLogs = savedAuditLogs;
  });

  it('POST fails closed and compensates orphaned Auth user when profiles.upsert returns an error', async () => {
    mockProfileUpsert.mockResolvedValue({ error: { message: 'db upsert failed' } });

    const res = await usersPOST(
      new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Broken Provision',
          email: 'broken-upsert@mst031.test',
          role: 'counsellor',
          password: 'SyntheticPassword!123',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockAuthDeleteUser).toHaveBeenCalledWith('auth-new-031');
    expect(store.users.some((u) => u.email === 'broken-upsert@mst031.test')).toBe(false);
    expect(store.auditLogs.some((a: any) => a.action === 'USER_CREATED')).toBe(false);
  });

  it('POST fails closed and compensates orphaned Auth user when profiles.upsert throws', async () => {
    mockProfileUpsert.mockRejectedValue(new Error('network reset'));

    const res = await usersPOST(
      new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Thrown Provision',
          email: 'thrown-upsert@mst031.test',
          role: 'counsellor',
          password: 'SyntheticPassword!123',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockAuthDeleteUser).toHaveBeenCalledWith('auth-new-031');
    expect(store.users.some((u) => u.email === 'thrown-upsert@mst031.test')).toBe(false);
  });

  it('POST fails closed when Auth createUser returns no user and no error', async () => {
    mockAuthCreateUser.mockResolvedValue({ data: { user: null }, error: null });

    const res = await usersPOST(
      new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Null Auth User',
          email: 'null-auth@mst031.test',
          role: 'counsellor',
          password: 'SyntheticPassword!123',
        }),
      })
    );

    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockProfileUpsert).not.toHaveBeenCalled();
    expect(store.users.some((u) => u.email === 'null-auth@mst031.test')).toBe(false);
  });

  it('POST succeeds on valid live provisioning and stamps consistent tenant_id', async () => {
    mockActor = superAdmin;

    const res = await usersPOST(
      new NextRequest('http://localhost/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Valid Provision',
          email: 'valid-provision@mst031.test',
          role: 'counsellor',
          tenant_id: 'tenant-z',
          password: 'SyntheticPassword!123',
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.user.tenant_id).toBe('tenant-z');
    expect(mockProfileUpsert).toHaveBeenCalledWith(expect.objectContaining({ tenant_id: 'tenant-z' }));
    expect(mockAuthDeleteUser).not.toHaveBeenCalled();
  });

  it('PATCH fails closed without mutating store or profiles when auth.admin.updateUserById returns an error', async () => {
    mockAuthUpdateUserById.mockResolvedValue({ data: null, error: { message: 'auth update failed' } });

    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Should Not Persist',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockProfileUpdate).not.toHaveBeenCalled();
    expect(store.users.find((u) => u.id === staffA.id)?.full_name).toBe(staffA.full_name);
    expect(store.auditLogs.some((a: any) => a.action === 'USER_UPDATED')).toBe(false);
  });

  it('PATCH fails closed and rolls back Auth metadata when profiles.update returns an error', async () => {
    mockProfileUpdate.mockResolvedValue({ data: null, error: { message: 'profile update failed' } });

    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Profile Fail Name',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockAuthUpdateUserById).toHaveBeenCalledTimes(2);
    expect(mockAuthUpdateUserById).toHaveBeenNthCalledWith(
      2,
      staffA.id,
      expect.objectContaining({
        user_metadata: expect.objectContaining({ full_name: staffA.full_name, role: staffA.role }),
      })
    );
    expect(store.users.find((u) => u.id === staffA.id)?.full_name).toBe(staffA.full_name);
    expect(store.auditLogs.some((a: any) => a.action === 'USER_UPDATED')).toBe(false);
  });

  it('PATCH fails closed and rolls back Auth metadata when profiles.update throws', async () => {
    mockProfileUpdate.mockRejectedValue(new Error('connection dropped'));

    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Thrown Update Name',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockAuthUpdateUserById).toHaveBeenCalledTimes(2);
    expect(store.users.find((u) => u.id === staffA.id)?.full_name).toBe(staffA.full_name);
    expect(store.auditLogs.some((a: any) => a.action === 'USER_UPDATED')).toBe(false);
  });

  it('PATCH returns 404 and rolls back Auth metadata when profiles.update affects zero rows', async () => {
    mockProfileUpdate.mockResolvedValue({ data: [], error: null });

    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Zero Row Update',
        }),
      })
    );

    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(mockAuthUpdateUserById).toHaveBeenCalledTimes(2);
    expect(store.users.find((u) => u.id === staffA.id)?.full_name).toBe(staffA.full_name);
  });

  it('PATCH succeeds on valid live update and records audit log', async () => {
    const res = await usersPATCH(
      new NextRequest('http://localhost/api/users', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: staffA.id,
          full_name: 'Updated Name 031',
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.user.full_name).toBe('Updated Name 031');
    expect(store.users.find((u) => u.id === staffA.id)?.full_name).toBe('Updated Name 031');
    expect(store.auditLogs.some((a: any) => a.action === 'USER_UPDATED')).toBe(true);
  });
});
