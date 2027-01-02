import { readFileSync } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

let mockActor: UserProfile | null = null;
let mockLiveEnabled = false;
const mockUpsert = vi.fn();

vi.mock('@/lib/auth/server-session', () => ({
  getAuthenticatedUserFromRequest: vi.fn(async () => mockActor),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return {
    ...actual,
    isLiveSupabaseEnabled: vi.fn(() => mockLiveEnabled),
  };
});

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === 'system_settings') {
        return {
          upsert: (payload: unknown) => mockUpsert(payload),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  })),
}));

import { GET as settingsGET, POST as settingsPOST } from '@/app/api/settings/route';
import { GET as bankAccountsGET } from '@/app/api/settings/bank-accounts/route';

function makeUser(id: string, role: UserProfile['role'], tenant_id = 'tenant-a'): UserProfile {
  const now = new Date().toISOString();
  return {
    id,
    email: `${id}@mst032.test`,
    full_name: `User ${id}`,
    role,
    is_active: true,
    tenant_id,
    created_at: now,
    updated_at: now,
  };
}

describe('MST-032 — Broad Settings and Bank Preset Disclosure (CFG-001, CFG-002, DB-BASE-001)', () => {
  const student = makeUser('usr-stu-032', 'student');
  const counsellor = makeUser('usr-cns-032', 'counsellor');
  const accountant = makeUser('usr-acc-032', 'accountant');
  const admin = makeUser('usr-adm-032', 'admin');

  let savedSettings: typeof store.settings;
  let savedAuditLogs: any[];

  beforeEach(() => {
    vi.clearAllMocks();
    mockActor = null;
    mockLiveEnabled = false;
    savedSettings = { ...store.settings };
    savedAuditLogs = [...store.auditLogs];
    store.auditLogs = [];
    vi.spyOn(store, 'hydrateFromDisk').mockImplementation(() => true);
    vi.spyOn(store, 'persistSync').mockImplementation(() => true);
    vi.spyOn(store, 'persist').mockImplementation(() => true);
    mockUpsert.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    store.settings = savedSettings;
    store.auditLogs = savedAuditLogs;
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated GET /api/settings with 401 and no-store', async () => {
    const res = await settingsGET(new NextRequest('http://localhost/api/settings'));
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('excludes bank, tax, preset, and admin fields from GET /api/settings for student and counsellor', async () => {
    for (const actor of [student, counsellor]) {
      mockActor = actor;
      const res = await settingsGET(new NextRequest('http://localhost/api/settings'));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.settings.institute_name).toBeDefined();

      expect(json.settings).not.toHaveProperty('authorized_bank_accounts');
      expect(json.settings).not.toHaveProperty('bank_account_no');
      expect(json.settings).not.toHaveProperty('bank_account_number');
      expect(json.settings).not.toHaveProperty('bank_ifsc');
      expect(json.settings).not.toHaveProperty('bank_name');
      expect(json.settings).not.toHaveProperty('upi_id');
      expect(json.settings).not.toHaveProperty('gst_number');
      expect(json.settings).not.toHaveProperty('maintenance_mode');
      expect(json.settings).not.toHaveProperty('enable_email_notifications');
    }
  });

  it('exposes finance fields to accountant while excluding authorized_bank_accounts and admin flags', async () => {
    mockActor = accountant;
    const res = await settingsGET(new NextRequest('http://localhost/api/settings'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.settings).toHaveProperty('bank_name');
    expect(json.settings).toHaveProperty('gst_number');
    expect(json.settings).not.toHaveProperty('authorized_bank_accounts');
    expect(json.settings).not.toHaveProperty('maintenance_mode');
    expect(json.settings).not.toHaveProperty('enable_email_notifications');
  });

  it('exposes admin fields to admin while still excluding authorized_bank_accounts from GET /api/settings', async () => {
    mockActor = admin;
    const res = await settingsGET(new NextRequest('http://localhost/api/settings'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.settings).toHaveProperty('bank_name');
    expect(json.settings).toHaveProperty('enable_email_notifications');
    expect(json.settings).not.toHaveProperty('authorized_bank_accounts');
  });

  it('rejects array JSON payloads on POST /api/settings with 400 and no-store', async () => {
    mockActor = admin;
    const res = await settingsPOST(
      new NextRequest('http://localhost/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([{ institute_name: 'Injected' }]),
      })
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('fails closed without mutating store when live system_settings upsert returns an error', async () => {
    mockActor = admin;
    mockLiveEnabled = true;
    mockUpsert.mockResolvedValue({ error: { message: 'rls denied' } });
    const originalName = store.settings.institute_name;

    const res = await settingsPOST(
      new NextRequest('http://localhost/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          institute_name: 'Should Not Persist 032',
          updated_by: 'forged-actor-id',
        }),
      })
    );

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(store.settings.institute_name).toBe(originalName);
    expect(store.auditLogs).toHaveLength(0);
  });

  it('attributes POST /api/settings audit log to authenticated actor and omits authorized_bank_accounts', async () => {
    mockActor = admin;
    mockLiveEnabled = true;
    const res = await settingsPOST(
      new NextRequest('http://localhost/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tagline: 'MST-032 Updated Tagline',
          logo_url: 'https://example.com/logo.png',
          enable_whatsapp_notifications: true,
          updated_by: 'forged-actor-id',
          updated_by_name: 'Forged Actor',
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.settings).not.toHaveProperty('authorized_bank_accounts');
    expect(store.auditLogs[0]?.user_id).toBe(admin.id);
    expect(store.auditLogs[0]?.user_name).toBe(admin.full_name);
    const upsertPayload = mockUpsert.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(upsertPayload).toBeDefined();
    expect(upsertPayload).not.toHaveProperty('logo_url');
    expect(upsertPayload).not.toHaveProperty('enable_whatsapp_notifications');
  });

  it('denies student access to GET /api/settings/bank-accounts and includes institute_id in live select', async () => {
    mockActor = student;
    const res = await bankAccountsGET(new NextRequest('http://localhost/api/settings/bank-accounts'));
    expect(res.status).toBe(403);

    const routeSrc = readFileSync(
      path.resolve(process.cwd(), 'app/api/settings/bank-accounts/route.ts'),
      'utf8'
    );
    expect(routeSrc).toContain('institute_id');
    expect(routeSrc).toContain('private, no-store');
  });

  it('verifies MST-032 forward and fail-closed rollback migrations remove public settings read policy', () => {
    const fwd = readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20261231140000_mst032_system_settings_rls.sql'),
      'utf8'
    );
    expect(fwd).toContain('ENABLE ROW LEVEL SECURITY');
    expect(fwd).toContain('DROP POLICY IF EXISTS "Public can view settings"');
    expect(fwd).toContain('REVOKE ALL ON TABLE public.system_settings FROM PUBLIC, anon;');
    expect(fwd).toContain("p.role IN ('super_admin', 'admin')");

    const rb = readFileSync(
      path.resolve(process.cwd(), 'supabase/rollbacks/20261231140000_mst032_system_settings_rls_rollback.sql'),
      'utf8'
    );
    expect(rb).toContain('ENABLE ROW LEVEL SECURITY');
    expect(rb).toContain('REVOKE ALL ON TABLE public.system_settings FROM PUBLIC, anon;');
    expect(rb).not.toContain('CREATE POLICY "Public can view settings"');
  });
});
