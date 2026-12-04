import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import {
  buildExcludedPaymentIdsForAdmissionDate,
  getEffectiveAdmissionDate,
  getEffectiveAdmissionMonth,
  summarizeAdmissionsByCounsellorAndInstitute,
  unifyDualLedgerPayments,
} from '@/lib/utils/dashboard-metrics';
import { POST as admitPOST, GET as admitGET } from '@/app/api/admissions/route';
import { GET as metricsGET } from '@/app/api/dashboard/metrics/route';
import { GET as crmSummaryGET } from '@/app/api/crm/summary/route';
import * as sessionAuth from '@/lib/auth/payment-session';
import * as dbModule from '@/lib/supabase/db';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import type { AuthorizedBankAccount, UserProfile } from '@/types';

const MIGRATION_B1 = path.resolve(
  process.cwd(),
  'supabase/migrations/20261204150000_phase_b_atomic_admissions.sql'
);

function makeUser(overrides: Partial<UserProfile> & Pick<UserProfile, 'id' | 'role'>): UserProfile {
  return {
    tenant_id: 'default',
    institute_id: 'inst-myerp-hub',
    allowed_institutes: ['inst-myerp-hub'],
    full_name: `${overrides.role} ${overrides.id}`,
    email: `${overrides.id}@example.test`,
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRequest(url: string, body?: unknown, method = body ? 'POST' : 'GET') {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('Final Stabilization — Discount Policy, First Payment Date, and Institute/Bank Ownership', () => {
  let savedUsers: UserProfile[];
  let savedAdmissions: any[];
  let savedStudents: any[];
  let savedFeeAccounts: any[];
  let savedStudentFees: any[];
  let savedStudentPayments: any[];
  let savedPayments: any[];
  let savedReceipts: any[];
  let savedStudentRefunds: any[];
  let savedBatches: any[];
  let savedInstitutes: any[];
  let savedLeads: any[];
  let savedBankAccounts: AuthorizedBankAccount[] | undefined;
  let adminUser: UserProfile;
  let counsellorUser: UserProfile;
  let accountantUser: UserProfile;
  let validBankMyErp: AuthorizedBankAccount;
  let validBankNextGen: AuthorizedBankAccount;

  beforeEach(() => {
    savedUsers = structuredClone(store.users || []);
    savedAdmissions = structuredClone(store.admissions || []);
    savedStudents = structuredClone(store.students || []);
    savedFeeAccounts = structuredClone(store.feeAccounts || []);
    savedStudentFees = structuredClone(store.studentFees || []);
    savedStudentPayments = structuredClone(store.studentPayments || []);
    savedPayments = structuredClone(store.payments || []);
    savedReceipts = structuredClone(store.receipts || []);
    savedStudentRefunds = structuredClone(store.studentRefunds || []);
    savedBatches = structuredClone(store.batches || []);
    savedInstitutes = structuredClone(store.institutes || []);
    savedLeads = structuredClone(store.leads || []);
    savedBankAccounts = structuredClone(store.settings?.authorized_bank_accounts);
    vi.spyOn(store, 'persist').mockImplementation(() => {});
    vi.spyOn(store, 'persistSync').mockReturnValue(true);

    adminUser = makeUser({
      id: 'usr-stab-admin',
      role: 'admin',
      tenant_wide_access: true,
      institute_id: 'inst-myerp-hub',
      allowed_institutes: undefined,
    });
    counsellorUser = makeUser({
      id: 'usr-stab-counsellor',
      role: 'counsellor',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
    });
    accountantUser = makeUser({
      id: 'usr-stab-accountant',
      role: 'accountant',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
    });

    validBankMyErp = {
      id: 'bank-stab-myerp',
      account_holder_name: 'MyERP Receiving Account',
      bank_name: 'HDFC Bank',
      account_number: '5010099001122',
      upi_id: 'myerp@hdfc',
      is_active: true,
      is_verified: true,
      verification_status: 'verified',
      is_archived: false,
      tenant_id: 'default',
      institute_id: 'inst-myerp-hub',
      allowed_institutes: ['inst-myerp-hub'],
    };
    validBankNextGen = {
      id: 'bank-stab-nextgen',
      account_holder_name: 'NextGen Receiving Account',
      bank_name: 'ICICI Bank',
      account_number: '002205009911',
      upi_id: 'nextgen@icici',
      is_active: true,
      is_verified: true,
      verification_status: 'verified',
      is_archived: false,
      tenant_id: 'default',
      institute_id: 'inst-nextgen',
      allowed_institutes: ['inst-nextgen'],
    };

    store.users.push(adminUser, counsellorUser, accountantUser);
    store.settings.authorized_bank_accounts = [validBankMyErp, validBankNextGen];
    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(false);
    vi.spyOn(sessionAuth, 'authenticatePaymentRequest').mockResolvedValue(counsellorUser);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.users = savedUsers;
    store.admissions = savedAdmissions;
    store.students = savedStudents;
    store.feeAccounts = savedFeeAccounts;
    store.studentFees = savedStudentFees;
    store.studentPayments = savedStudentPayments;
    store.payments = savedPayments;
    store.receipts = savedReceipts;
    store.studentRefunds = savedStudentRefunds;
    store.batches = savedBatches;
    store.institutes = savedInstitutes;
    store.leads = savedLeads;
    if (store.settings) {
      store.settings.authorized_bank_accounts = savedBankAccounts;
    }
  });

  describe('Task 1 — 20% Manual Discount Policy & DB Preservation', () => {
    it('accepts counsellor ₹5,200 discount against ₹26,000 Course Fee and rejects ₹5,201 or missing reason', async () => {
      const ok = await createAdmissionWorkflow(
        {
          student_name: 'Counsellor Max 20 Student',
          phone: '+61 412 345 678',
          phone_country_code: '+61',
          email: 'max20@example.test',
          dob: '1999-01-01',
          gender: 'Male',
          address: '10 George St',
          city: 'Sydney',
          education: 'B.Com',
          experience_years: 1,
          current_employment_status: 'Employed',
          course_id: store.courses[0].id,
          training_mode: 'Classroom',
          institute_id: 'inst-myerp-hub',
          admission_date: '2026-12-01',
          course_fee: 26000,
          discount: 5200,
          discount_reason: '20% Manual Merit Discount',
          payment_plan: 'Full Payment',
          counsellor_id: counsellorUser.id,
          collect_initial_payment: false,
          initial_payment_amount: 0,
        },
        counsellorUser.id,
        true
      );
      expect(ok.admission.discount).toBe(5200);
      expect(ok.admission.net_payable).toBe(20800);
      expect(ok.admission.discount_reason).toBe('20% Manual Merit Discount');

      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Over Max 20 Student',
            phone: '+61 412 345 679',
            phone_country_code: '+61',
            email: 'over20@example.test',
            dob: '1999-01-01',
            gender: 'Male',
            address: '10 George St',
            city: 'Sydney',
            education: 'B.Com',
            experience_years: 1,
            current_employment_status: 'Employed',
            course_id: store.courses[0].id,
            training_mode: 'Classroom',
            institute_id: 'inst-myerp-hub',
            admission_date: '2026-12-01',
            course_fee: 26000,
            discount: 5201,
            discount_reason: 'Over policy by 1 rupee',
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
            collect_initial_payment: false,
            initial_payment_amount: 0,
          },
          counsellorUser.id,
          true
        )
      ).rejects.toThrow(/cannot exceed 20%/i);

      // No admin role-based bypass above 20%
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Admin Over Max 20',
            phone: '+91 9876543219',
            email: 'adminover20@example.test',
            dob: '1999-01-01',
            gender: 'Female',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Tech',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            training_mode: 'Online',
            institute_id: 'inst-myerp-hub',
            admission_date: '2026-12-01',
            course_fee: 26000,
            discount: 5201,
            discount_reason: 'Attempted admin bypass',
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
          },
          adminUser.id,
          true
        )
      ).rejects.toThrow(/cannot exceed 20%/i);

      // Mandatory discount_reason when discount > 0
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'No Reason Student',
            phone: '+91 9876543218',
            email: 'noreason@example.test',
            dob: '1999-01-01',
            gender: 'Female',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Tech',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            training_mode: 'Online',
            institute_id: 'inst-myerp-hub',
            admission_date: '2026-12-01',
            course_fee: 26000,
            discount: 1000,
            discount_reason: '   ',
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
          },
          counsellorUser.id,
          true
        )
      ).rejects.toThrow(/Discount reason is mandatory/i);
    });

    it('never applies Course Fee discounts to Server Fees or Rejoining Fees', () => {
      const stu = store.students[0];
      expect(() =>
        feeWorkflowService.createFeeProposal(
          {
            student_id: stu.id,
            fee_category: 'Server Fee',
            reference_type: 'General',
            standard_fee: 1000,
            proposed_fee: 1000,
            discount_amount: 200,
            discount_reason: 'Attempted course discount on server',
          },
          counsellorUser.id,
          'counsellor'
        )
      ).toThrow(/Server Fees or Rejoining Fees/i);

      expect(() =>
        feeWorkflowService.createFeeProposal(
          {
            student_id: stu.id,
            fee_category: 'Rejoining Fee',
            reference_type: 'General',
            standard_fee: 5000,
            proposed_fee: 5000,
            discount_amount: 500,
            discount_reason: 'Attempted course discount on rejoining',
          },
          counsellorUser.id,
          'counsellor'
        )
      ).toThrow(/Server Fees or Rejoining Fees/i);
    });

    it('enforces 20% cap & mandatory reason via PostgreSQL trigger while preserving existing historical rows', async () => {
      const db = new PGlite();
      await db.exec(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
        END $$;
        CREATE TABLE public.admissions (
          id uuid PRIMARY KEY,
          course_fee numeric NOT NULL,
          discount numeric NOT NULL DEFAULT 0,
          discount_reason text,
          status text DEFAULT 'Confirmed',
          updated_at timestamptz DEFAULT now()
        );
        CREATE TABLE public.student_fees (
          id text PRIMARY KEY,
          fee_category text NOT NULL,
          reference_type text,
          standard_fee numeric NOT NULL DEFAULT 0,
          proposed_fee numeric NOT NULL DEFAULT 0,
          discount_amount numeric NOT NULL DEFAULT 0,
          discount_percentage numeric NOT NULL DEFAULT 0
        );
      `);

      const histId = crypto.randomUUID();
      await db.query(
        `INSERT INTO public.admissions (id, course_fee, discount, discount_reason) VALUES ($1, 30000, 5000, NULL)`,
        [histId]
      );

      // Load trigger definitions from migration file
      const migrationSql = fs.readFileSync(MIGRATION_B1, 'utf8');
      const trigStart = migrationSql.indexOf('CREATE OR REPLACE FUNCTION public.enforce_admission_discount_policy()');
      const trigEnd = migrationSql.indexOf("NOTIFY pgrst, 'reload schema';", trigStart);
      expect(trigStart).toBeGreaterThan(-1);
      await db.exec(migrationSql.slice(trigStart, trigEnd));

      // Historical row update on status preserves legacy NULL discount_reason cleanly
      await expect(
        db.query(`UPDATE public.admissions SET status = 'Completed' WHERE id = $1`, [histId])
      ).resolves.toBeTruthy();

      // New insert: 5200 on 26000 succeeds
      const okId = crypto.randomUUID();
      await expect(
        db.query(
          `INSERT INTO public.admissions (id, course_fee, discount, discount_reason) VALUES ($1, 26000, 5200, 'Approved 20%')`,
          [okId]
        )
      ).resolves.toBeTruthy();

      // New insert: 5201 on 26000 fails
      await expect(
        db.query(
          `INSERT INTO public.admissions (id, course_fee, discount, discount_reason) VALUES ($1, 26000, 5201, 'Over 20%')`,
          [crypto.randomUUID()]
        )
      ).rejects.toThrow(/cannot exceed 20%/i);

      // New insert: missing discount_reason fails
      await expect(
        db.query(
          `INSERT INTO public.admissions (id, course_fee, discount, discount_reason) VALUES ($1, 26000, 1000, NULL)`,
          [crypto.randomUUID()]
        )
      ).rejects.toThrow(/Discount reason is mandatory/i);

      // Server/Rejoining fee discount rejected in student_fees
      await expect(
        db.query(
          `INSERT INTO public.student_fees (id, fee_category, reference_type, standard_fee, proposed_fee, discount_amount)
           VALUES ('sf-srv-1', 'Server Fee', 'SAP Server', 1000, 1000, 100)`
        )
      ).rejects.toThrow(/Server Fees or Rejoining Fees/i);

      await db.close();
    });
  });

  describe('Task 3 — Earliest Valid Course Fee Payment Admission Month & Cross-Report Parity', () => {
    it('handles backdated, installment, rejected, voided/refunded, zero-payment, rejoining, and Dec-to-Jan transitions identically across Admissions, Dashboard, Counsellor & Institute Reports', async () => {
      const admBackdated = {
        id: 'adm-backdated',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        admission_number: 'ADM-2026-9001',
        student_id: 'stu-9001',
        student_name: 'Backdated Student',
        counsellor_id: counsellorUser.id,
        counsellor_name: counsellorUser.full_name,
        course_id: store.courses[0].id,
        course_fee: 40000,
        discount: 0,
        net_payable: 40000,
        admission_date: '2026-12-04',
        created_at: '2026-12-04T09:15:00.000Z',
        status: 'Confirmed' as const,
      };
      const admRejectedFirst = {
        id: 'adm-rejected-first',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        admission_number: 'ADM-2026-9002',
        student_id: 'stu-9002',
        student_name: 'Rejected Then Paid',
        counsellor_id: counsellorUser.id,
        counsellor_name: counsellorUser.full_name,
        course_id: store.courses[0].id,
        course_fee: 40000,
        discount: 0,
        net_payable: 40000,
        admission_date: '2026-11-20',
        created_at: '2026-12-04T09:15:00.000Z',
        status: 'Confirmed' as const,
      };
      const admVoidRefund = {
        id: 'adm-void-refund',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        admission_number: 'ADM-2026-9003',
        student_id: 'stu-9003',
        student_name: 'Void Refund Student',
        counsellor_id: counsellorUser.id,
        counsellor_name: counsellorUser.full_name,
        course_id: store.courses[0].id,
        course_fee: 40000,
        discount: 0,
        net_payable: 40000,
        admission_date: '2026-11-18',
        created_at: '2026-11-18T09:15:00.000Z',
        status: 'Confirmed' as const,
      };
      const admNoPayment = {
        id: 'adm-no-pay',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        admission_number: 'ADM-2026-9004',
        student_id: 'stu-9004',
        student_name: 'No Payment Student',
        counsellor_id: counsellorUser.id,
        counsellor_name: counsellorUser.full_name,
        course_id: store.courses[0].id,
        course_fee: 40000,
        discount: 0,
        net_payable: 40000,
        admission_date: '2026-12-31',
        created_at: '2026-12-31T10:00:00.000Z',
        status: 'Confirmed' as const,
      };
      const admRejoiningSecond = {
        id: 'adm-rejoin-2',
        tenant_id: 'default',
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        admission_number: 'ADM-2027-9005',
        student_id: 'stu-9001', // Same student rejoining cleanly
        student_name: 'Backdated Student',
        counsellor_id: counsellorUser.id,
        counsellor_name: counsellorUser.full_name,
        course_id: store.courses[0].id,
        course_fee: 20000,
        discount: 0,
        net_payable: 20000,
        admission_date: '2027-01-01',
        created_at: '2027-01-01T08:00:00.000Z',
        status: 'Confirmed' as const,
      };

      const testPayments: any[] = [
        // Backdated first payment (Nov) + later installment (Dec) -> Nov wins
        { id: 'p-1a', enrollment_id: 'adm-backdated', student_id: 'stu-9001', payment_category: 'COURSE_FEE', fee_category: 'Course Fee', amount_paid: 15000, payment_date: '2026-11-28', status: 'Pending Approval', verification_status: 'Pending Verification', created_at: '2026-12-04T09:20:00.000Z' },
        { id: 'p-1b', enrollment_id: 'adm-backdated', student_id: 'stu-9001', payment_category: 'COURSE_FEE', fee_category: 'Course Fee', amount_paid: 25000, payment_date: '2026-12-15', status: 'Approved', verification_status: 'Verified', created_at: '2026-12-15T09:20:00.000Z' },
        // Early server fee on Nov 10 MUST NOT affect Course Fee admission month
        { id: 'p-srv', enrollment_id: 'adm-rejoin-2', student_id: 'stu-9001', payment_category: 'SERVER_FEE', fee_category: 'Server Fee', amount_paid: 1000, payment_date: '2026-12-31', status: 'Approved', verification_status: 'Verified', created_at: '2026-12-31T10:00:00.000Z' },
        // Rejected first payment (Nov 20) ignored; valid second payment (Dec 3) wins
        { id: 'p-2a', enrollment_id: 'adm-rejected-first', student_id: 'stu-9002', payment_category: 'COURSE_FEE', amount_paid: 10000, payment_date: '2026-11-20', status: 'Rejected', verification_status: 'Rejected', created_at: '2026-11-20T09:00:00.000Z' },
        { id: 'p-2b', enrollment_id: 'adm-rejected-first', student_id: 'stu-9002', payment_category: 'COURSE_FEE', amount_paid: 10000, payment_date: '2026-12-03', status: 'Approved', verification_status: 'Verified', created_at: '2026-12-03T09:00:00.000Z' },
        // Voided + Refunded early payments ignored; Jan 1 valid payment wins
        { id: 'p-3a', enrollment_id: 'adm-void-refund', student_id: 'stu-9003', payment_category: 'COURSE_FEE', amount_paid: 10000, payment_date: '2026-11-18', status: 'Voided', verification_status: 'Pending Verification', created_at: '2026-11-18T09:00:00.000Z' },
        { id: 'p-3b', enrollment_id: 'adm-void-refund', student_id: 'stu-9003', payment_category: 'COURSE_FEE', amount_paid: 10000, payment_date: '2026-11-22', status: 'Approved', verification_status: 'Verified', created_at: '2026-11-22T09:00:00.000Z' },
        { id: 'p-3c', enrollment_id: 'adm-void-refund', student_id: 'stu-9003', payment_category: 'COURSE_FEE', amount_paid: 10000, payment_date: '2027-01-01', status: 'Approved', verification_status: 'Verified', created_at: '2027-01-01T09:00:00.000Z' },
        // Rejoining second enrollment: REJOINING_FEE on Dec 31 ignored, COURSE_FEE on Jan 02 wins
        { id: 'p-5a', enrollment_id: 'adm-rejoin-2', student_id: 'stu-9001', payment_category: 'REJOINING_FEE', fee_category: 'Rejoining Fee', amount_paid: 5000, payment_date: '2026-12-31', status: 'Approved', verification_status: 'Verified', created_at: '2026-12-31T12:00:00.000Z' },
        { id: 'p-5b', enrollment_id: 'adm-rejoin-2', student_id: 'stu-9001', payment_category: 'COURSE_FEE', amount_paid: 20000, payment_date: '2027-01-02', status: 'Pending Approval', verification_status: 'Pending Verification', created_at: '2027-01-02T12:00:00.000Z' },
      ];
      const refunds = [{ id: 'ref-1', payment_id: 'p-3b', student_id: 'stu-9003', status: 'Processed' }];
      const excluded = buildExcludedPaymentIdsForAdmissionDate(refunds, []);

      expect(getEffectiveAdmissionMonth(admBackdated, testPayments, { excludedPaymentIds: excluded })).toBe('2026-11');
      expect(admBackdated.created_at).toBe('2026-12-04T09:15:00.000Z'); // original creation timestamp preserved
      expect(getEffectiveAdmissionMonth(admRejectedFirst, testPayments, { excludedPaymentIds: excluded })).toBe('2026-12');
      expect(getEffectiveAdmissionMonth(admVoidRefund, testPayments, { excludedPaymentIds: excluded })).toBe('2027-01');
      expect(getEffectiveAdmissionMonth(admNoPayment, testPayments, { excludedPaymentIds: excluded })).toBe('2026-12');
      expect(getEffectiveAdmissionMonth(admRejoiningSecond, testPayments, { excludedPaymentIds: excluded })).toBe('2027-01');

      // Isolate store to these 5 test admissions and their matching students
      store.admissions = [admBackdated, admRejectedFirst, admVoidRefund, admNoPayment, admRejoiningSecond] as any[];
      store.students = [
        { id: 'stu-9001', tenant_id: 'default', institute_id: 'inst-myerp-hub', counsellor_id: counsellorUser.id, admission_id: 'adm-backdated', full_name: 'Backdated Student', email: 'b1@example.test', course_id: store.courses[0].id, status: 'Active' },
        { id: 'stu-9002', tenant_id: 'default', institute_id: 'inst-myerp-hub', counsellor_id: counsellorUser.id, admission_id: 'adm-rejected-first', full_name: 'Rejected Then Paid', email: 'b2@example.test', course_id: store.courses[0].id, status: 'Active' },
        { id: 'stu-9003', tenant_id: 'default', institute_id: 'inst-myerp-hub', counsellor_id: counsellorUser.id, admission_id: 'adm-void-refund', full_name: 'Void Refund Student', email: 'b3@example.test', course_id: store.courses[0].id, status: 'Active' },
        { id: 'stu-9004', tenant_id: 'default', institute_id: 'inst-myerp-hub', counsellor_id: counsellorUser.id, admission_id: 'adm-no-pay', full_name: 'No Payment Student', email: 'b4@example.test', course_id: store.courses[0].id, status: 'Active' },
      ] as any[];
      store.studentPayments = testPayments;
      store.payments = [];
      store.studentRefunds = refunds as any[];
      store.receipts = [];

      const decMetrics = computeExecutiveDashboardMetrics({
        period: 'custom',
        customRange: { startDate: '2026-12-01', endDate: '2026-12-31' },
        courses: store.courses,
        students: [],
        admissions: store.admissions,
        feeAccounts: [],
        payments: [],
        studentPayments: store.studentPayments,
        studentFees: [],
        receipts: [],
        studentRefunds: store.studentRefunds,
        expenses: [],
        leads: [],
        batches: [],
        jobOpenings: [],
      });
      // In Dec 2026: admRejectedFirst (2026-12-03) and admNoPayment (2026-12-31). Backdated moved to Nov; Void/Refund & Rejoining moved to Jan.
      expect(decMetrics.periodAdmissions.map((a) => a.id).sort()).toEqual(['adm-no-pay', 'adm-rejected-first']);
      expect(decMetrics.admissionCohorts.byInstitute[0]?.monthBreakdown).toEqual({ '2026-12': 2 });

      const janMetrics = computeExecutiveDashboardMetrics({
        period: 'custom',
        customRange: { startDate: '2027-01-01', endDate: '2027-01-31' },
        courses: store.courses,
        students: [],
        admissions: store.admissions,
        feeAccounts: [],
        payments: [],
        studentPayments: store.studentPayments,
        studentFees: [],
        receipts: [],
        studentRefunds: store.studentRefunds,
        expenses: [],
        leads: [],
        batches: [],
        jobOpenings: [],
      });
      expect(janMetrics.periodAdmissions.map((a) => a.id).sort()).toEqual(['adm-rejoin-2', 'adm-void-refund']);

      // Verify Admissions API GET, Dashboard Metrics API GET, CRM Summary API GET all match
      const admApiRes = await admitGET(makeRequest('http://localhost/api/admissions'));
      const admApiJson = await admApiRes.json();
      const apiMap = new Map(admApiJson.admissions.map((a: any) => [a.id, a.admission_month]));
      expect(apiMap.get('adm-backdated')).toBe('2026-11');
      expect(apiMap.get('adm-rejected-first')).toBe('2026-12');
      expect(apiMap.get('adm-void-refund')).toBe('2027-01');
      expect(apiMap.get('adm-no-pay')).toBe('2026-12');
      expect(apiMap.get('adm-rejoin-2')).toBe('2027-01');

      const dashRes = await metricsGET(
        makeRequest('http://localhost/api/dashboard/metrics?period=custom&start_date=2026-11-01&end_date=2026-11-30')
      );
      const dashJson = await dashRes.json();
      expect(dashJson.recentAdmissions.map((a: any) => a.id)).toEqual(['adm-backdated']);

      const crmRes = await crmSummaryGET(
        makeRequest('http://localhost/api/crm/summary?from=2026-12-01&to=2026-12-31')
      );
      const crmJson = await crmRes.json();
      const counsellorPerf = crmJson.performance.find((p: any) => p.id === counsellorUser.id);
      expect(counsellorPerf.admissionsCount).toBe(2);
      expect(counsellorPerf.admissionMonthBreakdown).toEqual({ '2026-12': 2 });
      expect(crmJson.admissionCohorts.byInstitute[0]?.admissionsCount).toBe(2);

      // Direct report helper parity
      const unified = unifyDualLedgerPayments([], store.studentPayments);
      const cohortAll = summarizeAdmissionsByCounsellorAndInstitute(store.admissions, unified, {
        excludedPaymentIds: excluded,
      });
      expect(cohortAll.byMonth).toEqual({ '2026-11': 1, '2026-12': 2, '2027-01': 2 });
      expect(getEffectiveAdmissionDate(admBackdated, unified, { excludedPaymentIds: excluded })).toBe('2026-11-28');
    });
  });

  describe('Task 4 — Institute & Bank Account Ownership Enforcement', () => {
    it('rejects ambiguous multi-institute fallback, lead/batch conflicts, cross-tenant institute, unauthorized counsellor, and cross-institute bank/payment recording', async () => {
      // 1. Ambiguous multi-institute staff omitting institute_id
      const multiInstCounsellor = makeUser({
        id: 'usr-multi-inst-c',
        role: 'counsellor',
        institute_id: 'inst-myerp-hub',
        allowed_institutes: ['inst-myerp-hub', 'inst-nextgen'],
      });
      store.users.push(multiInstCounsellor);
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Ambiguous Inst Student',
            phone: '+91 9876543211',
            email: 'ambig@example.test',
            dob: '1999-01-01',
            gender: 'Male',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Com',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            admission_date: '2026-12-01',
            course_fee: 30000,
            discount: 0,
            payment_plan: 'Full Payment',
            counsellor_id: multiInstCounsellor.id,
          },
          multiInstCounsellor.id,
          true
        )
      ).rejects.toThrow(/Ambiguous institute/i);

      // 2. Counsellor belonging to inst-myerp-hub cannot create admission in inst-nextgen
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Wrong Counsellor Inst',
            phone: '+91 9876543212',
            email: 'wronginst@example.test',
            dob: '1999-01-01',
            gender: 'Female',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Com',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            institute_id: 'inst-nextgen',
            admission_date: '2026-12-01',
            course_fee: 30000,
            discount: 0,
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
          },
          adminUser.id,
          true
        )
      ).rejects.toThrow(/counsellor is not authorized for the selected institute/i);

      // 3. Batch institute mismatch rejected
      const nextGenBatchId = `batch-nextgen-${crypto.randomUUID().slice(0, 6)}`;
      store.batches.push({
        id: nextGenBatchId,
        course_id: store.courses[0].id,
        batch_name: 'NextGen Batch Only',
        batch_code: 'NG-01',
        institute_id: 'inst-nextgen',
        maximum_capacity: 25,
        current_enrolled: 0,
        status: 'Active',
        start_date: '2026-12-10',
      } as any);
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Wrong Batch Inst',
            phone: '+91 9876543213',
            email: 'wrongbatch@example.test',
            dob: '1999-01-01',
            gender: 'Male',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Tech',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            batch_id: nextGenBatchId,
            institute_id: 'inst-myerp-hub',
            admission_date: '2026-12-01',
            course_fee: 30000,
            discount: 0,
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
          },
          counsellorUser.id,
          true
        )
      ).rejects.toThrow(/batch belongs to a different institute/i);

      // 4. Institute belonging to another tenant rejected
      (store.institutes as any).push({
        id: 'inst-other-tenant',
        name: 'Foreign Institute',
        code: 'FOREIGN',
        tenant_id: 'tenant-other',
        is_active: true,
      });
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Foreign Tenant Inst',
            phone: '+91 9876543214',
            email: 'foreigninst@example.test',
            dob: '1999-01-01',
            gender: 'Male',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Tech',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            institute_id: 'inst-other-tenant',
            admission_date: '2026-12-01',
            course_fee: 30000,
            discount: 0,
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
          },
          adminUser.id,
          true
        )
      ).rejects.toThrow(/does not belong to the authorized tenant/i);

      // 5. Cross-institute bank preset on admission rejected
      await expect(
        createAdmissionWorkflow(
          {
            student_name: 'Cross Bank Student',
            phone: '+91 9876543215',
            email: 'crossbank@example.test',
            dob: '1999-01-01',
            gender: 'Female',
            address: 'Hyderabad',
            city: 'Hyderabad',
            education: 'B.Tech',
            experience_years: 0,
            current_employment_status: 'Student',
            course_id: store.courses[0].id,
            institute_id: 'inst-myerp-hub',
            admission_date: '2026-12-01',
            course_fee: 30000,
            discount: 0,
            payment_plan: 'Full Payment',
            counsellor_id: counsellorUser.id,
            collect_initial_payment: true,
            initial_payment_amount: 10000,
            payment_mode: 'UPI',
            transaction_reference: '54321',
            our_bank_profile_id: validBankNextGen.id,
            our_bank_name: validBankNextGen.bank_name,
            our_bank_account_name: validBankNextGen.account_holder_name,
            our_bank_account_id: validBankNextGen.account_number,
          },
          counsellorUser.id,
          true
        )
      ).rejects.toThrow(/not authorized for the student's institute/i);

      // 6. Cross-institute direct payment recording in feeWorkflowService.recordPayment rejected
      const nextGenCounsellor = makeUser({
        id: 'usr-nextgen-c',
        role: 'counsellor',
        institute_id: 'inst-nextgen',
        allowed_institutes: ['inst-nextgen'],
      });
      store.users.push(nextGenCounsellor);
      const validAdm = await createAdmissionWorkflow(
        {
          student_name: 'MyERP Valid Student',
          phone: '+91 9876543216',
          email: 'myerpvalid@example.test',
          dob: '1999-01-01',
          gender: 'Male',
          address: 'Hyderabad',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 0,
          current_employment_status: 'Student',
          course_id: store.courses[0].id,
          institute_id: 'inst-myerp-hub',
          admission_date: '2026-12-01',
          course_fee: 30000,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: counsellorUser.id,
        },
        counsellorUser.id,
        true
      );
      expect(() =>
        feeWorkflowService.recordPayment(
          {
            fee_id: validAdm.studentFee!.id,
            amount_paid: 5000,
            payment_mode: 'Cash',
          },
          nextGenCounsellor.id,
          'counsellor'
        )
      ).toThrow(/Cross-institute payment recording is not permitted/i);
    });
  });
});
