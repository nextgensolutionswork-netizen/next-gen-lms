import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getDashboardMetrics } from '@/app/api/dashboard/metrics/route';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignature, getAuthCookieSecret } from '@/lib/security/auth-cookie';
import { UNASSIGNED_COURSE } from '@/lib/utils/dashboard-metrics';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import type { UserProfile } from '@/types';

const SUPER_ADMIN: UserProfile = {
  id: '71d3fe5c-f857-4d88-a9a0-e0a2e4b9a630',
  email: 'dilip.palukuri@gmail.com',
  full_name: 'Dilip Palukuri',
  role: 'super_admin',
  is_active: true,
  tenant_id: 'default',
  created_at: '2026-11-28T08:21:34Z',
  updated_at: '2026-11-28T08:21:34Z',
};

const VINEETHAA: UserProfile = {
  id: '7ead8be8-7101-4a59-bec6-7a01a1c98f09',
  email: 'vineethaa.myerp@gmail.com',
  full_name: 'Vineethaa',
  role: 'counsellor',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub'],
  created_at: '2026-11-28T08:33:08Z',
  updated_at: '2026-11-28T08:33:08Z',
};

const MOHAN: UserProfile = {
  id: '33dc6980-d1a6-4e70-8386-932aae1cf672',
  email: 'mohanreddyc.erp@gmail.com',
  full_name: 'Mohan Reddy',
  role: 'counsellor',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub'],
  created_at: '2026-11-28T08:33:08Z',
  updated_at: '2026-11-28T08:33:08Z',
};

const OTHER_TENANT_ADMIN: UserProfile = {
  id: 'other-tenant-admin',
  email: 'other@tenant.example',
  full_name: 'Other Tenant Admin',
  role: 'admin',
  is_active: true,
  tenant_id: 'tenant-other',
  tenant_wide_access: true,
  created_at: '2026-11-28T08:33:08Z',
  updated_at: '2026-11-28T08:33:08Z',
};

const STUDENT_USER: UserProfile = {
  id: 'stu-user-01',
  email: 'student@example.com',
  full_name: 'Student User',
  role: 'student',
  is_active: true,
  tenant_id: 'default',
  created_at: '2026-11-28T08:33:08Z',
  updated_at: '2026-11-28T08:33:08Z',
};

const PROD_COURSES = [
  { id: 'c1000000-0000-4000-a000-000000000101', course_name: 'SAP FICO PERSONAL TRAINING', course_code: 'SAP FICO 101', price: 35000, status: 'Published' },
  { id: 'c1000000-0000-4000-a000-000000000102', course_name: 'SAP FICO NORMAL TRAINING', course_code: 'SAP FICO 102', price: 28000, status: 'Published' },
  { id: 'c1000000-0000-4000-a000-000000000103', course_name: 'SAP MM PERSONAL TRAINING', course_code: 'SAP MM 103', price: 35000, status: 'Published' },
  { id: 'c1000000-0000-4000-a000-000000000104', course_name: 'SAP ABAP NORMAL TRAINING', course_code: 'SAP ABAP 104', price: 28000, status: 'Published' },
];

// Exact 8 production-shaped records (6 Vineethaa, 2 Mohan; all MyERP Hub; batch_id = null; pending payments = ₹83,000)
const PROD_ROWS = [
  { id: '1', stuId: 's1', name: 'Anusha martha', counsellor: VINEETHAA.id, courseId: PROD_COURSES[1].id, orig: 28000, disc: 2000, net: 26000, payAmt: 1000, payDate: '2026-11-11', joinDate: '2026-11-30' },
  { id: '2', stuId: 's2', name: 'Manikanta', counsellor: VINEETHAA.id, courseId: PROD_COURSES[1].id, orig: 28000, disc: 4000, net: 24000, payAmt: 12000, payDate: '2026-11-30', joinDate: '2026-11-30' },
  { id: '3', stuId: 's3', name: 'Sivarathri venu Gopal', counsellor: VINEETHAA.id, courseId: PROD_COURSES[1].id, orig: 28000, disc: 3000, net: 25000, payAmt: 15000, payDate: '2026-11-30', joinDate: '2026-11-30' },
  { id: '4', stuId: 's4', name: 'Eluru bhavani', counsellor: VINEETHAA.id, courseId: PROD_COURSES[0].id, orig: 35000, disc: 3000, net: 32000, payAmt: 5000, payDate: '2026-11-09', joinDate: '2026-11-30' },
  { id: '5', stuId: 's5', name: 'Manideep', counsellor: VINEETHAA.id, courseId: PROD_COURSES[2].id, orig: 35000, disc: 4000, net: 31000, payAmt: 15000, payDate: '2026-11-06', joinDate: '2026-11-30' },
  { id: '6', stuId: 's6', name: 'Ram Reddy Modugula', counsellor: VINEETHAA.id, courseId: PROD_COURSES[2].id, orig: 35000, disc: 5000, net: 30000, payAmt: 15000, payDate: '2026-11-05', joinDate: '2026-11-30' },
  { id: '7', stuId: 's7', name: 'Greeshma', counsellor: MOHAN.id, courseId: PROD_COURSES[1].id, orig: 28000, disc: 0, net: 28000, payAmt: 10000, payDate: '2026-11-28', joinDate: '2026-11-28' },
  { id: '8', stuId: 's8', name: 'Dinesh Reddy', counsellor: MOHAN.id, courseId: PROD_COURSES[0].id, orig: 35000, disc: 0, net: 35000, payAmt: 10000, payDate: '2026-11-28', joinDate: '2026-11-28' },
];

const TODAY_YMD = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

async function buildSignedCookieHeader(user: UserProfile) {
  const payload = encodeURIComponent(JSON.stringify(user));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`;
}

function makeSupabaseMock(dataset: {
  admissions: any[];
  students: any[];
  feeAccounts: any[];
  payments: any[];
  studentPayments: any[];
  receipts?: any[];
  batches?: any[];
  batchStudents?: any[];
  courses?: any[];
  expenses?: any[];
  jobOpenings?: any[];
  failAdmissions?: boolean;
  failBatches?: boolean;
}) {
  const snapshot = {
    admissions: dataset.admissions,
    students: dataset.students,
    feeAccounts: dataset.feeAccounts,
    payments: dataset.payments,
    studentPayments: dataset.studentPayments,
    studentFees: dataset.feeAccounts.map((fa) => ({
      ...fa,
      fee_category: 'Course Fee',
      total_fee: fa.original_fee,
      discount_amount: fa.discount,
      paid_amount: fa.collected_amount,
      outstanding_amount: fa.outstanding_balance,
    })),
    receipts: dataset.receipts || [],
    installments: [],
    onboardingCases: [],
    onboardingAuditLogs: [],
    auditLogs: [],
    notifications: [],
  };

  const SCHEMA_WITHOUT_TENANT_OR_INSTITUTE = new Set(['batches', 'courses', 'job_openings', 'batch_students']);

  function makeChain(rows: any[], errMsg?: string, tableName?: string) {
    const res = { data: errMsg ? null : rows, error: errMsg ? { message: errMsg } : null };
    const chain: any = {
      eq: (col: string, val: any) => {
        if (tableName && SCHEMA_WITHOUT_TENANT_OR_INSTITUTE.has(tableName) && (col === 'tenant_id' || col === 'institute_id')) {
          return makeChain([], `column ${tableName}.${col} does not exist`, tableName);
        }
        return makeChain(errMsg ? [] : rows.filter((r) => r[col] === val), errMsg, tableName);
      },
      in: (col: string, vals: any[]) => makeChain(errMsg ? [] : rows.filter((r) => vals.includes(r[col])), errMsg, tableName),
      or: () => makeChain(rows, errMsg, tableName),
      order: () => makeChain(rows, errMsg, tableName),
      range: () => makeChain(rows, errMsg, tableName),
      maybeSingle: async () => ({ data: errMsg ? null : rows[0] || null, error: errMsg ? { message: errMsg } : null }),
      single: async () => ({ data: errMsg ? null : rows[0] || null, error: errMsg ? { message: errMsg } : null }),
      then: (resolve: any) => Promise.resolve(res).then(resolve),
    };
    return chain;
  }

  return {
    from: vi.fn((table: string) => ({
      select: () => {
        if (table === 'profiles') return makeChain([SUPER_ADMIN, VINEETHAA, MOHAN, OTHER_TENANT_ADMIN, STUDENT_USER]);
        if (table === 'fee_workflow_state') return makeChain([{ tenant_id: 'default', revision: 17, snapshot }]);
        if (table === 'admissions') return makeChain(dataset.admissions, dataset.failAdmissions ? 'db connection lost' : undefined, table);
        if (table === 'students') return makeChain(dataset.students, undefined, table);
        if (table === 'payments') return makeChain(dataset.payments, undefined, table);
        if (table === 'receipts') return makeChain(dataset.receipts || [], undefined, table);
        if (table === 'courses') return makeChain(dataset.courses || PROD_COURSES, undefined, table);
        if (table === 'batches') return makeChain(dataset.batches || [], dataset.failBatches ? 'batches unavailable' : undefined, table);
        if (table === 'batch_students') return makeChain(dataset.batchStudents || [], undefined, table);
        if (table === 'expenses') return makeChain(dataset.expenses || [], undefined, table);
        if (table === 'job_openings') return makeChain(dataset.jobOpenings || [], undefined, table);
        if (table === 'leads') return makeChain([], undefined, table);
        return makeChain([], undefined, table);
      },
    })),
  };
}

function buildProductionShapedDataset() {
  const admissions = PROD_ROWS.map((r) => ({
    id: `adm-${r.id}`,
    admission_number: `ADM-2026-000${r.id}`,
    student_name: r.name,
    course_id: r.courseId,
    counsellor_id: r.counsellor,
    status: 'Confirmed',
    admission_date: r.joinDate,
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
    created_at: `${r.joinDate}T10:00:00Z`,
  }));
  const students = PROD_ROWS.map((r) => ({
    id: r.stuId,
    admission_id: `adm-${r.id}`,
    full_name: r.name,
    course_id: r.courseId,
    batch_id: null,
    status: 'Active',
    total_fee: r.net,
    paid_amount: 0,
    outstanding_amount: r.net,
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
  }));
  const feeAccounts = PROD_ROWS.map((r) => ({
    id: `fa-${r.id}`,
    student_id: r.stuId,
    admission_id: `adm-${r.id}`,
    original_fee: r.orig,
    discount: r.disc,
    net_payable: r.net,
    collected_amount: 0,
    outstanding_balance: r.net,
    status: 'Pending',
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
  }));
  const payments = PROD_ROWS.map((r) => ({
    id: `pay-${r.id}`,
    student_id: r.stuId,
    amount: r.payAmt,
    payment_date: r.payDate,
    receipt_number: `PENDING-spr-${r.id}`,
    status: 'Pending Approval',
    verification_status: 'Pending Verification',
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
  }));
  const studentPayments: any[] = PROD_ROWS.map((r) => ({
    id: `spr-${r.id}`,
    fee_id: `fa-${r.id}`,
    student_id: r.stuId,
    amount_paid: r.payAmt,
    payment_date: r.payDate,
    status: 'Pending Approval',
    verification_status: 'Pending Verification',
    institute_id: 'inst-myerp-hub',
    institute_name: 'MyERP Hub',
    tenant_id: 'default',
  }));
  return { admissions, students, feeAccounts, payments, studentPayments };
}

describe('Executive Dashboard Pre-Deployment Validation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tgohtdzwehhjfahtgovq.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
  });

  it('matches exact production database figures: 4 courses, 8 admissions/students, 0 batches, ₹2,31,000 net/outstanding, ₹83,000 pending, ₹0 verified', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(buildProductionShapedDataset()) as any);
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    const res = await getDashboardMetrics(
      new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&course_id=All&institute_id=All', { headers: { cookie } })
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.metrics.lifetime.totalCourses).toBe(4);
    expect(json.metrics.enrollment.newEnrollmentsCount).toBe(8);
    expect(json.metrics.lifetime.totalStudents).toBe(8);
    expect(json.metrics.lifetime.activeStudents).toBe(8);
    expect(json.metrics.lifetime.activeBatches).toBe(0);
    expect(json.metrics.collections.periodCollections).toBe(0);
    expect(json.metrics.outstandingFees.totalOutstanding).toBe(231000);
    expect(json.metrics.paymentApproval.pendingAmount).toBe(83000);
    expect(json.metrics.paymentApproval.pendingCount).toBe(8);
    expect(json.metrics.paymentApproval.approvedAmount).toBe(0);
  });

  it('verifies MyERP Hub shows all 8 admissions while Next-Gen and Tecopad show 0', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(buildProductionShapedDataset()) as any);
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    const myerp = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=inst-myerp-hub', { headers: { cookie } }))).json();
    expect(myerp.metrics.enrollment.newEnrollmentsCount).toBe(8);
    expect(myerp.metrics.lifetime.totalStudents).toBe(8);
    expect(myerp.metrics.outstandingFees.totalOutstanding).toBe(231000);

    for (const inst of ['inst-nextgen', 'inst-tecopad']) {
      const other = await (await getDashboardMetrics(new NextRequest(`http://localhost:3000/api/dashboard/metrics?period=all&institute_id=${inst}`, { headers: { cookie } }))).json();
      expect(other.metrics.enrollment.newEnrollmentsCount).toBe(0);
      expect(other.metrics.lifetime.totalStudents).toBe(0);
      expect(other.metrics.outstandingFees.totalOutstanding).toBe(0);
      expect(other.metrics.collections.periodCollections).toBe(0);
    }
  });

  it('verifies all period filters: All Time, Today, This Week, This Month, Last Month, Custom Date', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(buildProductionShapedDataset()) as any);
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    const lastMonth = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=last_month', { headers: { cookie } }))).json();
    expect(lastMonth.metrics.enrollment.newEnrollmentsCount).toBe(8);
    expect(lastMonth.metrics.paymentApproval.pendingAmount).toBe(83000);

    for (const p of ['all', 'today', 'week', 'month', 'last_month', `custom&start_date=${TODAY_YMD}&end_date=${TODAY_YMD}`]) {
      const res = await getDashboardMetrics(new NextRequest(`http://localhost:3000/api/dashboard/metrics?period=${p}`, { headers: { cookie } }));
      expect(res.status).toBe(200);
    }
  });

  it('reconciles course breakdown including unassigned course records and students without batch assignments', async () => {
    const data = buildProductionShapedDataset();
    data.students.push({
      id: 's-unassigned',
      admission_id: 'adm-unassigned',
      full_name: 'Unassigned Course Student',
      course_id: 'unknown-course-id',
      batch_id: null,
      status: 'Active',
      total_fee: 10000,
      paid_amount: 0,
      outstanding_amount: 10000,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
    });
    data.feeAccounts.push({
      id: 'fa-unassigned',
      student_id: 's-unassigned',
      admission_id: 'adm-unassigned',
      original_fee: 10000,
      discount: 0,
      net_payable: 10000,
      collected_amount: 0,
      outstanding_balance: 10000,
      status: 'Pending',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
    });
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(data) as any);
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    const allJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&course_id=All', { headers: { cookie } }))).json();
    const sumStudents = allJson.metrics.courseBreakdown.reduce((s: number, r: any) => s + r.students, 0);
    const sumOutstanding = allJson.metrics.courseBreakdown.reduce((s: number, r: any) => s + r.outstanding, 0);
    expect(sumStudents).toBe(9);
    expect(sumStudents).toBe(allJson.metrics.lifetime.totalStudents);
    expect(sumOutstanding).toBe(allJson.metrics.outstandingFees.totalOutstanding);

    const unassignedJson = await (await getDashboardMetrics(new NextRequest(`http://localhost:3000/api/dashboard/metrics?period=all&course_id=${UNASSIGNED_COURSE}`, { headers: { cookie } }))).json();
    expect(unassignedJson.metrics.lifetime.totalStudents).toBe(1);
    expect(unassignedJson.metrics.outstandingFees.totalOutstanding).toBe(10000);
  });

  it('enforces business rules for pending, verified, and rejected payments', async () => {
    const data = buildProductionShapedDataset();
    // Mark payment 1 (₹1,000) as Verified and payment 2 (₹12,000) as Rejected
    data.payments[0] = { ...data.payments[0], status: 'Success', verification_status: 'Verified', receipt_number: 'REC-2026-0001' };
    data.studentPayments[0] = { ...data.studentPayments[0], status: 'Verified', verification_status: 'Verified', receipt_number: 'REC-2026-0001' };
    data.payments[1] = { ...data.payments[1], status: 'Failed', verification_status: 'Rejected', receipt_number: 'REJ-2' };
    data.studentPayments[1] = { ...data.studentPayments[1], status: 'Failed', verification_status: 'Rejected', receipt_number: 'REJ-2' };
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(data) as any);
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    const json = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie } }))).json();
    expect(json.metrics.collections.periodCollections).toBe(1000);
    expect(json.metrics.outstandingFees.totalOutstanding).toBe(230000); // 231000 - 1000 verified; pending & rejected do NOT reduce outstanding
    expect(json.metrics.paymentApproval.pendingAmount).toBe(70000); // 83000 - 1000 - 12000
  });

  it('enforces tenant isolation, role permissions (401/403), and returns 503 on database failure instead of zeros', async () => {
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock(buildProductionShapedDataset()) as any);

    // Tenant isolation: other tenant sees 0 records from default tenant
    const otherCookie = await buildSignedCookieHeader(OTHER_TENANT_ADMIN);
    const otherRes = await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie: otherCookie } }));
    const otherJson = await otherRes.json();
    expect(otherRes.status).toBe(200);
    expect(otherJson.metrics.lifetime.totalStudents).toBe(0);

    // Counsellor (Vineethaa) sees only her 6 students
    const vCookie = await buildSignedCookieHeader(VINEETHAA);
    const vJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie: vCookie } }))).json();
    expect(vJson.metrics.lifetime.totalStudents).toBe(6);

    // Student 403 & Unauthenticated 401
    expect((await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie: await buildSignedCookieHeader(STUDENT_USER) } }))).status).toBe(403);
    expect((await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all'))).status).toBe(401);

    // Database failure -> 503
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(makeSupabaseMock({ ...buildProductionShapedDataset(), failAdmissions: true }) as any);
    const errRes = await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie: await buildSignedCookieHeader(SUPER_ADMIN) } }));
    expect(errRes.status).toBe(503);
  });

  it('hydrates non-zero expenses, batches, and job_openings from authoritative DB in isolated QA fixture', async () => {
    const data = buildProductionShapedDataset();
    data.payments[0] = { ...data.payments[0], status: 'Success', verification_status: 'Verified', receipt_number: 'REC-2026-0001' };
    data.studentPayments[0] = { ...data.studentPayments[0], status: 'Verified', verification_status: 'Verified', receipt_number: 'REC-2026-0001' };
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
      makeSupabaseMock({
        ...data,
        batches: [
          { id: 'b-qa-1', batch_name: 'QA FICO Batch', course_id: PROD_COURSES[1].id, status: 'Active', tenant_id: 'default' },
        ],
        expenses: [
          { id: 'exp-qa-1', amount: 400, status: 'Paid', expense_date: '2026-11-20', tenant_id: 'default' },
          { id: 'exp-qa-2', amount: 900, status: 'Pending', expense_date: '2026-11-21', tenant_id: 'default' },
        ],
        jobOpenings: [
          { id: 'job-qa-1', title: 'SAP FICO Consultant', status: 'Open', tenant_id: 'default' },
          { id: 'job-qa-2', title: 'SAP MM Analyst', status: 'Closed', tenant_id: 'default' },
        ],
      }) as any
    );

    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);
    const res = await getDashboardMetrics(
      new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie } })
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.metrics.collections.periodCollections).toBe(1000);
    expect(json.metrics.expenses.periodExpenses).toBe(400); // Only Paid expense
    expect(json.metrics.netOperatingBalance).toBe(600); // 1000 - 400
    expect(json.metrics.lifetime.activeBatches).toBe(1);
    expect(json.metrics.lifetime.activeJobOpenings).toBe(1);
    expect(json.courses).toHaveLength(4);
    expect(json.recentVerifiedCollections).toHaveLength(1);
    expect(json.recentAdmissions).toHaveLength(5);
  });

  it('isolates cross-institute data (MyERP Hub, NextGen, technopad) via relationships including batches without institute_id', async () => {
    const data = buildProductionShapedDataset();
    // Add 1 NextGen student with batch-ng and verified ₹7,000 payment
    data.admissions.push({
      id: 'adm-ng-1',
      admission_number: 'ADM-2026-9001',
      student_name: 'NextGen QA Student',
      course_id: PROD_COURSES[0].id,
      counsellor_id: VINEETHAA.id,
      status: 'Confirmed',
      admission_date: '2026-11-30',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
      tenant_id: 'default',
      created_at: '2026-11-30T11:00:00Z',
    });
    data.students.push({
      id: 'stu-ng-1',
      admission_id: 'adm-ng-1',
      full_name: 'NextGen QA Student',
      course_id: PROD_COURSES[0].id,
      batch_id: 'batch-ng-1' as any,
      status: 'Active',
      total_fee: 20000,
      paid_amount: 7000,
      outstanding_amount: 13000,
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
      tenant_id: 'default',
    });
    data.feeAccounts.push({
      id: 'fa-ng-1',
      student_id: 'stu-ng-1',
      admission_id: 'adm-ng-1',
      original_fee: 20000,
      discount: 0,
      net_payable: 20000,
      collected_amount: 7000,
      outstanding_balance: 13000,
      status: 'Partial',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
      tenant_id: 'default',
    });
    data.payments.push({
      id: 'pay-ng-1',
      student_id: 'stu-ng-1',
      amount: 7000,
      payment_date: '2026-11-30',
      receipt_number: 'REC-2026-9001',
      status: 'Success',
      verification_status: 'Verified',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
      tenant_id: 'default',
    });
    data.studentPayments.push({
      id: 'spr-ng-1',
      fee_id: 'fa-ng-1',
      student_id: 'stu-ng-1',
      amount_paid: 7000,
      payment_date: '2026-11-30',
      receipt_number: 'REC-2026-9001',
      status: 'Verified',
      verification_status: 'Verified',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
      tenant_id: 'default',
    });

    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
      makeSupabaseMock({
        ...data,
        batches: [{ id: 'batch-ng-1', batch_name: 'NextGen Batch', course_id: PROD_COURSES[0].id, status: 'Active' }],
      }) as any
    );

    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);
    const allJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=All', { headers: { cookie } }))).json();
    const myerpJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=MyERP%20Hub', { headers: { cookie } }))).json();
    const ngJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=NextGen', { headers: { cookie } }))).json();
    const tecoJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=technopad', { headers: { cookie } }))).json();

    expect(allJson.metrics.lifetime.totalStudents).toBe(9);
    expect(allJson.metrics.lifetime.activeBatches).toBe(1);
    expect(allJson.metrics.collections.periodCollections).toBe(7000);

    expect(myerpJson.metrics.lifetime.totalStudents).toBe(8);
    expect(myerpJson.metrics.lifetime.activeBatches).toBe(0);
    expect(myerpJson.metrics.collections.periodCollections).toBe(0);

    expect(ngJson.metrics.lifetime.totalStudents).toBe(1);
    expect(ngJson.metrics.lifetime.activeBatches).toBe(1);
    expect(ngJson.metrics.collections.periodCollections).toBe(7000);
    expect(ngJson.metrics.outstandingFees.totalOutstanding).toBe(13000);

    expect(tecoJson.metrics.lifetime.totalStudents).toBe(0);
    expect(tecoJson.metrics.lifetime.activeBatches).toBe(0);
    expect(tecoJson.metrics.collections.periodCollections).toBe(0);
  });

  it('handles empty database results, transferred batch students, partial non-critical DB failure, and duplicate payment prevention', async () => {
    const cookie = await buildSignedCookieHeader(SUPER_ADMIN);

    // 1. Empty database results
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
      makeSupabaseMock({ admissions: [], students: [], feeAccounts: [], payments: [], studentPayments: [], batches: [], courses: PROD_COURSES }) as any
    );
    const emptyJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie } }))).json();
    expect(emptyJson.success).toBe(true);
    expect(emptyJson.metrics.lifetime.totalStudents).toBe(0);
    expect(emptyJson.metrics.collections.periodCollections).toBe(0);
    expect(emptyJson.metrics.outstandingFees.totalOutstanding).toBe(0);

    // 2. Partial non-critical failure (batches fails, financial totals still succeed and activeBatches is null)
    const data = buildProductionShapedDataset();
    // Mark payment 1 verified in BOTH payments & studentPayments with same ID/receipt -> must not double-count
    data.payments[0] = { ...data.payments[0], status: 'Success', verification_status: 'Verified', receipt_number: 'REC-2026-DUP1' };
    data.studentPayments[0] = { ...data.studentPayments[0], status: 'Verified', verification_status: 'Verified', receipt_number: 'REC-2026-DUP1' };
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
      makeSupabaseMock({ ...data, failBatches: true }) as any
    );
    const partialRes = await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all', { headers: { cookie } }));
    const partialJson = await partialRes.json();
    expect(partialRes.status).toBe(200);
    expect(partialJson.unavailableModules).toContain('batches');
    expect(partialJson.metrics.lifetime.activeBatches).toBeNull();
    expect(partialJson.metrics.collections.periodCollections).toBe(1000); // Not double-counted!

    // 3. Transferred batch students: ignore Transferred batch_students row, include active batch_students row
    vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
      makeSupabaseMock({
        ...data,
        batches: [
          { id: 'b-old', batch_name: 'Old Batch', course_id: PROD_COURSES[1].id, status: 'Active' },
          { id: 'b-new', batch_name: 'New Batch', course_id: PROD_COURSES[1].id, status: 'Active' },
        ],
        batchStudents: [
          { batch_id: 'b-old', student_id: 's1', status: 'Transferred' },
          { batch_id: 'b-new', student_id: 's1', status: 'Active' },
        ],
      }) as any
    );
    const transferJson = await (await getDashboardMetrics(new NextRequest('http://localhost:3000/api/dashboard/metrics?period=all&institute_id=inst-myerp-hub', { headers: { cookie } }))).json();
    expect(transferJson.metrics.lifetime.activeBatches).toBe(1);
  });
});
