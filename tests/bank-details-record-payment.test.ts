import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME, generateAuthCookieSignature } from '@/lib/security/auth-cookie';
import { GET as getBankAccountsRoute } from '@/app/api/settings/bank-accounts/route';
import { GET as getPaymentsRoute, POST as postPaymentsRoute } from '@/app/api/fees/payments/route';
import { GET as getDashboardMetricsRoute } from '@/app/api/dashboard/metrics/route';
import {
  formatBankAccountPresetLabel,
  formatPaymentBankDetailsDisplay,
  getAuthorizedBankAccounts,
  isBankAccountAuthorizedForInstitute,
  maskBankAccountFieldsForRole,
  resolveValidatedReceivingBankAccount,
} from '@/lib/utils/bank-autofill';
import {
  BANK_DETAILS_REQUIRED_ERROR,
  PAYMENT_REFERENCE_ERROR,
  requiresReceivingBankAccount,
} from '@/lib/services/payment-entry-rules';
import { runFinancialReconciliation } from '@/lib/services/financial-reconciliation-engine';
import { generateCollectionsExcelXml } from '@/lib/utils/excel-export';
import type { Admission, AuthorizedBankAccount, Student, StudentFee, UserProfile } from '@/types';

const makeUser = (
  id: string,
  role: UserProfile['role'],
  opts: Partial<UserProfile> = {}
): UserProfile => ({
  id,
  role,
  tenant_id: 'default',
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub'],
  email: `${id}@synthetic-test.org`,
  full_name: `User ${id}`,
  is_active: true,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...opts,
});

const myErpCounsellor = makeUser('counsellor-myerp', 'counsellor', {
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub'],
});
const myErpAccountant = makeUser('accountant-myerp', 'accountant', {
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub', 'inst-nextgen'],
});
const nextGenOnlyAccountant = makeUser('accountant-nextgen', 'accountant', {
  institute_id: 'inst-nextgen',
  allowed_institutes: ['inst-nextgen'],
});
const adminWide = makeUser('admin-wide', 'admin', {
  institute_id: 'inst-myerp-hub',
  tenant_wide_access: true,
});
const studentUser = makeUser('student-myerp', 'student', {
  institute_id: 'inst-myerp-hub',
  allowed_institutes: ['inst-myerp-hub'],
});

const TEST_ACCOUNTS: AuthorizedBankAccount[] = [
  {
    id: 'bank-charitha-myerp',
    account_holder_name: 'Katari Charitha',
    bank_name: 'HDFC Bank',
    account_number: '5010099111140',
    upi_id: 'charitha.hdfc@okhdfcbank',
    ifsc_code: 'HDFC0001140',
    is_active: true,
    is_verified: true,
    verification_status: 'verified',
    is_archived: false,
    institute_id: 'inst-myerp-hub',
    allowed_institutes: ['inst-myerp-hub'],
    tenant_id: 'default',
  },
  {
    id: 'bank-nextgen-only',
    account_holder_name: 'Next Gen Technologies',
    bank_name: 'ICICI Bank',
    account_number: '002205008822',
    upi_id: 'nextgen.icici@okicici',
    ifsc_code: 'ICIC0000022',
    is_active: true,
    is_verified: true,
    verification_status: 'verified',
    is_archived: false,
    institute_id: 'inst-nextgen',
    allowed_institutes: ['inst-nextgen'],
    tenant_id: 'default',
  },
  {
    id: 'bank-inactive-myerp',
    account_holder_name: 'Disabled Account',
    bank_name: 'Axis Bank',
    account_number: '917010044433',
    upi_id: 'disabled@axis',
    ifsc_code: 'UTIB0000443',
    is_active: false,
    is_verified: true,
    verification_status: 'verified',
    is_archived: false,
    institute_id: 'inst-myerp-hub',
    tenant_id: 'default',
  },
  {
    id: 'bank-pending-myerp',
    account_holder_name: 'Pending Verification Account',
    bank_name: 'SBI',
    account_number: '309988776655',
    upi_id: 'pending@sbi',
    ifsc_code: 'SBIN0006655',
    is_active: true,
    is_verified: false,
    verification_status: 'pending',
    is_archived: false,
    institute_id: 'inst-myerp-hub',
    tenant_id: 'default',
  },
  {
    id: 'bank-archived-myerp',
    account_holder_name: 'Archived Account',
    bank_name: 'Kotak Bank',
    account_number: '441122334499',
    upi_id: 'archived@kotak',
    ifsc_code: 'KKBK0004499',
    is_active: true,
    is_verified: true,
    verification_status: 'verified',
    is_archived: true,
    institute_id: 'inst-myerp-hub',
    tenant_id: 'default',
  },
  {
    id: 'bank-foreign-tenant',
    account_holder_name: 'Foreign Tenant Account',
    bank_name: 'Yes Bank',
    account_number: '777788889999',
    ifsc_code: 'YESB0009999',
    is_active: true,
    is_verified: true,
    verification_status: 'verified',
    is_archived: false,
    institute_id: 'inst-myerp-hub',
    tenant_id: 'tenant-other',
  },
];

async function makeReq(url: string, actor: UserProfile, body?: unknown): Promise<NextRequest> {
  const value = encodeURIComponent(JSON.stringify(actor));
  const sig = await generateAuthCookieSignature(value);
  return new NextRequest(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      'content-type': 'application/json',
      cookie: `${AUTH_COOKIE_NAME}=${value}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

let originalAuthorizedBanks: AuthorizedBankAccount[] | undefined;
let myErpStudent: Student;
let myErpAdmission: Admission;
let myErpFee: StudentFee;
let nextGenStudent: Student;
let nextGenAdmission: Admission;
let nextGenFee: StudentFee;

beforeEach(async () => {
  vi.spyOn(store, 'persist').mockImplementation(() => {});
  vi.spyOn(store, 'persistSync').mockReturnValue(true);
  vi.spyOn(store, 'hydrateFromDisk').mockImplementation(() => true);

  originalAuthorizedBanks = store.settings?.authorized_bank_accounts
    ? structuredClone(store.settings.authorized_bank_accounts)
    : undefined;

  if (!store.settings) {
    (store as any).settings = {};
  }
  store.settings.authorized_bank_accounts = structuredClone(TEST_ACCOUNTS);

  store.users = [
    structuredClone(myErpCounsellor),
    structuredClone(myErpAccountant),
    structuredClone(nextGenOnlyAccountant),
    structuredClone(adminWide),
    structuredClone(studentUser),
  ];
  store.students = [];
  store.admissions = [];
  store.studentFees = [];
  store.feeAccounts = [];
  store.installments = [];
  store.payments = [];
  store.studentPayments = [];
  store.receipts = [];
  store.studentFinancialLedgers = [];
  store.onboardingCases = [];
  store.onboardingAuditLogs = [];
  store.auditLogs = [];
  store.notifications = [];

  const created1 = await createAdmissionWorkflow(
    {
      student_name: 'Aarav Sharma',
      phone: '9876543210',
      email: 'aarav.sharma@synthetic-test.org',
      dob: '2000-01-10',
      gender: 'Male',
      address: 'Hyderabad',
      city: 'Hyderabad',
      education: 'B.Tech',
      experience_years: 1,
      current_employment_status: 'Employed',
      course_id: store.courses[0].id,
      institute_id: 'inst-myerp-hub',
      admission_date: '2026-12-01',
      course_fee: 45000,
      discount: 0,
      payment_plan: 'Full Payment',
    },
    myErpCounsellor.id,
    true
  );
  myErpStudent = created1.student;
  myErpAdmission = created1.admission;
  myErpFee = created1.studentFee!;
  myErpStudent.institute_id = 'inst-myerp-hub';
  myErpAdmission.institute_id = 'inst-myerp-hub';

  const created2 = await createAdmissionWorkflow(
    {
      student_name: 'Diya Nair',
      phone: '9876543211',
      email: 'diya.nair@synthetic-test.org',
      dob: '2001-03-14',
      gender: 'Female',
      address: 'Kochi',
      city: 'Kochi',
      education: 'B.Com',
      experience_years: 0,
      current_employment_status: 'Student',
      course_id: store.courses[0].id,
      institute_id: 'inst-nextgen',
      admission_date: '2026-12-01',
      course_fee: 40000,
      discount: 0,
      payment_plan: 'Full Payment',
    },
    adminWide.id,
    true
  );
  nextGenStudent = created2.student;
  nextGenAdmission = created2.admission;
  nextGenFee = created2.studentFee!;
  nextGenStudent.institute_id = 'inst-nextgen';
  nextGenAdmission.institute_id = 'inst-nextgen';
});

afterEach(() => {
  if (store.settings) {
    store.settings.authorized_bank_accounts = originalAuthorizedBanks;
  }
  vi.restoreAllMocks();
});

describe('Bank Details in Record Student Fee Payment', () => {
  it('filters Settings bank accounts by active/verified status, tenant, institute, and masks account numbers for non-privileged roles', async () => {
    const accounts = getAuthorizedBankAccounts('accountant', {
      instituteId: 'inst-myerp-hub',
      tenantId: 'default',
    });

    expect(accounts.map((a) => a.id)).toEqual(['bank-charitha-myerp']);
    expect(accounts[0].account_number).toBe('5010099111140');
    expect(formatPaymentBankDetailsDisplay({ our_bank_profile_id: 'bank-charitha-myerp' }, TEST_ACCOUNTS)).toBe(
      'Katari Charitha — HDFC Bank — XXXX1140'
    );

    expect(isBankAccountAuthorizedForInstitute(TEST_ACCOUNTS[0], 'inst-myerp-hub')).toBe(true);
    expect(isBankAccountAuthorizedForInstitute(TEST_ACCOUNTS[0], 'inst-nextgen')).toBe(false);

    // Non-privileged role receives masked account_number and cannot access foreign/inactive accounts
    const res = await getBankAccountsRoute(
      await makeReq('http://localhost/api/settings/bank-accounts?institute_id=inst-myerp-hub', myErpCounsellor)
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.accounts).toHaveLength(1);
    expect(json.accounts[0].id).toBe('bank-charitha-myerp');
    expect(json.accounts[0].account_number).toBe('•••• •••• 1140');
    expect(formatBankAccountPresetLabel(json.accounts[0])).toBe('Katari Charitha — HDFC Bank — XXXX1140');
  });

  it('requires Bank Details for UPI, Bank Transfer, and Cheque, while making Cash optional', () => {
    expect(requiresReceivingBankAccount('UPI')).toBe(true);
    expect(requiresReceivingBankAccount('Bank Transfer')).toBe(true);
    expect(requiresReceivingBankAccount('Cheque')).toBe(true);
    expect(requiresReceivingBankAccount('Cash')).toBe(false);

    for (const mode of ['UPI', 'Bank Transfer', 'Cheque'] as const) {
      expect(() =>
        resolveValidatedReceivingBankAccount({
          paymentMode: mode,
          our_bank_profile_id: '',
          studentInstituteId: 'inst-myerp-hub',
          tenantId: 'default',
        })
      ).toThrow(BANK_DETAILS_REQUIRED_ERROR);

      expect(() =>
        resolveValidatedReceivingBankAccount({
          paymentMode: mode,
          our_bank_profile_id: 'custom',
          studentInstituteId: 'inst-myerp-hub',
          tenantId: 'default',
        })
      ).toThrow(BANK_DETAILS_REQUIRED_ERROR);
    }

    // Cash without bank account is valid
    const cashWithoutBank = resolveValidatedReceivingBankAccount({
      paymentMode: 'Cash',
      our_bank_profile_id: '',
      studentInstituteId: 'inst-myerp-hub',
      tenantId: 'default',
    });
    expect(cashWithoutBank).toBeNull();

    // Cash with authorized institute bank account is also valid
    const cashWithBank = resolveValidatedReceivingBankAccount({
      paymentMode: 'Cash',
      our_bank_profile_id: 'bank-charitha-myerp',
      studentInstituteId: 'inst-myerp-hub',
      tenantId: 'default',
    });
    expect(cashWithBank?.our_bank_profile_id).toBe('bank-charitha-myerp');
    expect(cashWithBank?.our_bank_name).toBe('HDFC Bank');
    expect(cashWithBank?.our_bank_account_name).toBe('Katari Charitha');
    expect(cashWithBank?.our_bank_account_id).toBe('5010099111140');
  });

  it('rejects missing bank selection, inactive/pending/archived accounts, cross-institute accounts, and preserves 5-digit UTR error on POST /api/fees/payments', async () => {
    // 1. Five-digit UTR error stays intact
    const badUtrRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-bad-utr-1',
          amount_paid: 5000,
          payment_mode: 'UPI',
          payment_date: '2026-12-01',
          transaction_reference: '123',
          our_bank_profile_id: 'bank-charitha-myerp',
          payment_proof_url: 'https://proof.test/1.png',
        },
      })
    );
    expect(badUtrRes.status).toBe(400);
    expect((await badUtrRes.json()).error).toBe(PAYMENT_REFERENCE_ERROR);

    // 2. Mandatory Bank Details when empty or custom for UPI / Bank Transfer / Cheque
    const missingBankRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-missing-bank-1',
          amount_paid: 5000,
          payment_mode: 'Bank Transfer',
          payment_date: '2026-12-01',
          transaction_reference: '12345',
          our_bank_profile_id: '',
          payment_proof_url: 'https://proof.test/2.png',
        },
      })
    );
    expect(missingBankRes.status).toBe(400);
    expect((await missingBankRes.json()).error).toBe(BANK_DETAILS_REQUIRED_ERROR);

    // 3. Inactive / pending / archived accounts rejected
    for (const badBankId of ['bank-inactive-myerp', 'bank-pending-myerp', 'bank-archived-myerp']) {
      const inactiveRes = await postPaymentsRoute(
        await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
          action: 'record',
          input: {
            fee_id: myErpFee.id,
            idempotency_key: `idemp-bad-${badBankId}`,
            amount_paid: 5000,
            payment_mode: 'Cheque',
            payment_date: '2026-12-01',
            transaction_reference: '54321',
            our_bank_profile_id: badBankId,
            payment_proof_url: 'https://proof.test/3.png',
          },
        })
      );
      expect(inactiveRes.status).toBe(403);
    }

    // 4. Cross-institute bank account rejected even for an accountant with access to both institutes
    const crossBankRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-cross-inst-bank-1',
          amount_paid: 5000,
          payment_mode: 'UPI',
          payment_date: '2026-12-01',
          transaction_reference: '99887',
          our_bank_profile_id: 'bank-nextgen-only',
          payment_proof_url: 'https://proof.test/4.png',
        },
      })
    );
    expect(crossBankRes.status).toBe(403);
    expect((await crossBankRes.json()).error).toContain('not authorized');

    // 5. Unauthorized actor for the student's institute rejected
    const unauthorizedActorRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', nextGenOnlyAccountant, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-unauth-actor-1',
          amount_paid: 5000,
          payment_mode: 'UPI',
          payment_date: '2026-12-01',
          transaction_reference: '99886',
          our_bank_profile_id: 'bank-charitha-myerp',
          payment_proof_url: 'https://proof.test/5.png',
        },
      })
    );
    expect(unauthorizedActorRes.status).toBe(403);
  });

  it('persists selected bank details across COURSE_FEE, SERVER_FEE, and REJOINING_FEE, supports Cash optional bank, approves payments cleanly, reconciles Level 3, and masks account numbers for non-privileged roles', async () => {
    // A. Record COURSE_FEE via UPI with Bank Details + separate Bank/UPI App Reference
    const courseRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpCounsellor, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-course-upi-1',
          amount_paid: 15000,
          payment_mode: 'UPI',
          payment_date: '2026-12-01',
          transaction_reference: '11401',
          bank_upi_reference: 'PhonePe',
          our_bank_profile_id: 'bank-charitha-myerp',
          payment_proof_url: 'https://proof.test/course.png',
          payment_category: 'COURSE_FEE',
        },
      })
    );
    expect(courseRes.status).toBe(200);
    const courseJson = await courseRes.json();
    const coursePaymentId = courseJson.payment.id;

    expect(courseJson.payment.our_bank_profile_id).toBe('bank-charitha-myerp');
    expect(courseJson.payment.our_bank_name).toBe('HDFC Bank');
    expect(courseJson.payment.our_bank_account_name).toBe('Katari Charitha');
    expect(courseJson.payment.bank_upi_reference).toBe('PhonePe');

    // Authoritative store record retains full account_number
    const storedCoursePayment = store.studentPayments.find((p) => p.id === coursePaymentId);
    expect(storedCoursePayment?.our_bank_account_id).toBe('5010099111140');

    // B. Record SERVER_FEE via Bank Transfer
    const serverRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-server-neft-1',
          amount_paid: 1000,
          payment_mode: 'Bank Transfer',
          payment_date: '2026-12-01',
          transaction_reference: '22502',
          bank_upi_reference: 'NEFT HDFC',
          our_bank_profile_id: 'bank-charitha-myerp',
          payment_proof_url: 'https://proof.test/server.png',
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_S4HANA',
          server_validity_months: 1,
          server_start_date: '2026-12-01',
        },
      })
    );
    expect(serverRes.status).toBe(200);

    // C. Record REJOINING_FEE via Cheque on Next Gen student using inst-nextgen bank
    const rejoinRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'record',
        input: {
          fee_id: nextGenFee.id,
          idempotency_key: 'idemp-rejoin-cheque-1',
          amount_paid: 8000,
          payment_mode: 'Cheque',
          payment_date: '2026-12-01',
          transaction_reference: '33603',
          bank_upi_reference: 'ICICI Cheque Book',
          our_bank_profile_id: 'bank-nextgen-only',
          payment_proof_url: 'https://proof.test/rejoin.png',
          payment_category: 'REJOINING_FEE',
        },
      })
    );
    expect(rejoinRes.status).toBe(200);
    const rejoinJson = await rejoinRes.json();
    expect(rejoinJson.payment.our_bank_name).toBe('ICICI Bank');
    expect(rejoinJson.payment.our_bank_account_name).toBe('Next Gen Technologies');
    expect(rejoinJson.payment.our_bank_account_id).toBe('002205008822');

    // D. Record Cash payment WITHOUT Bank Details (optional)
    const cashRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpCounsellor, {
        action: 'record',
        input: {
          fee_id: myErpFee.id,
          idempotency_key: 'idemp-cash-opt-1',
          amount_paid: 2000,
          payment_mode: 'Cash',
          payment_date: '2026-12-01',
          our_bank_profile_id: '',
          payment_category: 'COURSE_FEE',
        },
      })
    );
    expect(cashRes.status).toBe(200);
    const cashJson = await cashRes.json();
    expect(cashJson.payment.our_bank_profile_id).toBeUndefined();
    expect(formatPaymentBankDetailsDisplay(cashJson.payment, TEST_ACCOUNTS)).toBe('Cash Counter');

    // E. Approve the UPI COURSE_FEE payment via accountant with verified bank ID
    const approveRes = await postPaymentsRoute(
      await makeReq('http://localhost/api/fees/payments', myErpAccountant, {
        action: 'approve',
        paymentId: coursePaymentId,
        verification: {
          reference: '11401',
          amount: '15000',
          payment_date: '2026-12-01',
          receiving_bank_profile_id: 'bank-charitha-myerp',
        },
      })
    );
    expect(approveRes.status).toBe(200);
    const approveJson = await approveRes.json();
    expect(approveJson.payment.verification_status).toBe('Verified');
    expect(approveJson.payment.our_bank_profile_id).toBe('bank-charitha-myerp');
    expect(approveJson.payment.verified_bank_profile_id).toBe('bank-charitha-myerp');

    // Verify receipt + legacy payment carry forward bank details cleanly
    const legacyPay = store.payments.find((p) => p.receipt_number === approveJson.payment.receipt_number);
    expect(legacyPay?.our_bank_profile_id).toBe('bank-charitha-myerp');
    expect(legacyPay?.our_bank_name).toBe('HDFC Bank');

    // F. GET /api/fees/payments and /api/dashboard/metrics mask account IDs for counsellor vs accountant
    const counsellorGetRes = await getPaymentsRoute(await makeReq('http://localhost/api/fees/payments', myErpCounsellor));
    expect(counsellorGetRes.status).toBe(200);
    const counsellorSnap = await counsellorGetRes.json();
    const counsellorVisiblePay = counsellorSnap.snapshot.studentPayments.find((p: any) => p.id === coursePaymentId);
    expect(counsellorVisiblePay.our_bank_account_id).toBe('•••• •••• 1140');
    expect(counsellorVisiblePay.verified_our_bank_account_id).toBe('•••• •••• 1140');

    const accountantGetRes = await getPaymentsRoute(await makeReq('http://localhost/api/fees/payments', myErpAccountant));
    const accountantSnap = await accountantGetRes.json();
    const accountantVisiblePay = accountantSnap.snapshot.studentPayments.find((p: any) => p.id === coursePaymentId);
    expect(accountantVisiblePay.our_bank_account_id).toBe('5010099111140');

    const maskedDash = maskBankAccountFieldsForRole(
      { our_bank_account_id: '5010099111140', verified_our_bank_account_id: '5010099111140' },
      'counsellor'
    );
    expect(maskedDash.our_bank_account_id).toBe('•••• •••• 1140');
    expect(maskedDash.verified_our_bank_account_id).toBe('•••• •••• 1140');

    const dashRes = await getDashboardMetricsRoute(await makeReq('http://localhost/api/dashboard/metrics?period=all', myErpCounsellor));
    const dashJson = await dashRes.json();
    expect(dashRes.status, JSON.stringify(dashJson)).toBe(200);
    const verifiedCard = (dashJson.recentVerifiedCollections || []).find((r: any) => r.receipt_number === approveJson.payment.receipt_number);
    if (verifiedCard) {
      expect(verifiedCard.our_bank_account_id).toBe('•••• •••• 1140');
    }

    // G. Run 7-Level Financial Reconciliation (Level 3 Bank Account Mapping passes cleanly)
    const recon = runFinancialReconciliation('default');
    const level3 = recon.levels.find((l) => l.level === 3);
    expect(level3?.passed).toBe(true);
    expect(level3?.discrepancies.filter((d) => d.severity === 'critical')).toHaveLength(0);

    // H. Export XML masks bank details properly and handles optional Cash accounts
    const xml = generateCollectionsExcelXml([
      {
        id: 'pay-xml-1',
        receipt_number: approveJson.payment.receipt_number || 'REC-1',
        payment_date: '2026-12-01',
        student_id: myErpStudent.id,
        student_name: myErpStudent.full_name,
        course_id: myErpStudent.course_id,
        course_name: 'SAP FICO',
        fee_account_id: myErpFee.fee_account_id || myErpFee.id,
        payment_mode: 'UPI',
        amount: 15000,
        status: 'Success',
        collected_by: myErpCounsellor.id,
        created_at: '2026-12-01T00:00:00Z',
        our_bank_profile_id: 'bank-charitha-myerp',
        our_bank_name: 'HDFC Bank',
        our_bank_account_name: 'Katari Charitha',
        our_bank_account_id: '5010099111140',
      },
      {
        id: 'pay-xml-2',
        receipt_number: cashJson.payment.receipt_number || 'CASH-1',
        payment_date: '2026-12-01',
        student_id: myErpStudent.id,
        student_name: myErpStudent.full_name,
        course_id: myErpStudent.course_id,
        course_name: 'SAP FICO',
        fee_account_id: myErpFee.fee_account_id || myErpFee.id,
        payment_mode: 'Cash',
        amount: 2000,
        status: 'Pending',
        collected_by: myErpCounsellor.id,
        created_at: '2026-12-01T00:00:00Z',
      },
    ]);
    expect(xml).toContain('Bank Details');
    expect(xml).toContain('Katari Charitha — HDFC Bank — XXXX1140');
    expect(xml).toContain('Cash Counter');
    expect(xml).not.toContain('5010099111140');
  });

  it('places Bank Details dropdown immediately below Payment Mode & Date in all payment recording modals and adds Bank Details filter on Accounts Payments', () => {
    const paymentsPage = fs.readFileSync(path.join(process.cwd(), 'app/(dashboard)/accounts/payments/page.tsx'), 'utf8');
    const approvalsPage = fs.readFileSync(path.join(process.cwd(), 'app/(dashboard)/accounts/approvals/page.tsx'), 'utf8');
    const studentProfilePage = fs.readFileSync(path.join(process.cwd(), 'app/(dashboard)/students/[id]/page.tsx'), 'utf8');
    const reportsPage = fs.readFileSync(path.join(process.cwd(), 'app/(dashboard)/accounts/reports/page.tsx'), 'utf8');

    // Payments page Modal 1: Payment Method -> Payment Date -> Bank Details -> Bank / UPI App Reference
    const modeIdx = paymentsPage.indexOf('Payment Method *');
    const dateIdx = paymentsPage.indexOf('label="Payment Date *"', modeIdx);
    const bankIdx = paymentsPage.indexOf('Bank Details {requiresReceivingBankAccount(paymentMode)', dateIdx);
    const appRefIdx = paymentsPage.indexOf('Bank / UPI App Reference', bankIdx);
    expect(modeIdx).toBeGreaterThan(-1);
    expect(dateIdx).toBeGreaterThan(modeIdx);
    expect(bankIdx).toBeGreaterThan(dateIdx);
    expect(appRefIdx).toBeGreaterThan(bankIdx);

    // Filter exists on Accounts Payments page
    expect(paymentsPage).toContain('Filter by Bank Details');
    expect(paymentsPage).toContain('All Bank Details');
    expect(paymentsPage).toContain('allowCustom={false}');

    // Student Profile Quick Record Payment modal placement
    const spModeIdx = studentProfilePage.indexOf('>Payment Mode<');
    const spDateIdx = studentProfilePage.indexOf('>Payment Date<', spModeIdx);
    const spBankIdx = studentProfilePage.indexOf('Bank Details {requiresReceivingBankAccount(payMode)', spDateIdx);
    expect(spModeIdx).toBeGreaterThan(-1);
    expect(spDateIdx).toBeGreaterThan(spModeIdx);
    expect(spBankIdx).toBeGreaterThan(spDateIdx);

    // Approvals page Modal 11 placement
    const appModeIdx = approvalsPage.indexOf('>Payment Mode<');
    const appDateIdx = approvalsPage.indexOf('>Payment Date<', appModeIdx);
    const appBankIdx = approvalsPage.indexOf('Bank Details {requiresReceivingBankAccount(recMode)', appDateIdx);
    expect(appModeIdx).toBeGreaterThan(-1);
    expect(appDateIdx).toBeGreaterThan(appModeIdx);
    expect(appBankIdx).toBeGreaterThan(appDateIdx);

    // Reports page bank-wise reconciliation section exists
    expect(reportsPage).toContain('Bank-wise Collection Reports &amp; Reconciliation');
  });
});
