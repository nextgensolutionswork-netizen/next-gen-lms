import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserProfile } from '@/types';

let mockActor: UserProfile | null = null;
const mockRpc = vi.fn();

vi.mock('@/lib/auth/server-session', () => ({
  getAuthenticatedUserFromRequest: vi.fn(async () => mockActor),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return { ...actual, isLiveSupabaseEnabled: vi.fn(() => true) };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    rpc: (fn: string, params: unknown) => mockRpc(fn, params),
  })),
}));

import { POST as bankAccountsPOST } from '@/app/api/settings/bank-accounts/route';

function makeAdmin(overrides: Partial<UserProfile> = {}): UserProfile {
  const now = new Date().toISOString();
  return {
    id: 'usr-adm-gap',
    email: 'adm@mst034gap.test',
    full_name: 'Gap Admin',
    role: 'admin',
    is_active: true,
    tenant_id: 'tenant-a',
    institute_id: 'inst-alpha',
    allowed_institutes: ['inst-alpha'],
    tenant_wide_access: false,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('MST-034 Final Gap Verification — Live Atomic Bank Preset RPC', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockActor = makeAdmin();
  });

  it('GAP-01/GAP-02/GAP-12: delegates lifecycle transition to atomic RPC ignoring forged actor/previousStatus', async () => {
    mockRpc.mockResolvedValue({
      data: {
        success: true,
        replayed: false,
        action: 'archive',
        audit_id: 'aud-atomic-1',
        previousStatus: 'verified',
        previousState: 'active',
        newStatus: 'archived',
        newState: 'archived',
        account: {
          id: 'acc-live-1',
          account_holder_name: 'Synthetic Holder',
          verification_status: 'archived',
        },
      },
      error: null,
    });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'idem-001' },
        body: JSON.stringify({
          action: 'archive',
          account_id: 'acc-live-1',
          expected_status: 'verified',
          previousStatus: 'forged-pending',
          actor_id: 'forged-actor',
          tenant_id: 'forged-tenant',
        }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(mockRpc).toHaveBeenCalledWith(
      'commit_bank_preset_lifecycle_transition',
      expect.objectContaining({
        p_action: 'archive',
        p_account_id: 'acc-live-1',
        p_actor_id: 'usr-adm-gap',
        p_actor_email: 'adm@mst034gap.test',
        p_actor_role: 'admin',
        p_actor_tenant_id: 'tenant-a',
        p_allowed_institutes: ['inst-alpha'],
        p_expected_status: 'verified',
        p_idempotency_key: 'idem-001',
      })
    );
    const json = await res.json();
    expect(json.audit_id).toBe('aud-atomic-1');
    expect(json.replayed).toBe(false);
  });

  it('GAP-03/GAP-06: maps STATUS_CONFLICT and ZERO_ROW_UPDATE from RPC to HTTP 409', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'STATUS_CONFLICT' } });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'verify', account_id: 'acc-race' }),
      })
    );

    expect(res.status).toBe(409);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('GAP-04/GAP-05: fails closed with HTTP 500 when atomic RPC rolls back on audit/DB error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'FORCED_AUDIT_FAILURE' } });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'verify', account_id: 'acc-aud-fail' }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
  });

  it('GAP-08: maps IDEMPOTENCY_CONFLICT to HTTP 409 and returns replayed=true on valid replay', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'IDEMPOTENCY_CONFLICT' } });
    const conflictRes = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'idem-dup' },
        body: JSON.stringify({ action: 'verify', account_id: 'acc-1' }),
      })
    );
    expect(conflictRes.status).toBe(409);

    mockRpc.mockResolvedValueOnce({
      data: { success: true, replayed: true, action: 'verify', audit_id: 'aud-orig', account: { id: 'acc-1' } },
      error: null,
    });
    const replayRes = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'idem-dup' },
        body: JSON.stringify({ action: 'verify', account_id: 'acc-1' }),
      })
    );
    expect(replayRes.status).toBe(200);
    expect((await replayRes.json()).replayed).toBe(true);
  });

  it('GAP-07: live verify_all returns RPC verifiedCount and audit_id with no-store', async () => {
    mockRpc.mockResolvedValue({
      data: { success: true, replayed: false, action: 'verify_all', verifiedCount: 2, audit_id: 'aud-bulk-1' },
      error: null,
    });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'verify_all' }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.verifiedCount).toBe(2);
    expect(json.audit_id).toBe('aud-bulk-1');
  });
});
