import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

let mockUser: UserProfile | null = null;

vi.mock('@/lib/auth/server-session', () => ({
  getAuthenticatedUserFromRequest: vi.fn(async () => mockUser),
}));

vi.mock('@/lib/supabase/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase/db')>();
  return {
    ...actual,
    isLiveSupabaseEnabled: vi.fn(() => false),
  };
});

import { GET as bankGET, POST as bankPOST } from '@/app/api/settings/bank-accounts/route';

function makeUser(role: UserProfile['role'], institute_id = 'inst-1'): UserProfile {
  return {
    id: `usr-${role}`,
    email: `${role}@example.com`,
    full_name: `Test ${role}`,
    role,
    is_active: true,
    tenant_id: 'default',
    institute_id,
    allowed_institutes: [institute_id],
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  };
}

describe('MST-001 Phase 0D-1 — Bank Account API Auth, RBAC & Masking', () => {
  beforeEach(() => {
    store.settings = {
      ...store.settings,
      authorized_bank_accounts: [
        {
          id: 'syn-bank-01',
          account_holder_name: 'Synthetic Training Institute',
          bank_name: 'Synthetic Bank',
          account_number: '9999000011112222',
          upi_id: 'synthetic@testbank',
          is_primary: true,
          is_active: true,
          is_verified: true,
          verification_status: 'verified',
          is_archived: false,
        },
      ],
    } as any;
    mockUser = null;
  });

  it('rejects unauthenticated GET and POST with HTTP 401', async () => {
    expect((await bankGET(new NextRequest('http://localhost/api/settings/bank-accounts'))).status).toBe(401);
    expect(
      (
        await bankPOST(
          new NextRequest('http://localhost/api/settings/bank-accounts', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'verify', account_id: 'syn-bank-01' }),
          })
        )
      ).status
    ).toBe(401);
  });

  it('blocks student role from GET with HTTP 403', async () => {
    mockUser = makeUser('student');
    const res = await bankGET(new NextRequest('http://localhost/api/settings/bank-accounts'));
    expect(res.status).toBe(403);
  });

  it('masks account_number for counsellor role while returning full number for accountant', async () => {
    mockUser = makeUser('counsellor');
    const cRes = await bankGET(new NextRequest('http://localhost/api/settings/bank-accounts'));
    const cJson = await cRes.json();
    expect(cRes.status).toBe(200);
    expect(cJson.accounts[0].account_number_masked).toBe(true);
    expect(cJson.accounts[0].account_number).toMatch(/^\*+2222$/);

    mockUser = makeUser('accountant');
    const aRes = await bankGET(new NextRequest('http://localhost/api/settings/bank-accounts'));
    const aJson = await aRes.json();
    expect(aRes.status).toBe(200);
    expect(aJson.accounts[0].account_number).toBe('9999000011112222');
  });

  it('blocks non-admin roles (accountant, counsellor, student) from POST with HTTP 403', async () => {
    for (const role of ['accountant', 'counsellor', 'student'] as const) {
      mockUser = makeUser(role);
      const res = await bankPOST(
        new NextRequest('http://localhost/api/settings/bank-accounts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'archive', account_id: 'syn-bank-01' }),
        })
      );
      expect(res.status).toBe(403);
    }
  });
});

describe('MST-001 Phase 0D-1 — Proposed bank_account_presets RLS (PGlite)', () => {
  const U = {
    superAdmin: '00000000-0000-4000-8000-000000000001',
    admin1: '00000000-0000-4000-8000-000000000002',
    counsellor1: '00000000-0000-4000-8000-000000000003',
    student1: '00000000-0000-4000-8000-000000000004',
  };

  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        role text,
        is_active boolean DEFAULT true,
        institute_id text,
        allowed_institutes text[] DEFAULT '{}',
        tenant_wide_access boolean DEFAULT false
      );
      CREATE TABLE public.bank_account_presets (
        id text PRIMARY KEY,
        account_holder_name text NOT NULL,
        bank_name text NOT NULL,
        account_number text NOT NULL,
        is_active boolean DEFAULT true,
        is_verified boolean DEFAULT false,
        is_archived boolean DEFAULT false,
        verification_status text DEFAULT 'pending'
      );
      INSERT INTO public.profiles VALUES
        ('${U.superAdmin}', 'super_admin', true, 'inst-1', ARRAY['inst-1','inst-2'], true),
        ('${U.admin1}', 'admin', true, 'inst-1', ARRAY['inst-1'], false),
        ('${U.counsellor1}', 'counsellor', true, 'inst-1', ARRAY['inst-1'], false),
        ('${U.student1}', 'student', true, 'inst-1', ARRAY['inst-1'], false);
      INSERT INTO public.bank_account_presets (id, account_holder_name, bank_name, account_number, is_active, is_verified, is_archived, verification_status) VALUES
        ('syn-1', 'Syn Inst1 Verified', 'Syn Bank', '000011112222', true, true, false, 'verified'),
        ('syn-2', 'Syn Inst1 Pending', 'Syn Bank', '000011113333', true, false, false, 'pending'),
        ('syn-3', 'Syn Inst2 Verified', 'Syn Bank', '000011114444', true, true, false, 'verified');
    `);

    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/proposed/20261229_harden_bank_account_presets_rls.sql'),
      'utf8'
    );
    await db.exec(sql);
    await db.exec(`
      UPDATE public.bank_account_presets SET institute_id = 'inst-1' WHERE id IN ('syn-1','syn-2');
      UPDATE public.bank_account_presets SET institute_id = 'inst-2' WHERE id = 'syn-3';
      GRANT USAGE ON SCHEMA public TO authenticated;
      GRANT SELECT ON public.profiles TO authenticated;
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  async function rpcAs(uid: string, includePending = false) {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${uid}';`);
    try {
      const res = await db.query<{ id: string; account_number: string; account_number_masked: boolean }>(
        `SELECT id, account_number, account_number_masked FROM public.get_authorized_bank_account_presets($1, false)`,
        [includePending]
      );
      return res.rows;
    } finally {
      await db.exec(`RESET ROLE; RESET request.jwt.claim.sub;`);
    }
  }

  it('denies direct table SELECT by authenticated role (prevents masking bypass)', async () => {
    await db.exec(`SET ROLE authenticated; SET request.jwt.claim.sub = '${U.counsellor1}';`);
    try {
      await expect(db.query(`SELECT account_number FROM public.bank_account_presets`)).rejects.toThrow(
        /permission denied/i
      );
    } finally {
      await db.exec(`RESET ROLE; RESET request.jwt.claim.sub;`);
    }
  });

  it('blocks student from RPC with 42501 Forbidden', async () => {
    await expect(rpcAs(U.student1)).rejects.toThrow(/Forbidden/i);
  });

  it('masks account_number at the database layer for counsellor in own institute only', async () => {
    const rows = await rpcAs(U.counsellor1, true); // tries to escalate include_pending
    expect(rows.map((r) => r.id)).toEqual(['syn-1']);
    expect(rows[0].account_number_masked).toBe(true);
    expect(rows[0].account_number).toMatch(/^\*+2222$/);
  });

  it('allows institute admin to view unmasked pending rows in own institute only', async () => {
    const rows = await rpcAs(U.admin1, true);
    expect(rows.map((r) => r.id)).toEqual(['syn-1', 'syn-2']);
    expect(rows[0].account_number_masked).toBe(false);
    expect(rows[0].account_number).toBe('000011112222');
  });

  it('allows super_admin to view all institutes', async () => {
    const rows = await rpcAs(U.superAdmin, true);
    expect(rows.map((r) => r.id)).toEqual(['syn-1', 'syn-2', 'syn-3']);
  });
});

describe('MST-001 Phase 0D-1 — Explicit Staging Script Allowlist', () => {
  it('blocks unknown non-allowlisted Supabase project refs', () => {
    const scripts = [
      'scripts/provision-staging-auth-users.mjs',
      'scripts/seed-staging-database.mjs',
      'scripts/verify-step3-synthetic-accounts.mjs',
    ];
    for (const s of scripts) {
      const res = spawnSync(process.execPath, [s], {
        env: {
          ...process.env,
          STAGING_SUPABASE_URL: 'https://unknownproj999.supabase.co',
          STAGING_SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
          STAGING_SUPABASE_ANON_KEY: 'dummy-anon',
        },
        encoding: 'utf8',
      });
      expect(res.status).not.toBe(0);
      expect(res.stderr + res.stdout).toMatch(/ALLOWED_STAGING_REFS/i);
    }
  });
});
