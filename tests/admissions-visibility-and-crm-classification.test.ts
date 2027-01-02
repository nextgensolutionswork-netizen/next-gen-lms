import { clearPaymentTransactionHydrationCache } from '@/lib/services/payment-workflow-transaction';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getAdmissionsRoute } from '@/app/api/admissions/route';
import { GET as getCrmSummaryRoute } from '@/app/api/crm/summary/route';
import { getLeads } from '@/lib/services/crm-service';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignature, getAuthCookieSecret } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import type { UserProfile } from '@/types';

const VINEETHAA_ID = '7ead8be8-7101-4a59-bec6-7a01a1c98f09';
const MOHAN_ID = '33dc6980-d1a6-4e70-8386-932aae1cf672';
const RADHIKA_ID = 'f25da21c-73ae-4bab-a432-bdc2e39806bf';
const ADMIN_ID = '00de0997-dd11-4f44-be7c-efe0cba84a96';
const SUPER_ADMIN_ID = '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630';

const PROD_PROFILES: UserProfile[] = [
  { id: SUPER_ADMIN_ID, email: 'dilip.palukuri@gmail.com', full_name: 'Dilip Palukuri', role: 'super_admin', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:21:34Z', updated_at: '2026-11-28T08:21:34Z' },
  { id: ADMIN_ID, email: 'niranjan.emparala@gmail.com', full_name: 'Niranjan Emparala', role: 'admin', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:31:40Z', updated_at: '2026-11-28T08:31:40Z' },
  { id: RADHIKA_ID, email: 'nextgen.radhika@gmail.com', full_name: 'Radhika', role: 'counsellor_lead', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:33:08Z', updated_at: '2026-11-28T08:33:08Z' },
  { id: VINEETHAA_ID, email: 'vineethaa.myerp@gmail.com', full_name: 'Vineethaa', role: 'counsellor', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:33:08Z', updated_at: '2026-11-28T08:33:08Z' },
  { id: MOHAN_ID, email: 'mohanreddyc.erp@gmail.com', full_name: 'Mohan Reddy', role: 'counsellor', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:33:08Z', updated_at: '2026-11-28T08:33:08Z' },
  { id: 'stu-unauth-01', email: 'student.unauth@example.com', full_name: 'Student Unauth', role: 'student', is_active: true, tenant_id: 'default', created_at: '2026-11-28T08:33:08Z', updated_at: '2026-11-28T08:33:08Z' },
];

const PROD_ADMISSIONS = [
  // 6 assigned to Vineethaa (including ADM-2026-0010, 0012, 0013 which are in VERIFIED_HISTORICAL_ADMISSIONS)
  ...['0004', '0005', '0006', '0010', '0012', '0013'].map((num, i) => ({
    id: `adm-v-${i}`,
    admission_number: `ADM-2026-${num}`,
    student_name: `Vineethaa Student ${num}`,
    phone: `+91 900000001${i}`,
    email: `v.student.${num}@example.com`,
    course_id: 'crs-fico-01',
    course_fee: 45000,
    discount: 5000,
    net_payable: 40000,
    payment_plan: 'Full Payment',
    admission_date: '2026-11-28',
    status: 'Confirmed',
    counsellor_id: VINEETHAA_ID,
    lead_id: `lead-v-${i}`,
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
    created_at: `2026-11-28T10:0${i}:00Z`,
  })),
  // 2 assigned to Mohan (including ADM-2026-0002 which is in VERIFIED_HISTORICAL_ADMISSIONS)
  ...['0002', '0003'].map((num, i) => ({
    id: `adm-m-${i}`,
    admission_number: `ADM-2026-${num}`,
    student_name: `Mohan Student ${num}`,
    phone: `+91 900000002${i}`,
    email: `m.student.${num}@example.com`,
    course_id: 'crs-fico-01',
    course_fee: 45000,
    discount: 0,
    net_payable: 45000,
    payment_plan: 'Installments',
    admission_date: '2026-11-28',
    status: 'Confirmed',
    counsellor_id: MOHAN_ID,
    lead_id: `lead-m-${i}`,
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
    created_at: `2026-11-28T09:0${i}:00Z`,
  })),
];

const PROD_LEADS = PROD_ADMISSIONS.map((a) => ({
  id: a.lead_id,
  lead_code: `LD-${a.admission_number}`,
  full_name: a.student_name,
  phone: a.phone,
  email: a.email,
  stage: 'Converted',
  counsellor_id: a.counsellor_id,
  created_by: a.counsellor_id,
  institute_id: 'inst-myerp-hub',
  institute_name: 'MyERP Hub',
  tenant_id: 'default',
  created_at: a.created_at,
  updated_at: a.created_at,
}));

async function buildSignedCookieHeader(user: UserProfile) {
  const payload = encodeURIComponent(JSON.stringify(user));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function makeSupabaseMock(options: { admError?: string } = {}) {
  const staleSnapshot = {
    admissions: PROD_ADMISSIONS.map((a) => ({
      ...a,
      institute_id: null,
      institute_name: null,
    })),
    students: [],
    payments: [],
    receipts: [],
    feeAccounts: [],
    studentFees: [],
    studentPayments: [],
    installments: [],
    onboardingCases: [],
    onboardingAuditLogs: [],
    auditLogs: [],
    notifications: [],
  };

  function makeChain(rows: any[], errorMessage?: string) {
    const res = { data: errorMessage ? null : rows, error: errorMessage ? { message: errorMessage } : null };
    const chain: any = {
      eq: (col: string, val: any) => {
        if (errorMessage) return makeChain([], errorMessage);
        const filtered = rows.filter((r) => r[col] === val);
        return makeChain(filtered, errorMessage);
      },
      in: (col: string, vals: any[]) => {
        if (errorMessage) return makeChain([], errorMessage);
        const filtered = rows.filter((r) => vals.includes(r[col]));
        return makeChain(filtered, errorMessage);
      },
      or: () => makeChain(rows, errorMessage),
      order: () => makeChain(rows, errorMessage),
      limit: () => makeChain(rows, errorMessage),
      range: () => makeChain(rows, errorMessage),
      maybeSingle: async () => ({
        data: errorMessage ? null : rows[0] || null,
        error: errorMessage ? { message: errorMessage } : null,
      }),
      single: async () => ({
        data: errorMessage ? null : rows[0] || null,
        error: errorMessage ? { message: errorMessage } : rows[0] ? null : { code: 'PGRST116', message: 'No rows' },
      }),
      then: (resolve: any) => Promise.resolve(res).then(resolve),
    };
    return chain;
  }

  return {
    from: vi.fn((table: string) => ({
      select: () => {
        if (table === 'revoked_auth_sessions') {
          return { in: () => ({ gt: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
        }
        if (table === 'profiles') return makeChain(PROD_PROFILES);
        if (table === 'fee_workflow_state') return makeChain([{ tenant_id: 'default', revision: 17, snapshot: staleSnapshot }]);
        if (table === 'admissions') return makeChain(PROD_ADMISSIONS, options.admError);
        if (table === 'leads') return makeChain(PROD_LEADS);
        if (table === 'crm_teams') return makeChain([{ id: 'team-radhika', tenant_id: 'default', name: 'Radhika Team', leader_id: RADHIKA_ID }]);
        if (table === 'crm_team_members') return makeChain([{ team_id: 'team-radhika', tenant_id: 'default', member_id: VINEETHAA_ID }]);
        return makeChain([]);
      },
    })),
  };
}

describe('Admissions Visibility & CRM Conversion Classification (Production-Shaped)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearPaymentTransactionHydrationCache();
    store.admissions = [];
    store.students = [];
    store.leads = [];
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tgohtdzwehhjfahtgovq.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
  });

  it('returns exact scoped admissions for all 4 roles and prioritizes authoritative DB institute fields over stale snapshot', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock() as any);

    const expectations: Array<{ user: UserProfile; expectedCount: number }> = [
      { user: PROD_PROFILES[0], expectedCount: 8 }, // super_admin
      { user: PROD_PROFILES[1], expectedCount: 8 }, // admin
      { user: PROD_PROFILES[2], expectedCount: 6 }, // counsellor_lead (Radhika -> Vineethaa's 6)
      { user: PROD_PROFILES[3], expectedCount: 6 }, // counsellor (Vineethaa -> 6)
      { user: PROD_PROFILES[4], expectedCount: 2 }, // counsellor (Mohan -> 2)
    ];

    for (const { user, expectedCount } of expectations) {
      const cookie = await buildSignedCookieHeader(user);
      const res = await getAdmissionsRoute(
        new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie } })
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.admissions).toHaveLength(expectedCount);
      for (const adm of json.admissions) {
        expect(adm.institute_id).toBe('inst-myerp-hub');
        expect(adm.institute_name).toBe('MyERP Hub');
        expect(adm.course_fee).toBe(45000);
      }
    }
  });

  it('returns 503 on database error (never stale 0 records or 403), 401 when unauthenticated, and 403 for unauthorized role', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock({ admError: 'connection timeout' }) as any);

    // Database error -> 503
    const vineethaaCookie = await buildSignedCookieHeader(PROD_PROFILES[3]);
    const dbErrRes = await getAdmissionsRoute(
      new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie: vineethaaCookie } })
    );
    expect(dbErrRes.status).toBe(503);
    const dbErrJson = await dbErrRes.json();
    expect(dbErrJson.success).toBe(false);
    expect(dbErrJson.error).toContain('Failed to load admissions');

    // Unauthenticated -> 401
    const unauthRes = await getAdmissionsRoute(new NextRequest('http://localhost:3000/api/admissions'));
    expect(unauthRes.status).toBe(401);

    // Unauthorized role -> 403
    const studentCookie = await buildSignedCookieHeader(PROD_PROFILES[5]);
    const forbiddenRes = await getAdmissionsRoute(
      new NextRequest('http://localhost:3000/api/admissions', { headers: { cookie: studentCookie } })
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it('classifies all 8 converted leads as active conversions with 0 historical and 0 integrity errors', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock() as any);

    const admin = PROD_PROFILES[1];
    const leads = await getLeads({}, admin);
    expect(leads).toHaveLength(8);
    for (const lead of leads) {
      expect((lead as any).conversion_info?.status).toBe('active');
      expect((lead as any).conversion_info?.isIntegrityError).toBe(false);
    }

    const adminCookie = await buildSignedCookieHeader(admin);
    const summaryRes = await getCrmSummaryRoute(
      new NextRequest('http://localhost:3000/api/crm/summary', { headers: { cookie: adminCookie } })
    );
    const summaryJson = await summaryRes.json();
    expect(summaryRes.status).toBe(200);
    expect(summaryJson.metrics.activeConversions).toBe(8);
    expect(summaryJson.metrics.historicalConversions).toBe(0);
    expect(summaryJson.metrics.integrityErrors).toBe(0);
  });
});
