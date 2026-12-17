import * as React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthProvider, useAuth } from '@/components/providers/auth-provider';
import { DashboardShell } from '@/components/layout/dashboard-shell';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import type { UserProfile } from '@/types';

const mockCookieMap = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const val = mockCookieMap.get(name);
      return val !== undefined ? { name, value: val } : undefined;
    },
    getAll: () => Array.from(mockCookieMap.entries()).map(([name, value]) => ({ name, value })),
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/dashboard',
}));

function AuthProbe() {
  const { user, role, isLoading } = useAuth();
  return React.createElement('div', { 'data-testid': 'probe' }, JSON.stringify({ id: user?.id, role, isLoading }));
}

describe('P0.5: Server-Side Authentication & AuthProvider Hydration', () => {
  beforeEach(() => {
    mockCookieMap.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects missing, tampered, disabled, and invalid-role cookies in getServerAuthenticatedUser', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const { getServerAuthenticatedUser } = await import('@/lib/auth/server-component-session');

    // 1. Missing cookies
    expect(await getServerAuthenticatedUser()).toBeNull();

    // 2. Tampered signature
    const validPayload = encodeURIComponent(JSON.stringify({
      id: 'usr-1', email: 'admin@test.edu', role: 'admin', is_active: true, tenant_id: 't1',
    }));
    mockCookieMap.set(AUTH_COOKIE_NAME, validPayload);
    mockCookieMap.set(AUTH_SIG_COOKIE_NAME, 'tampered-sig');
    expect(await getServerAuthenticatedUser()).toBeNull();

    // 3. Disabled account even with valid signature
    const disabledPayload = encodeURIComponent(JSON.stringify({
      id: 'usr-1', email: 'admin@test.edu', role: 'admin', is_active: false, tenant_id: 't1',
    }));
    mockCookieMap.set(AUTH_COOKIE_NAME, disabledPayload);
    mockCookieMap.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(disabledPayload));
    expect(await getServerAuthenticatedUser()).toBeNull();

    // 4. Invalid role even with valid signature
    const badRolePayload = encodeURIComponent(JSON.stringify({
      id: 'usr-1', email: 'admin@test.edu', role: 'root_hacker', is_active: true, tenant_id: 't1',
    }));
    mockCookieMap.set(AUTH_COOKIE_NAME, badRolePayload);
    mockCookieMap.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(badRolePayload));
    expect(await getServerAuthenticatedUser()).toBeNull();
  });

  it('returns sanitized UserProfile without tokens or secrets for valid signed cookie', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const { getServerAuthenticatedUser } = await import('@/lib/auth/server-component-session');

    const raw = encodeURIComponent(JSON.stringify({
      id: 'usr-acc-1',
      email: 'acc@test.edu',
      full_name: 'Accountant User',
      role: 'accountant',
      is_active: true,
      tenant_id: 'tenant-1',
      password_hash: 'secret-hash',
      access_token: 'secret-token',
    }));
    mockCookieMap.set(AUTH_COOKIE_NAME, raw);
    mockCookieMap.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(raw));

    const user = await getServerAuthenticatedUser();
    expect(user).not.toBeNull();
    expect(user?.id).toBe('usr-acc-1');
    expect(user?.role).toBe('accountant');
    expect(user?.tenant_id).toBe('tenant-1');
    expect((user as any).password_hash).toBeUndefined();
    expect((user as any).access_token).toBeUndefined();
  });

  it('renders AuthProvider and DashboardShell immediately with initialUser and zero blocking skeleton', () => {
    const initialUser: UserProfile = {
      id: 'usr-sa-1',
      email: 'sa@test.edu',
      full_name: 'Super Admin',
      role: 'super_admin',
      is_active: true,
      tenant_id: 'default',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };

    const probeHtml = renderToString(
      React.createElement(AuthProvider, { initialUser, children: React.createElement(AuthProbe) })
    );
    expect(probeHtml).toContain('&quot;isLoading&quot;:false');
    expect(probeHtml).toContain('&quot;role&quot;:&quot;super_admin&quot;');

    const shellHtml = renderToString(
      React.createElement(
        AuthProvider,
        {
          initialUser,
          children: React.createElement(
            DashboardShell,
            { initialUser, children: React.createElement('div', null, 'Dashboard Content Ready') }
          ),
        }
      )
    );
    expect(shellHtml).toContain('Dashboard Content Ready');
    expect(shellHtml).not.toContain('Loading workspace');
  });

  it('accepts consultant role in getServerAuthenticatedUser and reports session via GET /api/auth/session', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const { getServerAuthenticatedUser } = await import('@/lib/auth/server-component-session');
    const { GET: sessionGet } = await import('@/app/api/auth/session/route');

    // Unauthenticated returns authenticated: false
    const unauthRes = await sessionGet();
    expect(unauthRes.status).toBe(200);
    const unauthJson = await unauthRes.json();
    expect(unauthJson.authenticated).toBe(false);
    expect(unauthJson.user).toBeNull();

    // Consultant role with valid signature succeeds (prevents consultant login loop)
    const raw = encodeURIComponent(JSON.stringify({
      id: 'usr-con-1',
      email: 'consultant@test.edu',
      full_name: 'SAP Consultant',
      role: 'consultant',
      is_active: true,
      tenant_id: 'default',
    }));
    mockCookieMap.set(AUTH_COOKIE_NAME, raw);
    mockCookieMap.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(raw));

    const user = await getServerAuthenticatedUser();
    expect(user).not.toBeNull();
    expect(user?.role).toBe('consultant');

    const authRes = await sessionGet();
    const authJson = await authRes.json();
    expect(authJson.authenticated).toBe(true);
    expect(authJson.user?.role).toBe('consultant');
  });
});
