import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

function makeRequest(user?: UserProfile): NextRequest {
  const headers: Record<string, string> = {};
  if (user) {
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
        jti: `mst025-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
      })
    );
    headers.cookie = `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
  }
  return new NextRequest('http://localhost:3000/api/test-mst025', { headers });
}

describe('MST-025 — Explicit Super-Admin Scope Enforcement (AUTH-003)', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];

  const activeSuperAdmin: UserProfile = {
    id: 'mst025-super-admin',
    email: 'super-admin@mst025.local',
    full_name: 'Super Admin',
    role: 'super_admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const inactiveSuperAdmin: UserProfile = {
    id: 'mst025-super-admin-inactive',
    email: 'super-admin-inactive@mst025.local',
    full_name: 'Inactive Super Admin',
    role: 'super_admin',
    tenant_id: 'tenant-alpha',
    is_active: false,
    created_at: now,
    updated_at: now,
  };

  const activeStudent: UserProfile = {
    id: 'mst025-student',
    email: 'student@mst025.local',
    full_name: 'Student',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const activeAccountant: UserProfile = {
    id: 'mst025-accountant',
    email: 'accountant@mst025.local',
    full_name: 'Accountant',
    role: 'accountant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    savedUsers = [...store.users];
    store.users = [activeSuperAdmin, inactiveSuperAdmin, activeStudent, activeAccountant];
  });

  afterEach(() => {
    store.users = savedUsers;
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await authenticateApiRequest(makeRequest(), {
      allowedRoles: ['super_admin'],
    });
    expect(res.user).toBeNull();
    expect(res.errorResponse?.status).toBe(401);
  });

  it('rejects inactive super_admin accounts even when allowSuperAdminBypass is true', async () => {
    const res = await authenticateApiRequest(makeRequest(inactiveSuperAdmin), {
      allowedRoles: ['super_admin'],
      allowSuperAdminBypass: true,
    });
    expect(res.user).toBeNull();
    expect([401, 403]).toContain(res.errorResponse?.status);
  });

  it('denies super_admin with 403 when allowedRoles explicitly omits super_admin (default, no global bypass)', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin), {
      allowedRoles: ['accountant'],
    });
    expect(res.user).toBeNull();
    expect(res.errorResponse?.status).toBe(403);
    const body = await res.errorResponse!.json();
    expect(body.error).toContain("Role 'super_admin' is not authorized to access this endpoint.");
    expect(body.error).not.toContain('onboarding');
  });

  it('denies super_admin when allowSuperAdminBypass is explicitly false', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin), {
      allowedRoles: ['student'],
      allowSuperAdminBypass: false,
    });
    expect(res.user).toBeNull();
    expect(res.errorResponse?.status).toBe(403);
  });

  it('allows super_admin when super_admin is explicitly listed in allowedRoles', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin), {
      allowedRoles: ['super_admin', 'admin'],
    });
    expect(res.errorResponse).toBeNull();
    expect(res.user?.id).toBe(activeSuperAdmin.id);
  });

  it('allows super_admin when allowSuperAdminBypass is explicitly true', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin), {
      allowedRoles: ['accountant'],
      allowSuperAdminBypass: true,
    });
    expect(res.errorResponse).toBeNull();
    expect(res.user?.id).toBe(activeSuperAdmin.id);
  });

  it('allows super_admin on requiredPermission via explicit ROLE_PERMISSIONS', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin), {
      requiredPermission: 'audit:read',
    });
    expect(res.errorResponse).toBeNull();
    expect(res.user?.id).toBe(activeSuperAdmin.id);
  });

  it('allows super_admin when allowedRoles is omitted and no requiredPermission is set', async () => {
    const res = await authenticateApiRequest(makeRequest(activeSuperAdmin));
    expect(res.errorResponse).toBeNull();
    expect(res.user?.id).toBe(activeSuperAdmin.id);
  });

  it('still denies non-super_admin roles even when allowSuperAdminBypass is true', async () => {
    const byRole = await authenticateApiRequest(makeRequest(activeStudent), {
      allowedRoles: ['admin'],
      allowSuperAdminBypass: true,
    });
    expect(byRole.user).toBeNull();
    expect(byRole.errorResponse?.status).toBe(403);
    const roleBody = await byRole.errorResponse!.json();
    expect(roleBody.error).not.toContain('onboarding');

    const byPerm = await authenticateApiRequest(makeRequest(activeAccountant), {
      requiredPermission: 'audit:read',
      allowSuperAdminBypass: true,
    });
    expect(byPerm.user).toBeNull();
    expect(byPerm.errorResponse?.status).toBe(403);
  });
});
