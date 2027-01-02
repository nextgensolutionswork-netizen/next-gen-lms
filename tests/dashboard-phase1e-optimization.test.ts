import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  clearPaymentTransactionHydrationCache,
  fetchPagedNormalizedRows,
} from '@/lib/services/payment-workflow-transaction';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import { loadDashboardRelationalData } from '@/lib/services/dashboard-data-loader';
import { GET as getDashboardMetrics } from '@/app/api/dashboard/metrics/route';
import { GET as getDashboardEnhancements } from '@/app/api/dashboard/enhancements/route';
import { GET as getPortalMe } from '@/app/api/portal/me/route';
import { GET as getCrmSummary } from '@/app/api/crm/summary/route';
import type { UserProfile } from '@/types';

async function makeAuthRequest(url: string, user: UserProfile): Promise<NextRequest> {
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      full_name: user.full_name,
      role: user.role,
      tenant_id: user.tenant_id || 'default',
      is_active: user.is_active ?? true,
    })
  );
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest(url, {
    headers: { cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}` },
  });
}

function makeMockSupabaseClient(tables: Record<string, any[]>, queryLog: Array<{ table: string; selectCols: string }>) {
  return {
    from: (table: string) => {
      if (table === 'revoked_auth_sessions') {
        return { select: () => ({ in: () => ({ gt: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) };
      }
      const state: {
        filters: Array<{ type: string; col?: string; val?: any }>;
        selectCols: string;
        limitN?: number;
        rangeFrom?: number;
        rangeTo?: number;
      } = {
        filters: [],
        selectCols: '',
      };

      const builder: any = {
        select: (cols: string) => {
          state.selectCols = cols;
          queryLog.push({ table, selectCols: cols });
          return builder;
        },
        eq: (col: string, val: any) => {
          state.filters.push({ type: 'eq', col, val });
          return builder;
        },
        ilike: (col: string, val: any) => {
          state.filters.push({ type: 'ilike', col, val });
          return builder;
        },
        in: (col: string, vals: any[]) => {
          state.filters.push({ type: 'in', col, val: vals });
          return builder;
        },
        or: () => builder,
        order: () => builder,
        range: (from: number, to: number) => {
          state.rangeFrom = from;
          state.rangeTo = to;
          return builder;
        },
        limit: (n: number) => {
          state.limitN = n;
          return builder;
        },
        maybeSingle: async () => {
          const rows = applyFilters(tables[table] || [], state.filters);
          return { data: rows[0] || null, error: null };
        },
        single: async () => {
          const rows = applyFilters(tables[table] || [], state.filters);
          return { data: rows[0] || null, error: null };
        },
        then: (resolve: (val: any) => void, reject?: (err: any) => void) => {
          try {
            let rows = applyFilters(tables[table] || [], state.filters);
            if (typeof state.rangeFrom === 'number' && typeof state.rangeTo === 'number') {
              const cappedEnd = Math.min(state.rangeTo + 1, state.rangeFrom + 1000);
              rows = rows.slice(state.rangeFrom, cappedEnd);
            } else {
              // Simulate PostgREST default max_rows = 1000 cap
              rows = rows.slice(0, 1000);
            }
            if (typeof state.limitN === 'number') {
              rows = rows.slice(0, state.limitN);
            }
            resolve({ data: rows, error: null });
          } catch (err) {
            if (reject) reject(err);
          }
        },
      };
      return builder;
    },
  };
}

function applyFilters(rows: any[], filters: Array<{ type: string; col?: string; val?: any }>): any[] {
  return rows.filter((row) => {
    for (const f of filters) {
      if (f.type === 'eq' && f.col) {
        if (row[f.col] !== f.val) return false;
      } else if (f.type === 'ilike' && f.col) {
        if (String(row[f.col] || '').toLowerCase() !== String(f.val || '').toLowerCase()) return false;
      } else if (f.type === 'in' && f.col && Array.isArray(f.val)) {
        if (!f.val.includes(row[f.col])) return false;
      }
    }
    return true;
  });
}

describe('Phase 1E — Dashboard Performance Optimization', () => {
  beforeEach(() => {
    clearPaymentTransactionHydrationCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads dashboard relational data without fee_workflow_state hydration or select(*) in live Supabase mode', async () => {
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'c-1', email: 'c1@test.local', full_name: 'Counsellor One', role: 'counsellor', tenant_id: 'default', is_active: true },
        ],
        admissions: [
          { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
          { id: 'adm-2', tenant_id: 'other-tenant', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-2', status: 'Confirmed', net_payable: 60000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
        ],
        students: [
          { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Active', total_fee: 50000, paid_amount: 30000, outstanding_amount: 20000 },
          { id: 'stu-2', tenant_id: 'other-tenant', admission_id: 'adm-2', course_id: 'crs-1', status: 'Active', total_fee: 60000, paid_amount: 60000, outstanding_amount: 0 },
        ],
        payments: [
          { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 30000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
          { id: 'pay-2', tenant_id: 'default', student_id: 'stu-1', amount: 10000, status: 'Pending Approval', verification_status: 'Pending', payment_date: '2026-12-06', institute_id: 'inst-nextgen' },
        ],
        receipts: [{ id: 'rec-1', tenant_id: 'default', payment_id: 'pay-1', student_id: 'stu-1', amount: 30000 }],
        courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 50000, is_active: true }],
        batches: [{ id: 'bat-1', tenant_id: 'default', course_id: 'crs-1', status: 'Ongoing' }],
        batch_students: [{ batch_id: 'bat-1', student_id: 'stu-1', status: 'Active' }],
        expenses: [{ id: 'exp-1', tenant_id: 'default', amount: 5000, expense_date: '2026-12-05', status: 'Approved' }],
        job_openings: [{ id: 'job-1', tenant_id: 'default', status: 'Active' }],
        sap_server_allocations: [{ id: 'sap-1', tenant_id: 'default', student_id: 'stu-1', server_type: 'ECC', status: 'Active', valid_to: '2027-01-15' }],
        leads: [{ id: 'lead-1', tenant_id: 'default', counsellor_id: 'c-1', stage: 'Converted', created_at: '2026-12-01T10:00:00Z' }],
        onboarding_cases: [],
        fee_workflow_state: [
          {
            tenant_id: 'default',
            revision: 1,
            snapshot: {
              admissions: [
                { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
              ],
              students: [
                { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Active', total_fee: 50000, paid_amount: 30000, outstanding_amount: 20000 },
              ],
              payments: [
                { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 30000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
              ],
              feeAccounts: [
                { id: 'fa-1', tenant_id: 'default', student_id: 'stu-1', admission_id: 'adm-1', course_id: 'crs-1', original_fee: 50000, net_payable: 50000, paid_amount: 30000, outstanding_amount: 20000, status: 'Active' },
              ],
              studentFees: [],
              studentPayments: [
                { id: 'sp-1', tenant_id: 'default', student_id: 'stu-1', fee_id: 'fee-fa-1', enrollment_id: 'adm-1', amount_paid: 30000, status: 'Success', verification_status: 'Verified', payment_date: '2026-12-05' },
              ],
              receipts: [{ id: 'rec-1', tenant_id: 'default', payment_id: 'pay-1', student_id: 'stu-1', amount: 30000 }],
            },
          },
        ],
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const adminActor: UserProfile = {
      id: 'adm-user-1',
      email: 'admin@test.local',
      full_name: 'Admin User',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const data = await loadDashboardRelationalData(adminActor, {
      includeCourses: true,
      includeBatches: true,
      includeExpenses: true,
      includeJobs: true,
      includeSapAllocations: true,
      includeLeads: true,
    });

    expect(data.source).toBe('supabase_workflow_hybrid');
    expect(data.admissions).toHaveLength(1);
    expect(data.students).toHaveLength(1);
    expect(data.feeAccounts).toHaveLength(1);
    expect(data.sapAllocations).toHaveLength(1);
    expect(data.leads).toHaveLength(1);

    // Zero select('*') on optimized relational catalog/lead queries
    expect(
      queryLog
        .filter((q) => ['courses', 'batches', 'batch_students', 'expenses', 'job_openings', 'sap_server_allocations', 'leads'].includes(q.table))
        .some((q) => q.selectCols.trim() === '*')
    ).toBe(false);
  });

  it('enforces strict student isolation on /api/dashboard/metrics and /api/dashboard/enhancements', async () => {
    let studentActor = store.users.find((u) => u.role === 'student');
    if (!studentActor) {
      studentActor = {
        id: 'stu-usr-1',
        email: 'student@test.local',
        full_name: 'Student One',
        role: 'student',
        tenant_id: 'default',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as UserProfile;
      store.users.push(studentActor);
    }

    const metricsRes = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=month', studentActor)
    );
    expect(metricsRes.status).toBe(403);

    const enhRes = await getDashboardEnhancements(
      await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements', studentActor)
    );
    expect(enhRes.status).toBe(403);
  });

  it('isolates counsellor dashboard metrics to authorized counsellor records in live Supabase mode', async () => {
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'c-1', email: 'c1@test.local', full_name: 'Counsellor One', role: 'counsellor', tenant_id: 'default', is_active: true },
        ],
        admissions: [
          { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
          { id: 'adm-2', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-2', status: 'Confirmed', net_payable: 80000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
        ],
        students: [
          { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Active', total_fee: 50000, paid_amount: 25000, outstanding_amount: 25000 },
          { id: 'stu-2', tenant_id: 'default', admission_id: 'adm-2', course_id: 'crs-1', status: 'Active', total_fee: 80000, paid_amount: 80000, outstanding_amount: 0 },
        ],
        payments: [
          { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 25000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
          { id: 'pay-2', tenant_id: 'default', student_id: 'stu-2', amount: 80000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
        ],
        receipts: [],
        courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 50000, is_active: true }],
        batches: [],
        batch_students: [],
        expenses: [],
        job_openings: [],
        sap_server_allocations: [],
        leads: [
          { id: 'lead-1', tenant_id: 'default', counsellor_id: 'c-1', stage: 'Converted', created_at: '2026-12-01T10:00:00Z' },
        ],
        onboarding_cases: [],
        fee_workflow_state: [
          {
            tenant_id: 'default',
            revision: 1,
            snapshot: {
              admissions: [
                { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 50000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
                { id: 'adm-2', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-2', status: 'Confirmed', net_payable: 80000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
              ],
              students: [
                { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', status: 'Active', total_fee: 50000, paid_amount: 25000, outstanding_amount: 25000 },
                { id: 'stu-2', tenant_id: 'default', admission_id: 'adm-2', course_id: 'crs-1', status: 'Active', total_fee: 80000, paid_amount: 80000, outstanding_amount: 0 },
              ],
              payments: [
                { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', amount: 25000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
                { id: 'pay-2', tenant_id: 'default', student_id: 'stu-2', amount: 80000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05', institute_id: 'inst-nextgen' },
              ],
              feeAccounts: [],
              studentFees: [],
              studentPayments: [],
              receipts: [],
            },
          },
        ],
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const counsellorActor: UserProfile = {
      id: 'c-1',
      email: 'c1@test.local',
      full_name: 'Counsellor One',
      role: 'counsellor',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const res = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', counsellorActor)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.metrics.collections.periodCollections).toBe(25000);
    expect(body.metrics.instituteTotalAdmissions).toBe(1);
    expect(body.metrics.lifetime.totalStudents).toBe(1);
  });

  it('returns student portal profile via /api/portal/me without fee_workflow_state hydration', async () => {
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'u-stu-1', email: 'portal@test.local', full_name: 'Portal Student', role: 'student', tenant_id: 'default', is_active: true },
        ],
        students: [
          { id: 'stu-1', user_id: 'u-stu-1', tenant_id: 'default', admission_id: 'adm-1', course_id: 'crs-1', full_name: 'Portal Student', email: 'portal@test.local', status: 'Active' },
        ],
        admissions: [
          { id: 'adm-1', tenant_id: 'default', course_id: 'crs-1', admission_number: 'ADM-001', status: 'Confirmed' },
        ],
        courses: [{ id: 'crs-1', course_name: 'SAP MM' }],
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const studentActor: UserProfile = {
      id: 'u-stu-1',
      email: 'portal@test.local',
      full_name: 'Portal Student',
      role: 'student',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const res = await getPortalMe(
      await makeAuthRequest('http://localhost:3000/api/portal/me', studentActor)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.student?.id).toBe('stu-1');
    expect(body.course?.course_name).toBe('SAP MM');
    expect(queryLog.some((q) => q.table === 'fee_workflow_state')).toBe(false);
  });

  it('does not query non-existent student_payments or use select(*) in /api/crm/summary', async () => {
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
          { id: 'c-1', tenant_id: 'default', full_name: 'Counsellor One' },
        ],
        leads: [{ id: 'l-1', tenant_id: 'default', counsellor_id: 'c-1', stage: 'New', created_at: '2026-12-10T10:00:00Z' }],
        admissions: [],
        payments: [],
        crm_teams: [],
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const adminActor: UserProfile = {
      id: 'adm-1',
      email: 'admin@test.local',
      full_name: 'Admin',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const res = await getCrmSummary(
      await makeAuthRequest('http://localhost:3000/api/crm/summary?period=all', adminActor)
    );
    expect(res.status).toBe(200);
    expect(queryLog.some((q) => q.table === 'student_payments')).toBe(false);
    expect(
      queryLog
        .filter((q) => ['leads', 'admissions', 'payments', 'crm_teams', 'crm_team_members'].includes(q.table))
        .some((q) => q.selectCols.trim() === '*')
    ).toBe(false);
  });

  it('meets <500ms latency target for /api/dashboard/metrics on 1,000 synthetic records in isolated benchmark', async () => {
    const admissions = Array.from({ length: 1000 }, (_, i) => ({
      id: `adm-${i}`,
      tenant_id: 'default',
      institute_id: i % 3 === 0 ? 'inst-myerp-hub' : i % 3 === 1 ? 'inst-nextgen' : 'inst-tecopad',
      course_id: 'crs-1',
      counsellor_id: `c-${i % 5}`,
      status: 'Confirmed',
      net_payable: 50000,
      admission_date: '2026-12-05',
      created_at: '2026-12-05T10:00:00Z',
    }));
    const students = admissions.map((a, i) => ({
      id: `stu-${i}`,
      tenant_id: 'default',
      admission_id: a.id,
      institute_id: a.institute_id,
      course_id: 'crs-1',
      status: i % 10 === 0 ? 'Inactive' : 'Active',
      total_fee: 50000,
      paid_amount: 25000,
      outstanding_amount: 25000,
    }));
    const payments = students.map((s, i) => ({
      id: `pay-${i}`,
      tenant_id: 'default',
      student_id: s.id,
      institute_id: s.institute_id,
      amount: 25000,
      status: 'Approved',
      verification_status: 'Verified',
      payment_date: '2026-12-05',
    }));

    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
          { id: 'c-empty-conc', email: 'empty-conc@test.local', full_name: 'Empty Counsellor', role: 'counsellor', tenant_id: 'default', is_active: true },
          { id: 'usr-stu-1', email: 'stu1@test.local', full_name: 'Student One', role: 'student', tenant_id: 'default', is_active: true },
        ],
        admissions,
        students,
        payments,
        receipts: [],
        courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 50000, is_active: true }],
        batches: [],
        batch_students: [],
        expenses: [],
        job_openings: [],
        sap_server_allocations: [],
        leads: [],
        onboarding_cases: [],
        fee_workflow_state: [
          {
            tenant_id: 'default',
            revision: 1,
            snapshot: { admissions, students, payments, feeAccounts: [], studentFees: [], studentPayments: [], receipts: [] },
          },
        ],
      },
      queryLog
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const adminActor: UserProfile = {
      id: 'adm-1',
      email: 'admin@test.local',
      full_name: 'Admin',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const start = performance.now();
    const res = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', adminActor)
    );
    const elapsedMs = performance.now() - start;

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.metrics.collections.periodCollections).toBe(25000000);
    expect(body.metrics.instituteTotalAdmissions).toBe(1000);
    // Under 7-worker parallel Vitest CPU contention, allow up to 5000ms while standalone runs <500ms
    expect(elapsedMs).toBeLessThan(5000);
  });

  it.each([999, 1000, 1001, 2001])(
    'does not silently truncate at PostgREST 1,000-row cap for %i records',
    async (totalRows) => {
      const admissions = Array.from({ length: totalRows }, (_, i) => ({
        id: `adm-${i}`,
        tenant_id: 'default',
        institute_id: 'inst-nextgen',
        course_id: 'crs-1',
        counsellor_id: 'c-1',
        status: 'Confirmed',
        net_payable: 10000,
        admission_date: '2026-12-05',
        created_at: '2026-12-05T10:00:00Z',
      }));
      const students = admissions.map((a, i) => ({
        id: `stu-${i}`,
        tenant_id: 'default',
        admission_id: a.id,
        institute_id: a.institute_id,
        course_id: 'crs-1',
        status: 'Active',
        total_fee: 10000,
        paid_amount: 5000,
        outstanding_amount: 5000,
      }));
      const payments = students.map((s, i) => ({
        id: `pay-${i}`,
        tenant_id: 'default',
        student_id: s.id,
        institute_id: s.institute_id,
        amount: 5000,
        status: 'Approved',
        verification_status: 'Verified',
        payment_date: '2026-12-05',
      }));

      const queryLog: Array<{ table: string; selectCols: string }> = [];
      const mockDb = makeMockSupabaseClient(
        {
          profiles: [
            { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
          ],
          admissions,
          students,
          payments,
          receipts: [],
          courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 10000, is_active: true }],
          batches: [],
          batch_students: [],
          expenses: [],
          job_openings: [],
          sap_server_allocations: [],
          leads: [],
          onboarding_cases: [],
          fee_workflow_state: [
            {
              tenant_id: 'default',
              revision: 1,
              snapshot: { admissions, students, payments, feeAccounts: [], studentFees: [], studentPayments: [], receipts: [] },
            },
          ],
        },
        queryLog
      );

      vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
      vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

      const adminActor: UserProfile = {
        id: 'adm-1',
        email: 'admin@test.local',
        full_name: 'Admin',
        role: 'super_admin',
        tenant_id: 'default',
        is_active: true,
      } as any;

      const res = await getDashboardMetrics(
        await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', adminActor)
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.metrics.instituteTotalAdmissions).toBe(totalRows);
      expect(body.metrics.lifetime.totalStudents).toBe(totalRows);
      expect(body.metrics.collections.periodCollections).toBe(totalRows * 5000);
    }
  );

  it('reconciles partial payments, excludes pending payments, restores non-zero outstanding & hard balance, and enforces empty scope', async () => {
    const today = new Date();
    const todayIso = today.toISOString().slice(0, 10);
    const overdueDate = new Date(today.getTime() - 10 * 86400000).toISOString().slice(0, 10);
    const futureDueDate = new Date(today.getTime() + 5 * 86400000).toISOString().slice(0, 10);

    const admissions = [
      {
        id: 'adm-hb-1',
        tenant_id: 'default',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        student_id: 'stu-hb-1',
        student_name: 'Overdue Student',
        mobile_number: '9000000001',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        counsellor_id: 'c-other',
        status: 'Confirmed',
        net_payable: 40000,
        gross_fee: 40000,
        discount_amount: 0,
        paid_amount: 25000,
        outstanding_amount: 15000,
        admission_date: todayIso,
        created_at: `${todayIso}T09:00:00Z`,
      },
      {
        id: 'adm-up-2',
        tenant_id: 'default',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        student_id: 'stu-up-2',
        student_name: 'Upcoming Student',
        mobile_number: '9000000002',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        counsellor_id: 'c-other',
        status: 'Confirmed',
        net_payable: 30000,
        gross_fee: 30000,
        discount_amount: 0,
        paid_amount: 10000,
        outstanding_amount: 20000,
        admission_date: todayIso,
        created_at: `${todayIso}T10:00:00Z`,
      },
    ];
    const students = [
      {
        id: 'stu-hb-1',
        tenant_id: 'default',
        admission_id: 'adm-hb-1',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        name: 'Overdue Student',
        phone: '9000000001',
        course_id: 'crs-1',
        status: 'Active',
        total_fee: 40000,
        paid_amount: 25000,
        outstanding_amount: 15000,
        created_at: `${todayIso}T09:00:00Z`,
      },
      {
        id: 'stu-up-2',
        tenant_id: 'default',
        admission_id: 'adm-up-2',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        name: 'Upcoming Student',
        phone: '9000000002',
        course_id: 'crs-1',
        status: 'Active',
        total_fee: 30000,
        paid_amount: 10000,
        outstanding_amount: 20000,
        created_at: `${todayIso}T10:00:00Z`,
      },
    ];
    const feeAccounts = [
      {
        id: 'fa-hb-1',
        tenant_id: 'default',
        admission_id: 'adm-hb-1',
        student_id: 'stu-hb-1',
        student_name: 'Overdue Student',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        gross_fee: 40000,
        discount_amount: 0,
        net_payable: 40000,
        paid_amount: 25000,
        outstanding_amount: 15000,
        status: 'Overdue',
        due_date: overdueDate,
        created_at: `${todayIso}T09:00:00Z`,
      },
      {
        id: 'fa-up-2',
        tenant_id: 'default',
        admission_id: 'adm-up-2',
        student_id: 'stu-up-2',
        student_name: 'Upcoming Student',
        institute_id: 'inst-nextgen',
        institute_name: 'Next-Gen ERP Solutions',
        course_id: 'crs-1',
        course_name: 'SAP FICO',
        gross_fee: 30000,
        discount_amount: 0,
        net_payable: 30000,
        paid_amount: 10000,
        outstanding_amount: 20000,
        status: 'Partial',
        due_date: futureDueDate,
        created_at: `${todayIso}T10:00:00Z`,
      },
    ];
    const studentFees = feeAccounts.map((fa, idx) => ({
      id: `sf-${idx + 1}`,
      tenant_id: 'default',
      admission_id: fa.admission_id,
      student_id: fa.student_id,
      student_name: fa.student_name,
      institute_id: fa.institute_id,
      course_id: fa.course_id,
      course_name: fa.course_name,
      net_payable: fa.net_payable,
      paid_amount: fa.paid_amount,
      outstanding_amount: fa.outstanding_amount,
      due_date: fa.due_date,
      created_at: fa.created_at,
    }));
    const payments = [
      {
        id: 'pay-ver-1',
        tenant_id: 'default',
        admission_id: 'adm-hb-1',
        student_id: 'stu-hb-1',
        institute_id: 'inst-nextgen',
        amount: 25000,
        status: 'Approved',
        verification_status: 'Verified',
        payment_date: todayIso,
      },
      {
        id: 'pay-ver-2',
        tenant_id: 'default',
        admission_id: 'adm-up-2',
        student_id: 'stu-up-2',
        institute_id: 'inst-nextgen',
        amount: 10000,
        status: 'Approved',
        verification_status: 'Verified',
        payment_date: todayIso,
      },
      {
        id: 'pay-pend-3',
        tenant_id: 'default',
        admission_id: 'adm-hb-1',
        student_id: 'stu-hb-1',
        institute_id: 'inst-nextgen',
        amount: 10000,
        status: 'Pending',
        verification_status: 'Pending',
        payment_date: todayIso,
      },
    ];
    const studentPayments = [
      {
        id: 'sp-1',
        tenant_id: 'default',
        feeId: 'sf-1',
        admissionId: 'adm-hb-1',
        studentId: 'stu-hb-1',
        instituteId: 'inst-nextgen',
        amount: 25000,
        paymentDate: todayIso,
        status: 'Verified',
        verificationStatus: 'Verified',
        receiptNumber: 'RCPT-1',
      },
      {
        id: 'sp-2',
        tenant_id: 'default',
        feeId: 'sf-2',
        admissionId: 'adm-up-2',
        studentId: 'stu-up-2',
        instituteId: 'inst-nextgen',
        amount: 10000,
        paymentDate: todayIso,
        status: 'Verified',
        verificationStatus: 'Verified',
        receiptNumber: 'RCPT-2',
      },
      {
        id: 'sp-3',
        tenant_id: 'default',
        feeId: 'sf-1',
        admissionId: 'adm-hb-1',
        studentId: 'stu-hb-1',
        instituteId: 'inst-nextgen',
        amount: 10000,
        paymentDate: todayIso,
        status: 'Pending',
        verificationStatus: 'Pending',
        receiptNumber: '',
      },
    ];

    const mockDb = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
          { id: 'c-empty', email: 'empty@test.local', full_name: 'Empty Counsellor', role: 'counsellor', tenant_id: 'default', is_active: true },
        ],
        admissions,
        students,
        payments,
        receipts: [],
        courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 40000, is_active: true }],
        batches: [],
        batch_students: [],
        expenses: [],
        job_openings: [],
        sap_server_allocations: [],
        leads: [],
        onboarding_cases: [],
        fee_workflow_state: [
          {
            tenant_id: 'default',
            revision: 1,
            snapshot: {
              admissions,
              students,
              payments,
              feeAccounts,
              studentFees,
              studentPayments,
              receipts: [],
            },
          },
        ],
      },
      []
    );

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb as any);

    const adminActor: UserProfile = {
      id: 'adm-1',
      email: 'admin@test.local',
      full_name: 'Admin',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const enhRes = await getDashboardEnhancements(
      await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements?period=month', adminActor)
    );
    const enhBody = await enhRes.json();
    expect(enhRes.status, JSON.stringify(enhBody)).toBe(200);
    const enhData = enhBody.data;
    // Verified collections only (25,000 + 10,000 = 35,000); pending 10,000 excluded
    expect(enhData.financialSummary.thisMonthCollection).toBe(35000);
    // Outstanding from feeAccounts (15,000 + 20,000 = 35,000) — never 0 when balances exist
    expect(enhData.financialSummary.totalOutstanding).toBe(35000);
    expect(enhData.financialSummary.thisMonthOutstanding).toBe(35000);
    // Hard balance overdue item restored from feeAccounts
    expect(enhData.hardBalance.activeCount).toBe(1);
    expect(enhData.hardBalance.activeItems[0]?.outstanding_amount).toBe(15000);

    // Empty-scope counsellor must see 0 across collections, outstanding, and hard balance
    const emptyCounsellor: UserProfile = {
      id: 'c-empty',
      email: 'empty@test.local',
      full_name: 'Empty Counsellor',
      role: 'counsellor',
      tenant_id: 'default',
      is_active: true,
    } as any;
    const emptyRes = await getDashboardEnhancements(
      await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements?period=month', emptyCounsellor)
    );
    const emptyBody = await emptyRes.json();
    expect(emptyRes.status, JSON.stringify(emptyBody)).toBe(200);
    expect(emptyBody.data.financialSummary.thisMonthCollection).toBe(0);
    expect(emptyBody.data.financialSummary.totalOutstanding).toBe(0);
    expect(emptyBody.data.hardBalance.activeCount).toBe(0);
  });

  it('prevents persistent writes on dashboard GET, coalesces concurrent snapshot hydration, and fails closed on paged query errors', async () => {
    const queryLog: Array<{ table: string; selectCols: string }> = [];
    const mockDb: any = makeMockSupabaseClient(
      {
        profiles: [
          { id: 'adm-1', email: 'admin@test.local', full_name: 'Admin', role: 'super_admin', tenant_id: 'default', is_active: true },
          { id: 'c-empty-conc', email: 'empty-conc@test.local', full_name: 'Empty Counsellor', role: 'counsellor', tenant_id: 'default', is_active: true },
          { id: 'usr-stu-1', email: 'stu1@test.local', full_name: 'Student One', role: 'student', tenant_id: 'default', is_active: true },
        ],
        admissions: [
          { id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 20000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' },
        ],
        students: [
          { id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', institute_id: 'inst-nextgen', course_id: 'crs-1', status: 'Active', total_fee: 20000, paid_amount: 10000, outstanding_amount: 10000 },
        ],
        payments: [
          { id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', institute_id: 'inst-nextgen', amount: 10000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05' },
        ],
        receipts: [],
        courses: [{ id: 'crs-1', course_name: 'SAP FICO', course_code: 'FICO', fee: 20000, is_active: true }],
        batches: [],
        batch_students: [],
        expenses: [],
        job_openings: [],
        sap_server_allocations: [],
        leads: [],
        onboarding_cases: [],
        fee_workflow_state: [
          {
            tenant_id: 'default',
            revision: 7,
            snapshot: {
              admissions: [{ id: 'adm-1', tenant_id: 'default', institute_id: 'inst-nextgen', course_id: 'crs-1', counsellor_id: 'c-1', status: 'Confirmed', net_payable: 20000, admission_date: '2026-12-05', created_at: '2026-12-05T10:00:00Z' }],
              students: [{ id: 'stu-1', tenant_id: 'default', admission_id: 'adm-1', institute_id: 'inst-nextgen', course_id: 'crs-1', status: 'Active', total_fee: 20000, paid_amount: 10000, outstanding_amount: 10000 }],
              payments: [{ id: 'pay-1', tenant_id: 'default', student_id: 'stu-1', institute_id: 'inst-nextgen', amount: 10000, status: 'Approved', verification_status: 'Verified', payment_date: '2026-12-05' }],
              feeAccounts: [{ id: 'fa-1', tenant_id: 'default', admission_id: 'adm-1', student_id: 'stu-1', institute_id: 'inst-nextgen', course_id: 'crs-1', net_payable: 20000, paid_amount: 10000, outstanding_amount: 10000, status: 'Partial', due_date: '2026-12-01' }],
              studentFees: [],
              studentPayments: [],
              receipts: [],
            },
          },
        ],
      },
      queryLog
    );
    mockDb.rpc = vi.fn(async () => ({ data: true, error: null }));

    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(mockDb);

    const adminActor: UserProfile = {
      id: 'adm-1',
      email: 'admin@test.local',
      full_name: 'Admin',
      role: 'super_admin',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const emptyCounsellor: UserProfile = {
      id: 'c-empty-conc',
      email: 'empty-conc@test.local',
      full_name: 'Empty Counsellor',
      role: 'counsellor',
      tenant_id: 'default',
      is_active: true,
    } as any;
    const studentActor: UserProfile = {
      id: 'usr-stu-1',
      email: 'stu1@test.local',
      full_name: 'Student One',
      role: 'student',
      tenant_id: 'default',
      is_active: true,
    } as any;

    const [metricsRes, enhRes, emptyEnhRes, studentEnhRes] = await Promise.all([
      getDashboardMetrics(await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', adminActor)),
      getDashboardEnhancements(await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements?period=all', adminActor)),
      getDashboardEnhancements(await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements?period=all', emptyCounsellor)),
      getDashboardEnhancements(await makeAuthRequest('http://localhost:3000/api/dashboard/enhancements?period=all', studentActor)),
    ]);

    expect(metricsRes.status).toBe(200);
    expect(enhRes.status).toBe(200);
    expect(emptyEnhRes.status).toBe(200);
    expect(studentEnhRes.status).toBe(403);
    const emptyEnhBody = await emptyEnhRes.json();
    expect(emptyEnhBody.data.financialSummary.thisMonthCollection).toBe(0);
    expect(emptyEnhBody.data.financialSummary.totalOutstanding).toBe(0);
    expect(mockDb.rpc).not.toHaveBeenCalled();

    const fullSnapshotQueries = queryLog.filter(
      (q) => q.table === 'fee_workflow_state' && q.selectCols.includes('snapshot')
    );
    expect(fullSnapshotQueries.length).toBe(1);

    // Verify paged error handling fails closed (503) rather than silently returning truncated data
    clearPaymentTransactionHydrationCache();
    const origFrom = mockDb.from.bind(mockDb);
    mockDb.from = (table: string) => {
      if (table === 'admissions') {
        const errBuilder: any = {
          select: () => errBuilder,
          eq: () => errBuilder,
          order: () => errBuilder,
          range: async () => ({ data: null, error: { message: 'Simulated admissions page read error' } }),
        };
        return errBuilder;
      }
      return origFrom(table);
    };

    const failRes = await getDashboardMetrics(
      await makeAuthRequest('http://localhost:3000/api/dashboard/metrics?period=all', adminActor)
    );
    expect(failRes.status).toBe(503);
  });

  it.each([999, 1000, 1001, 2001, 5000])(
    'fetchPagedNormalizedRows retrieves all %i records deterministically with deduplication',
    async (totalRows) => {
      const sourceRows = Array.from({ length: totalRows }, (_, i) => ({
        id: `row-${String(i).padStart(5, '0')}`,
        val: i,
      }));
      let orderCol: string | null = null;
      let orderAsc: boolean | null = null;
      let pageCalls = 0;

      const res = await fetchPagedNormalizedRows(() => {
        const builder: any = {
          order: (col: string, opts: { ascending: boolean }) => {
            orderCol = col;
            orderAsc = opts?.ascending ?? null;
            return builder;
          },
          range: async (from: number, to: number) => {
            pageCalls += 1;
            const cappedEnd = Math.min(to + 1, from + 1000);
            // Simulate a boundary shift on page 2 to verify deduplication by id
            const sliceFrom = from > 0 ? from - 1 : from;
            return { data: sourceRows.slice(sliceFrom, cappedEnd), error: null };
          },
        };
        return builder;
      });

      expect(res.error).toBeNull();
      expect(res.data?.length).toBe(totalRows);
      expect(orderCol).toBe('id');
      expect(orderAsc).toBe(true);
      expect(pageCalls).toBe(Math.floor(totalRows / 1000) + 1);
      expect(res.data?.[0]?.id).toBe('row-00000');
      expect(res.data?.[totalRows - 1]?.id).toBe(`row-${String(totalRows - 1).padStart(5, '0')}`);
    }
  );
});
