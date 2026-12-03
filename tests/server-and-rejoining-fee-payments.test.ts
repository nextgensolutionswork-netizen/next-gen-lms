import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { POST as paymentsRoute } from '@/app/api/fees/payments/route';
import { calculateAuthoritativeStudentFinancials } from '@/lib/utils/student-financials';
import { isPaymentApproved, unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { isNonCourseAddonPayment, normalizePaymentCategory } from '@/lib/utils/payment-categories';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import type { Admission, Student, StudentFee, StudentFeeAccount, UserProfile } from '@/types';

const COUNSELLOR_ID = '7ead8be8-7101-4a59-bec6-7a01a1c98f09';
const ACCOUNTANT_ID = '5014623e-dfc0-4375-aee4-b273b7baed61';
const STUDENT_ID = 'stu-fee-cat-01';
const ADMISSION_ID = 'adm-fee-cat-01';
const FEE_ID = 'fee-cat-01';
const FEE_ACC_ID = 'fa-cat-01';

function makeActor(overrides: Partial<UserProfile>): UserProfile {
  return {
    id: overrides.id || COUNSELLOR_ID,
    full_name: overrides.full_name || 'Staff',
    email: overrides.email || 'staff@myerphub.com',
    role: overrides.role || 'counsellor',
    tenant_id: 'default',
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makePostRequest(actor: UserProfile, body: Record<string, any>): NextRequest {
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = generateAuthCookieSignatureSync(payload);
  return new NextRequest('http://localhost:3000/api/fees/payments', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
    },
    body: JSON.stringify(body),
  });
}

describe('Server Fee & Rejoining Fee Payment Workflow', () => {
  const counsellor = makeActor({ id: COUNSELLOR_ID, full_name: 'Vineethaa', email: 'vineethaa@myerphub.com', role: 'counsellor' });
  const accountant = makeActor({ id: ACCOUNTANT_ID, full_name: 'Padmaja', email: 'padmaja@myerphub.com', role: 'accountant' });

  beforeEach(() => {
    store.users = [counsellor, accountant];
    store.courses = [
      {
        id: 'crs-fico-1',
        course_code: 'SAP-FICO',
        course_name: 'SAP FICO S/4HANA',
        description: 'SAP FICO',
        category: 'SAP Functional',
        duration_weeks: 16,
        price: 35000,
        status: 'Published',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];
    const admission: Admission = {
      id: ADMISSION_ID,
      admission_number: 'ADM-2026-9001',
      student_id: STUDENT_ID,
      student_name: 'Test Student',
      phone: '9876543210',
      email: 'student@example.com',
      dob: '1998-05-01',
      gender: 'Female',
      address: 'Hyderabad',
      city: 'Hyderabad',
      state: 'Telangana',
      education: 'B.Com',
      experience_years: 1,
      current_employment_status: 'Employed',
      course_id: 'crs-fico-1',
      training_category: 'Normal Training',
      training_mode: 'Online',
      admission_date: '2026-02-01',
      course_fee: 35000,
      discount: 5000,
      net_payable: 30000,
      payment_plan: 'Full Payment',
      counsellor_id: COUNSELLOR_ID,
      counsellor_name: 'Vineethaa',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      status: 'Confirmed',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    };
    const student: Student = {
      id: STUDENT_ID,
      user_id: 'usr-stu-9001',
      admission_id: ADMISSION_ID,
      student_code: 'STU-FICO-9001',
      admission_number: 'ADM-2026-9001',
      full_name: 'Test Student',
      email: 'student@example.com',
      phone: '9876543210',
      course_id: 'crs-fico-1',
      course_name: 'SAP FICO S/4HANA',
      counsellor_id: COUNSELLOR_ID,
      joining_date: '2026-02-01',
      status: 'Active',
      total_fee: 30000,
      paid_amount: 0,
      outstanding_amount: 30000,
      attendance_percentage: 0,
      course_progress: 0,
      placement_status: 'Not Started',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    };
    const studentFee: StudentFee = {
      id: FEE_ID,
      student_id: STUDENT_ID,
      student_name: 'Test Student',
      student_code: 'STU-FICO-9001',
      admission_number: 'ADM-2026-9001',
      enrollment_id: ADMISSION_ID,
      fee_account_id: FEE_ACC_ID,
      course_id: 'crs-fico-1',
      course_name: 'SAP FICO S/4HANA',
      fee_category: 'Course Admission Fee',
      reference_type: 'Course',
      standard_fee: 35000,
      proposed_fee: 35000,
      discount_amount: 5000,
      discount_percentage: 14.29,
      tax_gst_amount: 0,
      additional_charges: 0,
      final_payable: 30000,
      paid_amount: 0,
      outstanding_amount: 30000,
      number_of_installments: 1,
      payment_plan: 'Full Payment',
      first_due_date: '2026-02-15',
      counsellor_id: COUNSELLOR_ID,
      counsellor_name: 'Vineethaa',
      approval_status: 'Approved',
      version: 1,
      is_payable: true,
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    };
    const feeAccount: StudentFeeAccount = {
      id: FEE_ACC_ID,
      student_id: STUDENT_ID,
      student_name: 'Test Student',
      admission_id: ADMISSION_ID,
      course_id: 'crs-fico-1',
      course_name: 'SAP FICO S/4HANA',
      original_fee: 35000,
      discount: 5000,
      net_payable: 30000,
      paid_amount: 0,
      outstanding_amount: 30000,
      payment_plan: 'Full Payment',
      status: 'Unpaid',
      institute_id: 'inst-myerp-hub',
      institute_name: 'MyERP Hub',
      tenant_id: 'default',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
    };

    store.admissions = [admission];
    store.students = [student];
    store.studentFees = [studentFee];
    store.feeAccounts = [feeAccount];
    store.studentPayments = [];
    store.payments = [];
    store.receipts = [];
    store.studentFinancialLedgers = [];
    store.installments = [];
    store.auditLogs = [];
    store.notifications = [];
  });

  it('records and approves Course Fee, Server Fee, and Rejoining Fee while keeping course outstanding unchanged for Server/Rejoining Fees', async () => {
    // 1. Record Course Fee (₹10,000) -> Pending Approval
    const courseRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 10000,
        payment_mode: 'UPI',
        payment_date: '2026-03-01',
        next_due_date: '2026-04-01',
        transaction_reference: '11111',
        payment_proof_url: '/api/fees/proof?path=course.png',
        payment_category: 'COURSE_FEE',
        idempotency_key: 'idem-course-1',
      },
    }));
    expect(courseRes.status).toBe(200);
    const courseBody = await courseRes.json();
    const coursePayId = courseBody.payment.id;

    // 2. Record Server Fee (₹3,500) -> Pending Approval
    const serverRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 3500,
        payment_mode: 'UPI',
        payment_date: '2026-03-02',
        transaction_reference: '22222',
        payment_proof_url: '/api/fees/proof?path=server.png',
        payment_category: 'SERVER_FEE',
        fee_category: 'Server Fee',
        idempotency_key: 'idem-server-1',
      },
    }));
    expect(serverRes.status).toBe(200);
    const serverBody = await serverRes.json();
    expect(serverBody.payment.payment_category).toBe('SERVER_FEE');
    expect(serverBody.payment.fee_category).toBe('Server Fee');
    const serverPayId = serverBody.payment.id;

    // 3. Record Rejoining Fee (₹5,000) -> Pending Approval
    const rejoinRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 5000,
        payment_mode: 'Bank Transfer',
        payment_date: '2026-03-03',
        transaction_reference: '33333',
        payment_proof_url: '/api/fees/proof?path=rejoin.png',
        payment_category: 'REJOINING_FEE',
        fee_category: 'Rejoining Fee',
        idempotency_key: 'idem-rejoin-1',
      },
    }));
    expect(rejoinRes.status).toBe(200);
    const rejoinBody = await rejoinRes.json();
    expect(rejoinBody.payment.payment_category).toBe('REJOINING_FEE');
    expect(rejoinBody.payment.fee_category).toBe('Rejoining Fee');
    const rejoinPayId = rejoinBody.payment.id;

    // Before approval: verified collections = 0, course outstanding = 30,000
    expect(store.studentFees[0].outstanding_amount).toBe(30000);
    expect(unifyDualLedgerPayments(store.payments, store.studentPayments).filter(isPaymentApproved)).toHaveLength(0);

    // 4. Accountant approves Course Fee (₹10,000)
    const appCourseRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: coursePayId,
      verification: { reference: '11111', amount: '10000', payment_date: '2026-03-01' },
    }));
    expect(appCourseRes.status).toBe(200);
    expect(store.studentFees[0].paid_amount).toBe(10000);
    expect(store.studentFees[0].outstanding_amount).toBe(20000);

    // 5. Accountant approves Server Fee (₹3,500) -> must NOT reduce course outstanding!
    const appServerRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: serverPayId,
      verification: { reference: '22222', amount: '3500', payment_date: '2026-03-02' },
    }));
    expect(appServerRes.status).toBe(200);
    expect(store.studentFees[0].paid_amount).toBe(10000);
    expect(store.studentFees[0].outstanding_amount).toBe(20000);
    expect(store.feeAccounts[0].outstanding_amount).toBe(20000);
    expect(store.students[0].outstanding_amount).toBe(20000);

    // 6. Accountant approves Rejoining Fee (₹5,000) -> must NOT reduce course outstanding!
    const appRejoinRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: rejoinPayId,
      verification: { reference: '33333', amount: '5000', payment_date: '2026-03-03' },
    }));
    expect(appRejoinRes.status).toBe(200);
    expect(store.studentFees[0].paid_amount).toBe(10000);
    expect(store.studentFees[0].outstanding_amount).toBe(20000);
    expect(store.feeAccounts[0].outstanding_amount).toBe(20000);
    expect(store.students[0].outstanding_amount).toBe(20000);

    // 7. Authoritative Student Financials: course paid = 10,000, outstanding = 20,000
    const authFin = calculateAuthoritativeStudentFinancials({
      student: store.students[0],
      admission: store.admissions[0],
      feeAccount: store.feeAccounts[0],
      studentFees: store.studentFees,
      payments: store.payments,
      studentPayments: store.studentPayments,
      receipts: store.receipts,
      studentLedger: store.studentFinancialLedgers,
    });
    expect(authFin.paidAmount).toBe(10000);
    expect(authFin.outstandingDue).toBe(20000);

    // 8. Verified Collections & Executive Dashboard include all 3 verified payments (10,000 + 3,500 + 5,000 = 18,500) without double counting
    const unified = unifyDualLedgerPayments(store.payments, store.studentPayments, { receipts: store.receipts });
    const approved = unified.filter(isPaymentApproved);
    expect(approved).toHaveLength(3);
    expect(approved.reduce((sum, p) => sum + p.amount, 0)).toBe(18500);
    expect(approved.filter((p) => isNonCourseAddonPayment(p))).toHaveLength(2);
    expect(approved.map((p) => normalizePaymentCategory(p.payment_category || p.fee_category)).sort()).toEqual([
      'COURSE_FEE',
      'REJOINING_FEE',
      'SERVER_FEE',
    ]);

    const dashboardMetrics = computeExecutiveDashboardMetrics({
      admissions: store.admissions,
      students: store.students,
      courses: store.courses,
      batches: [],
      batchStudents: [],
      payments: store.payments,
      studentPayments: store.studentPayments,
      receipts: store.receipts,
      feeAccounts: store.feeAccounts,
      studentFees: store.studentFees,
      leads: [],
      expenses: [],
      jobOpenings: [],
      period: 'all',
    });
    expect(dashboardMetrics.periodCollections).toBe(18500);
    expect(dashboardMetrics.totalOutstanding).toBe(20000);
    expect(dashboardMetrics.periodApprovedPayments).toHaveLength(3);

    // 9. Receipts generated for all 3 categories with distinct categories
    expect(store.receipts).toHaveLength(3);
    expect(store.receipts.some((r) => r.payment_category === 'SERVER_FEE' && r.fee_category === 'Server Fee')).toBe(true);
    expect(store.receipts.some((r) => r.payment_category === 'REJOINING_FEE' && r.fee_category === 'Rejoining Fee')).toBe(true);
  });

  it('supports rejecting Server Fee / Rejoining Fee and voiding a Server Fee receipt without altering course outstanding', async () => {
    // Record Server Fee
    const sRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 2500,
        payment_mode: 'UPI',
        payment_date: '2026-03-05',
        transaction_reference: '44444',
        payment_proof_url: '/api/fees/proof?path=s-reject.png',
        payment_category: 'SERVER_FEE',
        fee_category: 'Server Fee',
        idempotency_key: 'idem-s-rej-1',
      },
    }));
    const sBody = await sRes.json();

    // Reject it
    const rejRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'reject',
      paymentId: sBody.payment.id,
      reason: 'UTR mismatch',
    }));
    expect(rejRes.status).toBe(200);
    expect(store.studentFees[0].outstanding_amount).toBe(30000);
    expect(unifyDualLedgerPayments(store.payments, store.studentPayments).filter(isPaymentApproved)).toHaveLength(0);

    // Record & approve Rejoining Fee, then void its receipt
    const rRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 4000,
        payment_mode: 'Cash',
        payment_date: '2026-03-06',
        payment_category: 'REJOINING_FEE',
        fee_category: 'Rejoining Fee',
        idempotency_key: 'idem-r-void-1',
      },
    }));
    const rBody = await rRes.json();
    await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: rBody.payment.id,
      verification: { amount: '4000', payment_date: '2026-03-06' },
    }));
    expect(store.receipts).toHaveLength(1);
    const receiptId = store.receipts[0].id;

    const voidRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'void_receipt',
      receiptId,
      reason: 'Duplicate entry',
    }));
    expect(voidRes.status).toBe(200);
    // Course outstanding must remain 30,000 (never inflated above net payable!)
    expect(store.studentFees[0].outstanding_amount).toBe(30000);
    expect(store.feeAccounts[0].outstanding_amount).toBe(30000);
    expect(store.students[0].outstanding_amount).toBe(30000);
  });
});
