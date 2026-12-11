import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockGetUser = vi.fn();
const mockMaybeSingle = vi.fn();

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getUser: mockGetUser,
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mockMaybeSingle,
        })),
      })),
    })),
  })),
}));

import { proxy } from '@/proxy';

describe('P0 — Proxy API Authentication with Live Supabase Sessions', () => {
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example-project.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
  });

  afterEach(() => {
    if (originalSupabaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
    }
    if (originalAnonKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnonKey;
    }
  });

  it('allows PATCH /api/users when live Supabase session is valid even without next_gen_auth_user cookie', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: '11111111-1111-1111-1111-111111111111',
          email: 'superadmin@example.com',
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue({
      data: { role: 'super_admin', is_active: true },
      error: null,
    });

    const req = new NextRequest('http://localhost:3000/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });

  it('allows Bearer token authentication on protected API routes via Supabase Auth fallback', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: '22222222-2222-2222-2222-222222222222',
          email: 'admin@example.com',
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue({
      data: { role: 'admin', is_active: true },
      error: null,
    });

    const req = new NextRequest('http://localhost:3000/api/crm/leads', {
      method: 'GET',
      headers: { Authorization: 'Bearer test-jwt-token' },
    });
    const res = await proxy(req);
    expect(res.status).toBe(200);
    expect(mockGetUser).toHaveBeenCalledWith('test-jwt-token');
  });

  it('rejects PATCH /api/users with 401 Unauthenticated when both signed cookie and Supabase session are invalid/missing', async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'Auth session missing' },
    });

    const req = new NextRequest('http://localhost:3000/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await proxy(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json).toEqual({ error: 'Unauthenticated' });
  });

  it('rejects inactive Supabase users on protected API routes with 401 Unauthenticated', async () => {
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: '33333333-3333-3333-3333-333333333333',
          email: 'disabled@example.com',
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue({
      data: { role: 'admin', is_active: false },
      error: null,
    });

    const req = new NextRequest('http://localhost:3000/api/users', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
    });
    const res = await proxy(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json).toEqual({ error: 'Unauthenticated' });
  });
});
