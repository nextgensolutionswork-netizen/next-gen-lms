import { beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { POST as paymentsRoute } from '@/app/api/fees/payments/route';
import { GET as sapAllocationsGet, POST as sapAllocationsPost } from '@/app/api/academics/sap-allocations/route';
import { calculateAuthoritativeStudentFinancials } from '@/lib/utils/student-financials';
import { isPaymentApproved, unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import {
  addCalendarMonthsYmd,
  calculateServerFeeAmount,
  getServerValidityLabel,
  isNonCourseAddonPayment,
  normalizePaymentCategory,
  SAP_SERVER_PRICING,
  SAP_SERVER_VALIDITY_OPTIONS,
} from '@/lib/utils/payment-categories';
import { buildPaymentConfirmationEmailContent, resolvePaymentEmailContext } from '@/lib/services/payment-email-service';
import {
  grantComplimentaryServerEntitlements,
  activateComplimentaryServerEntitlement,
  confirmSapSystemProvisioning,
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  dispatchServerExpiryReminders,
  computeSapServerMetrics,
} from '@/lib/services/sap-entitlement-service';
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
    store.sapAllocations = [];
    store.sapSystems = [
      {
        id: 'sap-sys-01',
        system_name: 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
        sid: 'S4H',
        instance_number: '00',
        server_host: 's4h.lab.next-generpsolutions.com',
        default_client: '800',
        description: 'S/4HANA Sandbox',
        status: 'Online',
      },
      {
        id: 'sap-sys-02',
        system_name: 'SAP ECC 6.0 EHP8 Production Simulation',
        sid: 'DEV',
        instance_number: '01',
        server_host: 'ecc.lab.next-generpsolutions.com',
        default_client: '100',
        description: 'ECC Sandbox',
        status: 'Online',
      },
    ];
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

    // 2. Record Server Fee (SAP ECC, 6 months = ₹1,800) -> Pending Approval
    const serverRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1800,
        payment_mode: 'UPI',
        payment_date: '2026-03-02',
        transaction_reference: '22222',
        payment_proof_url: '/api/fees/proof?path=server.png',
        payment_category: 'SERVER_FEE',
        fee_category: 'Server Fee',
        server_type: 'SAP_ECC',
        server_validity_months: 6,
        server_start_date: '2026-03-02',
        idempotency_key: 'idem-server-1',
      },
    }));
    expect(serverRes.status).toBe(200);
    const serverBody = await serverRes.json();
    expect(serverBody.payment.payment_category).toBe('SERVER_FEE');
    expect(serverBody.payment.fee_category).toBe('Server Fee');
    expect(serverBody.payment.server_type).toBe('SAP_ECC');
    expect(serverBody.payment.server_validity_months).toBe(6);
    expect(serverBody.payment.server_start_date).toBe('2026-03-02');
    expect(serverBody.payment.server_expiry_date).toBe('2026-09-02');
    const serverPayId = serverBody.payment.id;

    // Pending Server Fee must NOT activate SAP allocation yet
    expect(store.sapAllocations).toHaveLength(0);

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

    // 5. Accountant approves Server Fee (SAP ECC 6 months = ₹1,800) -> must NOT reduce course outstanding, and MUST activate SAP allocation!
    const appServerRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: serverPayId,
      verification: { reference: '22222', amount: '1800', payment_date: '2026-03-02' },
    }));
    expect(appServerRes.status).toBe(200);
    expect(store.studentFees[0].paid_amount).toBe(10000);
    expect(store.studentFees[0].outstanding_amount).toBe(20000);
    expect(store.feeAccounts[0].outstanding_amount).toBe(20000);
    expect(store.students[0].outstanding_amount).toBe(20000);
    expect(store.sapAllocations).toHaveLength(1);
    expect(store.sapAllocations[0].sid).toBe('DEV');
    expect(store.sapAllocations[0].valid_from).toBe('2026-03-02');
    expect(store.sapAllocations[0].valid_to).toBe('2026-09-02');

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

    // 8. Verified Collections & Executive Dashboard include all 3 verified payments (10,000 + 1,800 + 5,000 = 16,800) without double counting
    const unified = unifyDualLedgerPayments(store.payments, store.studentPayments, { receipts: store.receipts });
    const approved = unified.filter(isPaymentApproved);
    expect(approved).toHaveLength(3);
    expect(approved.reduce((sum, p) => sum + p.amount, 0)).toBe(16800);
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
    expect(dashboardMetrics.periodCollections).toBe(16800);
    expect(dashboardMetrics.totalOutstanding).toBe(20000);
    expect(dashboardMetrics.periodApprovedPayments).toHaveLength(3);

    // 9. Receipts & Confirmation Email include Server Type, Validity, Start Date, and Expiry Date
    expect(store.receipts).toHaveLength(3);
    const serverReceipt = store.receipts.find((r) => r.payment_category === 'SERVER_FEE');
    expect(serverReceipt?.server_type).toBe('SAP_ECC');
    expect(serverReceipt?.server_validity_months).toBe(6);
    expect(serverReceipt?.server_start_date).toBe('2026-03-02');
    expect(serverReceipt?.server_expiry_date).toBe('2026-09-02');
    expect(store.receipts.some((r) => r.payment_category === 'REJOINING_FEE' && r.fee_category === 'Rejoining Fee')).toBe(true);

    const emailCtx = await resolvePaymentEmailContext(serverPayId, 'default');
    expect(emailCtx.eligible).toBe(true);
    if (emailCtx.eligible) {
      const emailContent = buildPaymentConfirmationEmailContent(emailCtx.context);
      expect(emailContent.text).toContain('SAP ECC');
      expect(emailContent.text).toContain('6 months');
    }
  });

  it('rejects unauthorized Server Fee pricing/validity and extends active SAP S/4HANA renewals from existing expiry', async () => {
    expect(calculateServerFeeAmount('SAP_ECC', 1)).toBe(500);
    expect(calculateServerFeeAmount('SAP_ECC', 3)).toBe(1000);
    expect(calculateServerFeeAmount('SAP_ECC', 6)).toBe(1800);
    expect(calculateServerFeeAmount('SAP_ECC', 12)).toBe(3500);
    expect(calculateServerFeeAmount('SAP_S4HANA', 1)).toBe(1000);
    expect(calculateServerFeeAmount('SAP_S4HANA', 3)).toBe(2500);
    expect(calculateServerFeeAmount('SAP_S4HANA', 6)).toBe(4500);
    expect(calculateServerFeeAmount('SAP_S4HANA', 12)).toBe(8000);
    expect(() => calculateServerFeeAmount('SAP_S4HANA', 2)).toThrow(/Allowed options: 1, 3, 6, 12/i);

    // Unauthorized manual price change for SAP ECC 3 months (₹1,500 instead of ₹1,000) must fail
    const badPriceRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1500,
        payment_mode: 'UPI',
        payment_date: '2026-03-05',
        transaction_reference: '55555',
        payment_proof_url: '/api/fees/proof?path=bad.png',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_ECC',
        server_validity_months: 3,
        server_start_date: '2026-03-05',
        idempotency_key: 'idem-bad-price',
      },
    }));
    expect(badPriceRes.status).toBe(400);

    // Invalid validity multiple (2 months for SAP ECC) must fail
    const badValidityRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1000,
        payment_mode: 'UPI',
        payment_date: '2026-03-05',
        transaction_reference: '55556',
        payment_proof_url: '/api/fees/proof?path=bad2.png',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_ECC',
        server_validity_months: 2,
        server_start_date: '2026-03-05',
        idempotency_key: 'idem-bad-val',
      },
    }));
    expect(badValidityRes.status).toBe(400);

    // Existing active SAP S/4HANA allocation expiring 2099-06-15
    store.sapAllocations.push({
      id: 'alloc-active-s4h',
      student_id: STUDENT_ID,
      student_name: 'Test Student',
      admission_number: 'ADM-2026-9001',
      course_id: 'crs-fico-1',
      course_name: 'SAP FICO S/4HANA',
      system_id: 'sap-sys-01',
      system_name: 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox',
      server_host: 's4h.lab.next-generpsolutions.com',
      sid: 'S4H',
      instance_number: '00',
      client_number: '800',
      sap_user_id: 'SAP_TEST1',
      sap_password: 'Pass#1234',
      valid_from: '2026-01-01',
      valid_to: '2099-06-15',
      status: 'Active',
      allocated_by: ACCOUNTANT_ID,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });

    // Record SAP S/4HANA 3-month renewal (₹2,500) with tampered expiry date that backend must ignore
    const renewRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 2500,
        payment_mode: 'UPI',
        payment_date: '2026-03-05',
        transaction_reference: '66666',
        payment_proof_url: '/api/fees/proof?path=renew.png',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_S4HANA',
        server_validity_months: 3,
        server_start_date: '2026-03-05',
        server_expiry_date: '2099-12-31',
        idempotency_key: 'idem-renew-1',
      },
    }));
    expect(renewRes.status).toBe(200);
    const renewBody = await renewRes.json();
    expect(renewBody.payment.server_expiry_date).toBe('2026-06-05');

    // Approve renewal -> extends existing 2099-06-15 by 3 months -> 2099-09-15!
    const appRenewRes = await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: renewBody.payment.id,
      verification: { reference: '66666', amount: '2500', payment_date: '2026-03-05' },
    }));
    expect(appRenewRes.status).toBe(200);
    const appRenewBody = await appRenewRes.json();
    expect(store.sapAllocations.find((a) => a.id === 'alloc-active-s4h')?.valid_to).toBe('2099-09-15');
    expect(appRenewBody.payment.server_expiry_date).toBe('2099-09-15');
  });

  it('supports rejecting Server Fee / Rejoining Fee and voiding a Server Fee receipt without altering course outstanding', async () => {
    // Record Server Fee
    const sRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1000,
        payment_mode: 'UPI',
        payment_date: '2026-03-05',
        transaction_reference: '44444',
        payment_proof_url: '/api/fees/proof?path=s-reject.png',
        payment_category: 'SERVER_FEE',
        fee_category: 'Server Fee',
        server_type: 'SAP_ECC',
        server_validity_months: 3,
        server_start_date: '2026-03-05',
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

  it('grants complimentary ECC & S/4HANA entitlements once per enrollment, activates on actual activation date, handles expired renewals, and deduplicates 7/3/1d reminders', async () => {
    const admission = store.admissions[0];
    const student = store.students[0];

    // 1. Grant complimentary entitlements -> creates 2 Pending Allocation records with ₹0 and no artificial payments
    const firstGrant = grantComplimentaryServerEntitlements(admission, student, ACCOUNTANT_ID);
    expect(firstGrant).toHaveLength(2);
    expect(store.payments).toHaveLength(0);
    expect(store.studentPayments).toHaveLength(0);

    // Duplicate prevention on repeated enrollment updates / retries
    const secondGrant = grantComplimentaryServerEntitlements(admission, student, ACCOUNTANT_ID);
    expect(secondGrant).toHaveLength(0);
    expect(store.sapAllocations).toHaveLength(2);

    const eccAlloc = store.sapAllocations.find((a) => a.server_type === 'SAP_ECC')!;
    const s4hAlloc = store.sapAllocations.find((a) => a.server_type === 'SAP_S4HANA')!;
    expect(eccAlloc.status).toBe('Pending Allocation');
    expect(eccAlloc.entitlement_months).toBe(3);
    expect(eccAlloc.entitlement_amount).toBe(0);
    expect(eccAlloc.valid_from).toBe('');
    expect(s4hAlloc.status).toBe('Pending Allocation');
    expect(s4hAlloc.entitlement_months).toBe(1);

    // 2. Unconfirmed activation must fail; confirmed SAP provisioning activates ECC on actual activation date
    expect(() => activateComplimentaryServerEntitlement(eccAlloc.id, '2026-04-10', ACCOUNTANT_ID)).toThrow(
      /provisioned and confirmed/i
    );
    const activatedEcc = activateComplimentaryServerEntitlement(eccAlloc.id, '2026-04-10', ACCOUNTANT_ID, {
      sapProvisionedConfirmed: true,
      provisioningReference: 'SAP-SU01-ECC-01',
    });
    expect(activatedEcc.status).toBe('Active – Complimentary');
    expect(activatedEcc.provisioning_status).toBe('provisioned');
    expect(activatedEcc.valid_from).toBe('2026-04-10');
    expect(activatedEcc.valid_to).toBe('2026-07-10');

    // 3. Mark S/4HANA as Expired (already provisioned earlier) and renew it -> starts from renewal activation date (2026-08-01)
    s4hAlloc.status = 'Expired';
    s4hAlloc.sap_user_id = 'SAP_TEST_S4H_OLD';
    s4hAlloc.sap_password = 'OldProvisionedPass!1';
    s4hAlloc.provisioning_status = 'provisioned';
    s4hAlloc.sap_provisioned_at = '2026-03-01T00:00:00Z';
    s4hAlloc.valid_from = '2026-03-01';
    s4hAlloc.valid_to = '2026-04-01';
    const renewS4hRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1000,
        payment_mode: 'UPI',
        payment_date: '2026-08-01',
        transaction_reference: '77777',
        payment_proof_url: '/api/fees/proof?path=s4h-renew.png',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_S4HANA',
        server_validity_months: 1,
        server_start_date: '2026-08-01',
        idempotency_key: 'idem-s4h-exp-renew',
      },
    }));
    expect(renewS4hRes.status).toBe(200);
    const renewS4hBody = await renewS4hRes.json();

    await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: renewS4hBody.payment.id,
      verification: { reference: '77777', amount: '1000', payment_date: '2026-08-01' },
    }));
    expect(s4hAlloc.status).toBe('Active – Paid');
    expect(s4hAlloc.valid_from).toBe('2026-08-01');
    expect(s4hAlloc.valid_to).toBe('2026-09-01');
    expect(s4hAlloc.complimentary_consumed).toBe(true);

    // 4. Expiry reminders at 7 days, 3 days, and 1 day before 2026-09-01 (with duplicate prevention)
    expect(dispatchServerExpiryReminders(new Date('2026-08-25T10:00:00Z'))).toBe(1); // 7 days
    expect(dispatchServerExpiryReminders(new Date('2026-08-25T12:00:00Z'))).toBe(0); // duplicate prevented
    expect(dispatchServerExpiryReminders(new Date('2026-08-29T10:00:00Z'))).toBe(1); // 3 days
    expect(dispatchServerExpiryReminders(new Date('2026-08-31T10:00:00Z'))).toBe(1); // 1 day

    // 5. Dashboard SAP server metrics reconciliation
    const sapMetrics = computeSapServerMetrics(
      store.sapAllocations,
      unifyDualLedgerPayments(store.payments, store.studentPayments, { receipts: store.receipts }),
      new Date('2026-08-26T10:00:00Z')
    );
    expect(sapMetrics.totalComplimentaryEntitlements).toBe(2);
    expect(sapMetrics.activePaidServers).toBe(1);
    expect(sapMetrics.expiringServers).toBe(1);
    expect(sapMetrics.s4hanaRenewalCollections).toBe(1000);
  });

  it('hardens SAP credentials, reconciles legacy allocations, prevents multi-student duplicates, and preserves tenant/institute isolation', async () => {
    const admission = store.admissions.find((a) => a.id === ADMISSION_ID)!;
    const student = store.students.find((s) => s.id === STUDENT_ID)!;

    // 1. Tenant & institute inheritance on a separate tenant/institute admission
    const scopedAdmission: Admission = {
      ...admission,
      id: 'adm-scoped-alpha',
      admission_number: 'ADM-2026-ALPHA-01',
      tenant_id: 'tenant-alpha',
      institute_id: 'inst-hyd',
      institute_name: 'Hyderabad Campus',
    };
    const scopedStudent: Student = {
      ...student,
      id: 'stu-scoped-alpha',
      admission_id: scopedAdmission.id,
      admission_number: scopedAdmission.admission_number,
      tenant_id: 'tenant-alpha',
      institute_id: 'inst-hyd',
      institute_name: 'Hyderabad Campus',
    };
    const scopedGranted = grantComplimentaryServerEntitlements(scopedAdmission, scopedStudent, ACCOUNTANT_ID);
    expect(scopedGranted).toHaveLength(2);
    for (const alloc of scopedGranted) {
      expect(alloc.status).toBe('Pending Allocation');
      expect(alloc.sap_user_id).toBe('PENDING');
      expect(alloc.sap_password).toBe('');
      expect(alloc.tenant_id).toBe('tenant-alpha');
      expect(alloc.institute_id).toBe('inst-hyd');
      expect(alloc.institute_name).toBe('Hyderabad Campus');
    }

    // Multiple student records sharing the same admission must NOT create duplicate entitlements
    const duplicateScopedStudent: Student = {
      ...scopedStudent,
      id: 'stu-scoped-alpha-dup',
    };
    expect(grantComplimentaryServerEntitlements(scopedAdmission, duplicateScopedStudent, ACCOUNTANT_ID)).toHaveLength(0);

    // Activating Pending S/4HANA provisions a cryptographically random non-Welcome# password
    const s4hPending = scopedGranted.find((a) => a.server_type === 'SAP_S4HANA')!;
    const activatedS4h = activateComplimentaryServerEntitlement(s4hPending.id, '2026-12-01', ACCOUNTANT_ID, {
      sapProvisionedConfirmed: true,
      provisioningReference: 'SAP-SU01-S4H-ALPHA',
    });
    expect(activatedS4h.status).toBe('Active – Complimentary');
    expect(activatedS4h.provisioning_status).toBe('provisioned');
    expect(activatedS4h.sap_user_id).not.toBe('PENDING');
    expect(activatedS4h.sap_password.length).toBeGreaterThanOrEqual(12);
    expect(activatedS4h.sap_password.startsWith('Welcome#')).toBe(false);

    // Consecutive activation of another Pending Allocation for the same student name produces a unique SAP username
    const eccPending = scopedGranted.find((a) => a.server_type === 'SAP_ECC')!;
    const repeatAdmission: Admission = {
      ...scopedAdmission,
      id: 'adm-scoped-alpha-repeat',
      admission_number: 'ADM-2026-ALPHA-02',
    };
    const repeatGranted = grantComplimentaryServerEntitlements(repeatAdmission, scopedStudent, ACCOUNTANT_ID);
    expect(repeatGranted).toHaveLength(2); // Repeat enrollment receives its own 2 complimentary entitlements
    const repeatS4h = repeatGranted.find((a) => a.server_type === 'SAP_S4HANA')!;
    const activatedRepeatS4h = activateComplimentaryServerEntitlement(repeatS4h.id, '2026-05-01', ACCOUNTANT_ID, {
      sapProvisionedConfirmed: true,
      provisioningReference: 'SAP-SU01-S4H-REPEAT',
    });
    expect(activatedRepeatS4h.sap_user_id).not.toBe(activatedS4h.sap_user_id);
    expect(eccPending.status).toBe('Pending Allocation');
    const confirmedEcc = confirmSapSystemProvisioning(eccPending.id, ACCOUNTANT_ID, {
      sapProvisionedConfirmed: true,
      provisioningReference: 'SAP-SU01-ECC-CONFIRMED',
      activationDateYmd: '2026-05-02',
    });
    expect(confirmedEcc.status).toBe('Active – Complimentary');
    expect(confirmedEcc.provisioning_status).toBe('provisioned');
    expect(confirmedEcc.sap_user_id).not.toBe(activatedS4h.sap_user_id);

    // Institute-level & role-based credential access restrictions
    expect(
      canActorRevealSapCredentials(
        { id: 'adm-hyd', role: 'admin', tenant_id: 'tenant-alpha', institute_id: 'inst-hyd' },
        activatedS4h
      )
    ).toBe(true);
    expect(
      canActorRevealSapCredentials(
        { id: 'adm-blr', role: 'admin', tenant_id: 'tenant-alpha', institute_id: 'inst-blr' },
        activatedS4h
      )
    ).toBe(false);
    expect(
      canActorAccessSapAllocation(
        { id: 'trn-blr', role: 'trainer', tenant_id: 'tenant-alpha', institute_id: 'inst-blr' },
        activatedS4h
      )
    ).toBe(false);
    expect(
      canActorAccessSapAllocation(
        { id: 'adm-unscoped', role: 'admin', tenant_id: 'tenant-alpha' },
        activatedS4h
      )
    ).toBe(false);
    expect(
      canActorAccessSapAllocation(
        { id: 'adm-tw', role: 'admin', tenant_id: 'tenant-alpha', tenant_wide_access: true },
        activatedS4h
      )
    ).toBe(true);
    expect(
      canActorRevealSapCredentials(
        { id: COUNSELLOR_ID, role: 'counsellor', tenant_id: 'tenant-alpha', institute_id: 'inst-hyd' },
        activatedS4h
      )
    ).toBe(false);
    expect(
      canActorRevealSapCredentials(
        { id: 'sup-1', role: 'super_admin', tenant_id: 'default' },
        activatedS4h
      )
    ).toBe(true);

    // API-level protection & audit logging on /api/academics/sap-allocations
    const makeSapReq = (actor: UserProfile, method: 'GET' | 'POST', body?: Record<string, unknown>) => {
      const payload = encodeURIComponent(JSON.stringify(actor));
      const sig = generateAuthCookieSignatureSync(payload);
      return new NextRequest('http://localhost:3000/api/academics/sap-allocations', {
        method,
        headers: {
          'content-type': 'application/json',
          cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    };

    const unscopedAdmin = makeActor({ id: 'adm-unscoped', role: 'admin', tenant_id: 'tenant-alpha', email: 'unscoped@myerphub.com' });
    const hydAdmin = makeActor({ id: 'adm-hyd', role: 'admin', tenant_id: 'tenant-alpha', institute_id: 'inst-hyd', email: 'hyd.admin@myerphub.com' });
    const alphaCounsellor = makeActor({ id: COUNSELLOR_ID, role: 'counsellor', tenant_id: 'tenant-alpha', institute_id: 'inst-hyd' });
    store.users.push(unscopedAdmin, hydAdmin);

    const counsellorGet = await sapAllocationsGet(makeSapReq(alphaCounsellor, 'GET'));
    expect(counsellorGet.status).toBe(403);
    const unscopedGet = await sapAllocationsGet(makeSapReq(unscopedAdmin, 'GET'));
    expect(unscopedGet.status).toBe(200);
    expect((await unscopedGet.json()).allocations).toHaveLength(0);

    const hydGet = await sapAllocationsGet(makeSapReq(hydAdmin, 'GET'));
    expect(hydGet.status).toBe(200);
    const hydList = (await hydGet.json()).allocations;
    expect(hydList.length).toBeGreaterThanOrEqual(1);
    // List endpoint must ALWAYS redact sap_password
    expect(hydList.every((a: any) => a.sap_password === '')).toBe(true);

    // Unauthorized staff cannot confirm SAP provisioning via API
    const repeatEcc = repeatGranted.find((a) => a.server_type === 'SAP_ECC')!;
    // Pending Allocation cannot reveal credentials via API
    const pendingReveal = await sapAllocationsPost(
      makeSapReq(hydAdmin, 'POST', { action: 'reveal_credentials', allocationId: repeatEcc.id })
    );
    expect(pendingReveal.status).toBe(403);
    const counsellorPost = await sapAllocationsPost(
      makeSapReq(alphaCounsellor, 'POST', {
        action: 'confirm_provisioning',
        allocationId: repeatEcc.id,
        sap_provisioned_confirmed: true,
        provisioning_reference: 'SAP-SU01-UNAUTH',
      })
    );
    expect(counsellorPost.status).toBe(403);

    // Expired allocation must be denied credential reveal
    expect(
      canActorRevealSapCredentials(
        { id: 'adm-hyd', role: 'admin', tenant_id: 'tenant-alpha', institute_id: 'inst-hyd' },
        { ...activatedS4h, valid_from: '2026-01-01', valid_to: '2026-02-01' }
      )
    ).toBe(false);

    // Authorized same-institute admin confirms provisioning and writes audit log
    const auditBefore = store.auditLogs.length;
    const hydPost = await sapAllocationsPost(
      makeSapReq(hydAdmin, 'POST', {
        action: 'confirm_provisioning',
        allocationId: repeatEcc.id,
        sap_provisioned_confirmed: true,
        provisioning_reference: 'SAP-SU01-API-01',
        activation_date: '2026-12-01',
      })
    );
    expect(hydPost.status).toBe(200);
    expect(store.auditLogs.length).toBeGreaterThan(auditBefore);
    const sapAudit = store.auditLogs.find((l) => l.action === 'SAP_PROVISIONING_CONFIRMED' && l.record_id === repeatEcc.id);
    expect(sapAudit).toBeDefined();
    expect(JSON.stringify(sapAudit)).not.toContain(repeatEcc.sap_password);

    // Authorized reveal_credentials returns password and records SAP_CREDENTIALS_ACCESSED audit log
    const revealRes = await sapAllocationsPost(
      makeSapReq(hydAdmin, 'POST', { action: 'reveal_credentials', allocationId: repeatEcc.id })
    );
    expect(revealRes.status).toBe(200);
    const revealBody = await revealRes.json();
    expect(revealBody.sap_password).toBe(repeatEcc.sap_password);
    const accessAudit = store.auditLogs.find((l) => l.action === 'SAP_CREDENTIALS_ACCESSED' && l.record_id === repeatEcc.id);
    expect(accessAudit).toBeDefined();
    expect(JSON.stringify(accessAudit)).not.toContain(repeatEcc.sap_password);

    // Counsellor cannot reveal credentials via API even on provisioned allocation
    const unauthReveal = await sapAllocationsPost(
      makeSapReq(alphaCounsellor, 'POST', { action: 'reveal_credentials', allocationId: repeatEcc.id })
    );
    expect(unauthReveal.status).toBe(403);

    // 2. Pre-existing legacy active ECC allocation for STUDENT_ID (no enrollment_id/server_type yet)
    store.sapAllocations.push({
      id: 'alloc-legacy-ecc-1',
      student_id: STUDENT_ID,
      student_name: student.full_name,
      admission_number: admission.admission_number,
      course_id: student.course_id,
      course_name: student.course_name || 'SAP FICO',
      system_id: 'sap-sys-02',
      system_name: 'SAP ECC 6.0 EHP8 Production Simulation',
      server_host: 'ecc.lab.next-generpsolutions.com',
      sid: 'DEV',
      instance_number: '01',
      client_number: '100',
      sap_user_id: 'SAP_LEGACY01',
      sap_password: 'ExistingStrongPassword!99',
      valid_from: '2026-01-15',
      valid_to: '2099-05-15',
      status: 'Active',
      allocated_by: ACCOUNTANT_ID,
      created_at: '2026-01-15T00:00:00Z',
      updated_at: '2026-01-15T00:00:00Z',
    });

    // Grant complimentary entitlements: ECC must reconcile with legacy allocation (not duplicate!)
    const granted = grantComplimentaryServerEntitlements(admission, student, ACCOUNTANT_ID);
    expect(granted).toHaveLength(1);
    expect(granted[0].server_type).toBe('SAP_S4HANA');

    // Legacy ECC allocation must preserve its existing status, dates, and password while linking metadata
    const legacyEcc = store.sapAllocations.find((a) => a.id === 'alloc-legacy-ecc-1')!;
    expect(legacyEcc.status).toBe('Active');
    expect(legacyEcc.valid_to).toBe('2099-05-15');
    expect(legacyEcc.sap_password).toBe('ExistingStrongPassword!99');
    expect(legacyEcc.enrollment_id).toBe(ADMISSION_ID);
    expect(legacyEcc.tenant_id).toBe('default');
    expect(legacyEcc.institute_id).toBe('inst-myerp-hub');

    // Paid renewal on legacy ECC preserves ExistingStrongPassword!99 and extends from 2026-05-15
    const counsellor = makeActor({ role: 'counsellor' });
    const accountant = makeActor({ id: ACCOUNTANT_ID, role: 'accountant' });

    const renewRes = await paymentsRoute(makePostRequest(counsellor, {
      action: 'record',
      input: {
        fee_id: FEE_ID,
        student_id: STUDENT_ID,
        enrollment_id: ADMISSION_ID,
        amount_paid: 1000,
        payment_mode: 'UPI',
        payment_date: '2026-04-20',
        transaction_reference: '88888',
        payment_proof_url: '/api/fees/proof?path=ecc-legacy-renew.png',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_ECC',
        server_validity_months: 3,
        server_start_date: '2026-04-20',
        idempotency_key: 'idem-ecc-legacy-renew',
      },
    }));
    expect(renewRes.status).toBe(200);
    const renewBody = await renewRes.json();

    await paymentsRoute(makePostRequest(accountant, {
      action: 'approve',
      paymentId: renewBody.payment.id,
      verification: { reference: '88888', amount: '1000', payment_date: '2026-04-20' },
    }));
    expect(legacyEcc.status).toBe('Active – Paid');
    expect(legacyEcc.valid_to).toBe('2099-08-15');
    expect(legacyEcc.sap_user_id).toBe('SAP_LEGACY01');
    expect(legacyEcc.sap_password).toBe('ExistingStrongPassword!99');
  });

  it('validates all 8 SAP Server Fee pricing combinations, month-end calendar expiry dates, and renewal API', async () => {
    const expectedMatrix: Array<{ serverType: 'SAP_ECC' | 'SAP_S4HANA'; months: 1 | 3 | 6 | 12; amount: number }> = [
      { serverType: 'SAP_ECC', months: 1, amount: 500 },
      { serverType: 'SAP_ECC', months: 3, amount: 1000 },
      { serverType: 'SAP_ECC', months: 6, amount: 1800 },
      { serverType: 'SAP_ECC', months: 12, amount: 3500 },
      { serverType: 'SAP_S4HANA', months: 1, amount: 1000 },
      { serverType: 'SAP_S4HANA', months: 3, amount: 2500 },
      { serverType: 'SAP_S4HANA', months: 6, amount: 4500 },
      { serverType: 'SAP_S4HANA', months: 12, amount: 8000 },
    ];

    expect(SAP_SERVER_VALIDITY_OPTIONS).toEqual([1, 3, 6, 12]);
    expect(getServerValidityLabel(1)).toBe('1 Month');
    expect(getServerValidityLabel(3)).toBe('3 Months');
    expect(getServerValidityLabel(6)).toBe('6 Months');
    expect(getServerValidityLabel(12)).toBe('12 Months (1 Year)');
    expect(SAP_SERVER_PRICING.SAP_ECC.validityOptions).toEqual([1, 3, 6, 12]);
    expect(SAP_SERVER_PRICING.SAP_S4HANA.validityOptions).toEqual([1, 3, 6, 12]);
    expect(() => calculateServerFeeAmount('SAP_ECC', 2)).toThrow(/Allowed options: 1, 3, 6, 12/i);
    expect(() => calculateServerFeeAmount('SAP_ECC', 9)).toThrow(/Allowed options: 1, 3, 6, 12/i);
    expect(() => calculateServerFeeAmount('SAP_S4HANA', 2)).toThrow(/Allowed options: 1, 3, 6, 12/i);
    expect(() => calculateServerFeeAmount('SAP_S4HANA', 9)).toThrow(/Allowed options: 1, 3, 6, 12/i);

    // Month-end calendar date clamping checks
    expect(addCalendarMonthsYmd('2026-01-31', 1)).toBe('2026-02-28');
    expect(addCalendarMonthsYmd('2024-01-31', 1)).toBe('2024-02-29'); // leap year
    expect(addCalendarMonthsYmd('2026-01-31', 3)).toBe('2026-04-30');
    expect(addCalendarMonthsYmd('2026-08-31', 6)).toBe('2027-02-28');
    expect(addCalendarMonthsYmd('2024-02-29', 12)).toBe('2025-02-28');
    expect(addCalendarMonthsYmd('2026-03-15', 12)).toBe('2027-03-15');

    // Verify all 8 combinations record, validate, approve, and compute exact expiry
    for (let i = 0; i < expectedMatrix.length; i++) {
      const { serverType, months, amount } = expectedMatrix[i];
      expect(calculateServerFeeAmount(serverType, months)).toBe(amount);

      // Tampered amount must be rejected
      const badRes = await paymentsRoute(makePostRequest(counsellor, {
        action: 'record',
        input: {
          fee_id: FEE_ID,
          student_id: STUDENT_ID,
          enrollment_id: ADMISSION_ID,
          amount_paid: amount + 100,
          payment_mode: 'UPI',
          payment_date: '2026-01-31',
          transaction_reference: `${91000 + i}`,
          payment_proof_url: `/api/fees/proof?path=bad-${i}.png`,
          payment_category: 'SERVER_FEE',
          server_type: serverType,
          server_validity_months: months,
          server_start_date: '2026-01-31',
          idempotency_key: `idem-bad-matrix-${i}`,
        },
      }));
      expect(badRes.status).toBe(400);

      // Valid record
      const recRes = await paymentsRoute(makePostRequest(counsellor, {
        action: 'record',
        input: {
          fee_id: FEE_ID,
          student_id: STUDENT_ID,
          enrollment_id: ADMISSION_ID,
          amount_paid: amount,
          payment_mode: 'UPI',
          payment_date: '2026-01-31',
          transaction_reference: `${92000 + i}`,
          payment_proof_url: `/api/fees/proof?path=ok-${i}.png`,
          payment_category: 'SERVER_FEE',
          server_type: serverType,
          server_validity_months: months,
          server_start_date: '2026-01-31',
          idempotency_key: `idem-ok-matrix-${i}`,
        },
      }));
      expect(recRes.status).toBe(200);
      const recBody = await recRes.json();
      expect(recBody.payment.amount_paid).toBe(amount);
      expect(recBody.payment.server_type).toBe(serverType);
      expect(recBody.payment.server_validity_months).toBe(months);
      expect(recBody.payment.server_expiry_date).toBe(addCalendarMonthsYmd('2026-01-31', months));
    }
  });
});
