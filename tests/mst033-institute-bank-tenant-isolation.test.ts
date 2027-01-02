import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import { bankAccountService } from '@/lib/services/bank-account-service';
import { createInstituteBrand, updateInstituteBrand } from '@/lib/services/institute-service';
import type { AuthorizedBankAccount, InstituteBrand, UserProfile } from '@/types';

let mockActor: UserProfile | null = null;
let mockLiveEnabled = false;
const mockRpc = vi.fn();

vi.mock('@/lib/auth/server-session', () => ({
  getAuthenticatedUserFromRequest: vi.fn(async () => mockActor),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return { ...actual, isLiveSupabaseEnabled: vi.fn(() => mockLiveEnabled) };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    rpc: (fn: string, params: unknown) => mockRpc(fn, params),
  })),
}));

import { POST as bankAccountsPOST } from '@/app/api/settings/bank-accounts/route';
import { GET as institutesGET, POST as institutesPOST } from '@/app/api/settings/institutes/route';

function makeUser(
  id: string,
  role: UserProfile['role'],
  opts: Partial<UserProfile> = {}
): UserProfile {
  const now = new Date().toISOString();
  return {
    id,
    email: `${id}@mst033.test`,
    full_name: `User ${id}`,
    role,
    is_active: true,
    tenant_id: 'tenant-a',
    institute_id: 'inst-alpha',
    allowed_institutes: ['inst-alpha'],
    tenant_wide_access: false,
    created_at: now,
    updated_at: now,
    ...opts,
  };
}

function makePreset(
  id: string,
  institute_id: string,
  tenant_id = 'tenant-a',
  status: AuthorizedBankAccount['verification_status'] = 'pending'
): AuthorizedBankAccount & { tenant_id: string } {
  const now = new Date().toISOString();
  return {
    id,
    account_holder_name: `Holder ${id}`,
    bank_name: 'Test Bank',
    account_number: `1234567890-${id}`,
    branch: 'Main',
    account_type: 'Current',
    institute_id,
    tenant_id,
    is_primary: false,
    is_active: status === 'verified',
    is_verified: status === 'verified',
    verification_status: status,
    is_archived: false,
    created_at: now,
    updated_at: now,
  };
}

describe('MST-033 — Institute and Bank Registry Tenant Isolation (CFG-003, CFG-004, CFG-007)', () => {
  const superAdmin = makeUser('usr-sa-033', 'super_admin', {
    tenant_id: 'default',
    tenant_wide_access: true,
  });
  const adminAlpha = makeUser('usr-adm-alpha-033', 'admin', {
    tenant_id: 'tenant-a',
    institute_id: 'inst-alpha',
    allowed_institutes: ['inst-alpha'],
    tenant_wide_access: false,
  });
  const inactiveAdmin = makeUser('usr-adm-inactive-033', 'admin', {
    is_active: false,
  });

  let savedSettings: typeof store.settings;
  let savedInstitutes: InstituteBrand[] | undefined;
  let savedAuditLogs: any[];

  beforeEach(() => {
    vi.clearAllMocks();
    mockActor = null;
    mockLiveEnabled = false;
    savedSettings = structuredClone(store.settings);
    savedInstitutes = store.institutes ? structuredClone(store.institutes) : undefined;
    savedAuditLogs = [...store.auditLogs];
    store.auditLogs = [];
    store.institutes = [
      { id: 'inst-alpha', name: 'Alpha Institute', code: 'ALPHA', is_active: true, created_at: '', updated_at: '' },
      { id: 'inst-beta', name: 'Beta Institute', code: 'BETA', is_active: true, created_at: '', updated_at: '' },
    ];
    store.settings.authorized_bank_accounts = [
      makePreset('acc-alpha', 'inst-alpha', 'tenant-a', 'pending'),
      makePreset('acc-beta', 'inst-beta', 'tenant-a', 'pending'),
      makePreset('acc-foreign-tenant', 'inst-alpha', 'tenant-b', 'pending'),
    ];
    vi.spyOn(store, 'hydrateFromDisk').mockImplementation(() => true);
    vi.spyOn(store, 'persistSync').mockImplementation(() => true);
    vi.spyOn(store, 'persist').mockImplementation(() => true);
  });

  afterEach(() => {
    store.settings = savedSettings;
    store.institutes = savedInstitutes as InstituteBrand[];
    store.auditLogs = savedAuditLogs;
    vi.restoreAllMocks();
  });

  it('denies inactive, cross-institute, and cross-tenant actors in bankAccountService lifecycle methods', () => {
    expect(() =>
      bankAccountService.verifyBankAccount('acc-alpha', inactiveAdmin.id, inactiveAdmin.full_name, inactiveAdmin)
    ).toThrow(/Forbidden.*Inactive/i);

    expect(() =>
      bankAccountService.verifyBankAccount('acc-beta', adminAlpha.id, adminAlpha.full_name, adminAlpha)
    ).toThrow(/Forbidden.*Cross-institute/i);

    expect(() =>
      bankAccountService.setAccountPending('acc-beta', adminAlpha.id, adminAlpha.full_name, adminAlpha)
    ).toThrow(/Forbidden.*Cross-institute/i);

    expect(() =>
      bankAccountService.archiveBankAccount('acc-beta', adminAlpha.id, adminAlpha.full_name, adminAlpha)
    ).toThrow(/Forbidden.*Cross-institute/i);

    expect(() =>
      bankAccountService.verifyBankAccount('acc-foreign-tenant', adminAlpha.id, adminAlpha.full_name, adminAlpha)
    ).toThrow(/Forbidden.*Cross-tenant/i);
  });

  it('scopes verifyAllBankAccounts to authorized tenant and institute presets for non-super_admin', () => {
    const count = bankAccountService.verifyAllBankAccounts(adminAlpha.id, adminAlpha.full_name, adminAlpha);
    expect(count).toBe(1);
    expect(store.settings.authorized_bank_accounts?.find((a) => a.id === 'acc-alpha')?.is_verified).toBe(true);
    expect(store.settings.authorized_bank_accounts?.find((a) => a.id === 'acc-beta')?.is_verified).toBe(false);
    expect(store.settings.authorized_bank_accounts?.find((a) => a.id === 'acc-foreign-tenant')?.is_verified).toBe(false);
  });

  it('blocks cross-institute POST /api/settings/bank-accounts mutations in live mode with 403 and no-store', async () => {
    mockActor = adminAlpha;
    mockLiveEnabled = true;
    mockRpc.mockResolvedValue({ data: null, error: { message: 'FORBIDDEN_INSTITUTE' } });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'verify', account_id: 'acc-beta' }),
      })
    );

    expect(res.status).toBe(403);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(mockRpc).toHaveBeenCalledWith(
      'commit_bank_preset_lifecycle_transition',
      expect.objectContaining({
        p_action: 'verify',
        p_account_id: 'acc-beta',
        p_allowed_institutes: ['inst-alpha'],
      })
    );
  });

  it('returns 404 when mutating a missing bank preset in live mode', async () => {
    mockActor = adminAlpha;
    mockLiveEnabled = true;
    mockRpc.mockResolvedValue({ data: null, error: { message: 'NOT_FOUND' } });

    const res = await bankAccountsPOST(
      new NextRequest('http://localhost/api/settings/bank-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'archive', account_id: 'acc-missing' }),
      })
    );

    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('scopes live verify_all exclusively to authorized institute presets', async () => {
    mockActor = adminAlpha;
    mockLiveEnabled = true;
    mockRpc.mockResolvedValue({
      data: { success: true, replayed: false, action: 'verify_all', verifiedCount: 1, audit_id: 'aud-1' },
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
    expect(mockRpc).toHaveBeenCalledWith(
      'commit_bank_preset_lifecycle_transition',
      expect.objectContaining({
        p_action: 'verify_all',
        p_allowed_institutes: ['inst-alpha'],
        p_tenant_wide_access: false,
      })
    );
  });

  it('scopes GET /api/settings/institutes to authorized institutes for scoped admin and allows all for super_admin', async () => {
    mockActor = adminAlpha;
    const resScoped = await institutesGET(new NextRequest('http://localhost/api/settings/institutes'));
    expect(resScoped.status).toBe(200);
    expect(resScoped.headers.get('cache-control')).toContain('no-store');
    const jsonScoped = await resScoped.json();
    expect(jsonScoped.institutes.map((i: InstituteBrand) => i.id)).toEqual(['inst-alpha']);

    mockActor = superAdmin;
    const resSA = await institutesGET(new NextRequest('http://localhost/api/settings/institutes'));
    expect(resSA.status).toBe(200);
    const jsonSA = await resSA.json();
    expect(jsonSA.institutes).toHaveLength(2);
  });

  it('blocks scoped admin from creating institutes or mutating foreign institutes', async () => {
    mockActor = adminAlpha;

    const createRes = await institutesPOST(
      new NextRequest('http://localhost/api/settings/institutes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'create', name: 'Rogue Institute' }),
      })
    );
    expect(createRes.status).toBe(403);
    expect(createRes.headers.get('cache-control')).toContain('no-store');

    const updateRes = await institutesPOST(
      new NextRequest('http://localhost/api/settings/institutes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'update', id: 'inst-beta', name: 'Hijacked Beta' }),
      })
    );
    expect(updateRes.status).toBe(403);
    expect(updateRes.headers.get('cache-control')).toContain('no-store');

    const arrayRes = await institutesPOST(
      new NextRequest('http://localhost/api/settings/institutes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([{ action: 'create', name: 'Array' }]),
      })
    );
    expect(arrayRes.status).toBe(400);
    expect(arrayRes.headers.get('cache-control')).toContain('no-store');
  });

  it('rejects inactive and unauthorized direct institute-service calls', async () => {
    await expect(createInstituteBrand(inactiveAdmin, { name: 'Blocked' })).rejects.toThrow(/Forbidden/i);
    await expect(createInstituteBrand(adminAlpha, { name: 'Scoped Blocked' })).rejects.toThrow(/Forbidden/i);
    await expect(updateInstituteBrand(adminAlpha, 'inst-beta', { name: 'Cross Blocked' })).rejects.toThrow(/Forbidden/i);
  });
});
