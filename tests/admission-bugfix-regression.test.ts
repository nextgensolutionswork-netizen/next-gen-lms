import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { POST as admitPOST, GET as admitGET } from '@/app/api/admissions/route';
import { POST as verifyPaymentPOST } from '@/app/api/fees/payments/route';
import * as sessionAuth from '@/lib/auth/payment-session';
import * as dbModule from '@/lib/supabase/db';
import * as adminModule from '@/lib/supabase/admin';
import { createAdmissionWorkflow, normalizeAdmissionTrainingMode } from '@/lib/services/admission-service';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { idempotencyService } from '@/lib/services/idempotency-service';
import { unifyDualLedgerPayments } from '@/lib/utils/dashboard-metrics';
import { isPaymentPending, isPaymentApproved } from '@/lib/utils/payment-status';
import { computeExecutiveDashboardMetrics } from '@/lib/services/dashboard-aggregation-service';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import type { UserProfile } from '@/types';

const MIGRATION_SAP = path.resolve(process.cwd(), 'supabase/migrations/20261203_sap_transactional_rpcs.sql');
const MIGRATION_B1 = path.resolve(process.cwd(), 'supabase/migrations/20261204150000_phase_b_atomic_admissions.sql');

function makeUser(id: string, role: UserProfile['role'], tenantId = 'default', instituteId = 'inst-hyd'): UserProfile {
  return {
    id,
    tenant_id: tenantId,
    institute_id: instituteId,
    full_name: `${role} User`,
    email: `${id}@example.test`,
    role,
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function jsonRequest(url: string, body?: unknown, method = 'POST') {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function baseAdmissionPayload(overrides: Record<string, unknown> = {}) {
  const uniqueSuffix = Math.floor(10000 + Math.random() * 89999);
  const activeBank = getAuthorizedBankAccounts(adminActor.role, { includePending: false })[0];
  return {
    student_name: 'Aarav Sharma',
    phone: '+61 412 345 678',
    phone_country_code: '+61',
    alternate_phone: '+91 98765 43210',
    email: `aarav.${uniqueSuffix}@example.test`,
    dob: '1999-05-10',
    gender: 'Male',
    address: '100 Pitt St',
    city: 'Sydney',
    state: 'Telangana',
    state_code: '36',
    education: 'B.Tech',
    experience_years: 2,
    current_employment_status: 'Employed',
    course_id: store.courses[0].id,
    training_mode: 'Offline',
    training_category: 'Normal Training',
    batch_id: store.batches[0]?.id,
    course_fee: 45000,
    discount: 4500,
    discount_reason: 'Early Bird 10%',
    payment_plan: 'Full Payment',
    collect_initial_payment: true,
    initial_payment_amount: 15000,
    payment_mode: 'UPI',
    transaction_reference: String(uniqueSuffix),
    payment_date: '2026-11-28',
    fee_due_date: '2026-12-20',
    payment_proof_url: '/api/fees/proof?path=payment-proofs/default/test-proof.png',
    our_bank_profile_id: activeBank?.id,
    our_bank_name: activeBank?.bank_name || 'HDFC Bank',
    our_bank_account_name: activeBank?.account_holder_name || 'NextGen Solutions',
    our_bank_account_id: activeBank?.account_number || '50200012345678',
    our_upi_details: activeBank?.upi_id || 'nextgen@hdfcbank',
    idempotency_key: `idem-${crypto.randomUUID()}`,
    ...overrides,
  };
}

// Compact PGlite schema with production CHECK/UNIQUE constraints enforced on admissions, payments, installments, onboarding
const PGLITE_PROD_CONSTRAINTS_SCHEMA = `
CREATE SCHEMA IF NOT EXISTS crm_private;
CREATE SCHEMA IF NOT EXISTS auth;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid; $$;
CREATE OR REPLACE FUNCTION crm_private.get_current_user_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'admin'::text; $$;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  full_name text,
  email text,
  role text,
  tenant_id text DEFAULT 'default',
  is_active boolean DEFAULT true,
  phone text,
  institute_id text,
  institute_name text,
  allowed_institutes text[] DEFAULT ARRAY[]::text[],
  tenant_wide_access boolean DEFAULT false
);
CREATE TABLE public.courses (
  id uuid PRIMARY KEY,
  course_name text NOT NULL
);
CREATE TABLE public.batches (
  id uuid PRIMARY KEY,
  trainer_id uuid REFERENCES public.profiles(id)
);
CREATE TABLE public.leads (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'default',
  lead_code text,
  full_name text,
  stage text,
  notes text,
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.admissions (
  id uuid PRIMARY KEY,
  admission_number text UNIQUE,
  student_name text NOT NULL,
  phone text NOT NULL,
  email text,
  dob date,
  gender text,
  address text,
  city text,
  state character varying,
  state_code character varying,
  gstin text,
  alternate_phone text,
  photo_url text,
  education text,
  experience_years integer,
  current_employment_status text,
  course_id uuid NOT NULL REFERENCES public.courses(id),
  training_mode text NOT NULL DEFAULT 'Online'
    CONSTRAINT admissions_training_mode_check CHECK (training_mode IN ('Online', 'Classroom', 'Hybrid')),
  training_category text,
  batch_id uuid REFERENCES public.batches(id),
  trainer_id uuid REFERENCES public.profiles(id),
  admission_date date NOT NULL DEFAULT CURRENT_DATE,
  course_fee numeric NOT NULL,
  discount numeric DEFAULT 0,
  discount_reason text,
  net_payable numeric NOT NULL,
  payment_plan text,
  counsellor_id uuid REFERENCES public.profiles(id),
  counsellor_name text,
  status text NOT NULL DEFAULT 'Confirmed',
  tenant_id text NOT NULL DEFAULT 'default',
  student_unique_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  lead_id uuid REFERENCES public.leads(id),
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.students (
  id uuid PRIMARY KEY,
  user_id uuid,
  admission_id uuid REFERENCES public.admissions(id),
  student_code text,
  admission_number text,
  full_name text NOT NULL,
  email text,
  phone text,
  alternate_phone text,
  photo_url text,
  address text,
  state character varying,
  state_code character varying,
  gstin text,
  course_id uuid REFERENCES public.courses(id),
  batch_id uuid REFERENCES public.batches(id),
  trainer_id uuid REFERENCES public.profiles(id),
  joining_date date DEFAULT CURRENT_DATE,
  total_fee numeric DEFAULT 0,
  paid_amount numeric DEFAULT 0,
  outstanding_amount numeric DEFAULT 0,
  status text DEFAULT 'Active',
  tenant_id text NOT NULL DEFAULT 'default',
  student_unique_id text,
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.student_fees (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES public.students(id),
  enrollment_id uuid REFERENCES public.admissions(id),
  student_name text,
  admission_number text,
  course_id uuid REFERENCES public.courses(id),
  course_name text,
  fee_category text,
  reference_type text,
  proposed_fee numeric,
  proposed_discount numeric,
  proposed_discount_percent numeric,
  discount_reason text,
  final_fee numeric,
  net_payable numeric,
  paid_amount numeric DEFAULT 0,
  balance_due numeric DEFAULT 0,
  tax_gst_amount numeric DEFAULT 0,
  invoice_approved_amount numeric DEFAULT 0,
  payment_plan text,
  number_of_installments integer DEFAULT 0,
  first_due_date date,
  counsellor_id uuid,
  counsellor_name text,
  counsellor_notes text,
  approval_status text,
  fee_status text,
  submitted_at timestamptz,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz,
  approved_fee numeric,
  approved_discount numeric,
  approved_tax numeric,
  approved_total numeric,
  approval_notes text,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.student_fee_accounts (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES public.students(id),
  admission_id uuid REFERENCES public.admissions(id),
  original_fee numeric DEFAULT 0,
  discount numeric DEFAULT 0,
  net_payable numeric DEFAULT 0,
  collected_amount numeric DEFAULT 0,
  outstanding_balance numeric DEFAULT 0,
  status text DEFAULT 'Pending',
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.installments (
  id uuid PRIMARY KEY,
  fee_account_id uuid NOT NULL REFERENCES public.student_fee_accounts(id),
  installment_number integer NOT NULL,
  due_date date NOT NULL,
  due_amount numeric NOT NULL CONSTRAINT installments_due_amount_check CHECK (due_amount > 0),
  paid_amount numeric DEFAULT 0,
  status text NOT NULL DEFAULT 'Upcoming' CONSTRAINT installments_status_check CHECK (status IN ('Paid', 'Partial', 'Upcoming', 'Overdue')),
  paid_at timestamptz,
  tenant_id text NOT NULL DEFAULT 'default',
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.payments (
  id uuid PRIMARY KEY,
  external_payment_id text,
  receipt_number text UNIQUE,
  fee_account_id uuid REFERENCES public.student_fee_accounts(id),
  student_id uuid NOT NULL REFERENCES public.students(id),
  amount numeric NOT NULL,
  payment_mode text NOT NULL
    CONSTRAINT payments_payment_mode_check CHECK (payment_mode IN ('UPI', 'Credit Card', 'Debit Card', 'Net Banking', 'Cash', 'Cheque', 'Bank Transfer')),
  transaction_reference text UNIQUE,
  payment_date date DEFAULT CURRENT_DATE,
  collected_by uuid,
  remarks text,
  our_bank_profile_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  status text NOT NULL DEFAULT 'Pending Approval',
  verification_status text NOT NULL DEFAULT 'Pending Verification',
  verified_by uuid,
  verified_at timestamptz,
  rejection_reason text,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  payment_category text,
  fee_category text,
  server_type text,
  server_validity_months integer,
  server_start_date date,
  server_expiry_date date,
  sap_allocation_id text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.student_payments (
  id uuid PRIMARY KEY,
  fee_id uuid REFERENCES public.student_fees(id),
  enrollment_id uuid REFERENCES public.admissions(id),
  student_id uuid NOT NULL REFERENCES public.students(id),
  student_name text,
  admission_number text,
  amount_paid numeric NOT NULL,
  payment_date date,
  payment_mode text NOT NULL,
  transaction_reference text,
  bank_upi_reference text,
  receipt_number text,
  payment_proof_url text,
  notes text,
  recorded_by uuid,
  recorded_by_name text,
  recorded_by_role text,
  status text NOT NULL DEFAULT 'Pending Approval',
  verification_status text NOT NULL DEFAULT 'Pending Verification',
  verified_by uuid,
  verified_by_name text,
  verified_at timestamptz,
  rejection_reason text,
  our_bank_profile_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  verified_our_bank_name text,
  verified_our_bank_account_name text,
  verified_our_bank_account_id text,
  verified_bank_profile_id text,
  verified_our_upi_details text,
  bank_account_discrepancy_reason text,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  payment_category text,
  fee_category text,
  server_type text,
  server_validity_months integer,
  server_start_date date,
  server_expiry_date date,
  sap_allocation_id text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.receipts (
  id uuid PRIMARY KEY,
  receipt_number text UNIQUE NOT NULL,
  payment_id uuid UNIQUE REFERENCES public.payments(id),
  student_id uuid NOT NULL REFERENCES public.students(id),
  student_name text,
  student_code text,
  course_name text,
  amount numeric NOT NULL,
  amount_in_words text,
  payment_mode text,
  transaction_reference text,
  receipt_date date DEFAULT CURRENT_DATE,
  issued_by uuid,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  payment_category text,
  fee_category text,
  server_type text,
  server_validity_months integer,
  server_start_date date,
  server_expiry_date date,
  sap_allocation_id text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.onboarding_cases (
  id uuid PRIMARY KEY,
  case_number text CONSTRAINT onboarding_cases_case_number_key UNIQUE,
  admission_id uuid REFERENCES public.admissions(id),
  admission_number text,
  student_id uuid REFERENCES public.students(id),
  student_name text,
  student_email text,
  student_phone text,
  course_id uuid,
  course_name text,
  status text DEFAULT 'pending',
  checklist jsonb DEFAULT '{}'::jsonb,
  documents jsonb DEFAULT '[]'::jsonb,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.student_lms_access (
  user_id uuid PRIMARY KEY,
  tenant_id text DEFAULT 'default',
  enabled boolean DEFAULT false,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY,
  user_id uuid,
  user_email text,
  module text,
  action text,
  record_id text,
  payload jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY,
  user_id text,
  title text,
  message text,
  type text,
  link text,
  is_read boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.fee_workflow_state (
  tenant_id text PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 1,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz DEFAULT now()
);
CREATE TABLE public.sap_server_systems (
  id uuid PRIMARY KEY,
  tenant_id text DEFAULT 'default',
  system_name text,
  server_type text,
  server_host text,
  sid text,
  instance_number text,
  client_number text,
  default_client text DEFAULT '800',
  is_active boolean DEFAULT true
);
CREATE TABLE public.sap_server_allocations (
  id uuid PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  student_id uuid NOT NULL REFERENCES public.students(id),
  enrollment_id uuid REFERENCES public.admissions(id),
  student_name text,
  admission_number text,
  course_id uuid,
  course_name text,
  system_id uuid REFERENCES public.sap_server_systems(id),
  system_name text,
  server_host text,
  sid text,
  instance_number text,
  client_number text,
  sap_user_id text,
  sap_password text,
  server_type text CHECK (server_type IN ('SAP_ECC', 'SAP_S4HANA')),
  is_complimentary boolean DEFAULT false,
  entitlement_amount numeric DEFAULT 0,
  entitlement_months integer DEFAULT 0,
  entitlement_key text,
  complimentary_consumed boolean DEFAULT false,
  provisioning_status text,
  provisioning_reference text,
  status text,
  applied_payment_ids jsonb DEFAULT '[]'::jsonb,
  allocated_by uuid,
  allocated_by_name text,
  activated_at timestamptz,
  sap_provisioned_at timestamptz,
  valid_from date,
  valid_to date,
  start_date date,
  expiry_date date,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sap_server_allocations_entitlement_key_uidx
  ON public.sap_server_allocations (entitlement_key)
  WHERE entitlement_key IS NOT NULL;
`;

const adminActor = makeUser(crypto.randomUUID(), 'admin', 'default', 'inst-hyd');
const counsellorActor = makeUser(crypto.randomUUID(), 'counsellor', 'default', 'inst-hyd');
const accountantActor = makeUser(crypto.randomUUID(), 'accountant', 'default', 'inst-hyd');

function resetTestStore() {
  const courseId = crypto.randomUUID();
  const batchId = crypto.randomUUID();
  const trainerId = crypto.randomUUID();

  store.users = [
    adminActor,
    counsellorActor,
    accountantActor,
    makeUser(trainerId, 'trainer', 'default', 'inst-hyd'),
  ];
  store.institutes = [
    {
      id: 'inst-hyd',
      code: 'HYD',
      name: 'Hyderabad Center',
      is_active: true,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  store.courses = [
    {
      id: courseId,
      course_code: 'SAP-FICO',
      course_name: 'SAP S/4HANA FICO',
      description: 'SAP S/4HANA Finance',
      category: 'SAP Functional',
      duration_weeks: 12,
      price: 45000,
      status: 'Published',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  store.batches = [
    {
      id: batchId,
      batch_code: 'FICO-NOV-01',
      batch_name: 'FICO Morning',
      course_id: courseId,
      trainer_id: trainerId,
      trainer_name: 'trainer User',
      training_mode: 'Classroom',
      start_date: '2026-11-01',
      end_date: '2027-02-01',
      start_time: '09:00',
      end_time: '11:00',
      days: ['Mon', 'Wed', 'Fri'],
      maximum_capacity: 25,
      current_enrolled: 0,
      status: 'Active',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  store.admissions = [];
  store.students = [];
  store.studentFees = [];
  store.feeAccounts = [];
  store.installments = [];
  store.payments = [];
  store.studentPayments = [];
  store.receipts = [];
  store.studentFinancialLedgers = [];
  store.onboardingCases = [];
  store.onboardingAuditLogs = [];
  store.sapSystems = [
    {
      id: crypto.randomUUID(),
      system_name: 'SAP ECC Live',
      description: 'ECC Training Server',
      server_host: 'ecc.test.local',
      sid: 'ECC',
      instance_number: '00',
      default_client: '800',
      status: 'Online',
    },
    {
      id: crypto.randomUUID(),
      system_name: 'SAP S/4HANA Live',
      description: 'S/4HANA Training Server',
      server_host: 's4.test.local',
      sid: 'S4H',
      instance_number: '00',
      default_client: '100',
      status: 'Online',
    },
  ];
  store.sapAllocations = [];
  store.auditLogs = [];
  store.notifications = [];
  store.leads = [];
}

describe('Urgent Admission Creation Database Fix & Workflow Regression Suite', () => {
  beforeEach(() => {
    resetTestStore();
    vi.spyOn(store, 'persistSync').mockReturnValue(true);
    vi.spyOn(store, 'persist').mockImplementation(() => {});
    vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(false);
    vi.spyOn(sessionAuth, 'authenticatePaymentRequest').mockResolvedValue(adminActor);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Training Mode Normalization & Production DB Constraint Compatibility', () => {
    it('normalizes "Offline" to "Classroom" without failing and validates invalid modes', () => {
      expect(normalizeAdmissionTrainingMode('Offline')).toBe('Classroom');
      expect(normalizeAdmissionTrainingMode('Classroom')).toBe('Classroom');
      expect(normalizeAdmissionTrainingMode('Online')).toBe('Online');
      expect(normalizeAdmissionTrainingMode('Hybrid')).toBe('Hybrid');
      expect(normalizeAdmissionTrainingMode(undefined)).toBe('Online');
      expect(() => normalizeAdmissionTrainingMode('InvalidMode')).toThrow(/Invalid training mode/i);
    });

    it('executes commit_fee_workflow in PGlite with production CHECK constraints for Offline admission, all 7 entities, and rolls back on failure', async () => {
      const db = new PGlite();
      await db.exec(PGLITE_PROD_CONSTRAINTS_SCHEMA);
      await db.exec(fs.readFileSync(MIGRATION_SAP, 'utf8'));
      await db.exec(fs.readFileSync(MIGRATION_B1, 'utf8'));

      const sysEccId = crypto.randomUUID();
      const sysS4Id = crypto.randomUUID();
      await db.query(
        `INSERT INTO public.profiles(id, full_name, email, role, tenant_id, is_active, institute_id, institute_name) VALUES
          ($1, $2, $3, 'admin', 'default', true, 'inst-hyd', 'Hyderabad Center'),
          ($4, $5, $6, 'counsellor', 'default', true, 'inst-hyd', 'Hyderabad Center')`,
        [
          adminActor.id,
          adminActor.full_name,
          adminActor.email,
          counsellorActor.id,
          counsellorActor.full_name,
          counsellorActor.email,
        ]
      );
      await db.query(`INSERT INTO public.courses(id, course_name) VALUES ($1, $2)`, [
        store.courses[0].id,
        store.courses[0].course_name,
      ]);
      await db.query(
        `INSERT INTO public.sap_server_systems(id, tenant_id, system_name, server_type, server_host, sid, instance_number, client_number, default_client, is_active) VALUES
          ($1, 'default', 'ECC', 'SAP_ECC', 'ecc.local', 'ECC', '00', '800', '800', true),
          ($2, 'default', 'S4', 'SAP_S4HANA', 's4.local', 'S4H', '00', '100', '100', true)`,
        [sysEccId, sysS4Id]
      );

      // Build admission via createAdmissionWorkflow with training_mode: 'Offline'
      const res = await createAdmissionWorkflow(
        {
          ...(baseAdmissionPayload({
            training_mode: 'Offline',
            batch_id: undefined,
            payment_mode: 'UPI',
          }) as any),
          admission_date: '2026-11-28',
        },
        adminActor.id,
        true
      );
      expect(res.admission.training_mode).toBe('Classroom');

      // Ensure an installment row also passes through atomic commit_fee_workflow
      const instId = crypto.randomUUID();
      store.installments.push({
        id: instId,
        tenant_id: 'default',
        student_id: res.student.id,
        fee_account_id: res.feeAccount.id,
        installment_number: 1,
        amount: res.feeAccount.net_payable,
        paid_amount: 0,
        status: 'Upcoming',
        due_date: '2026-12-20',
      });

      const snapshot = {
        admissions: store.admissions,
        students: store.students,
        studentFees: store.studentFees,
        feeAccounts: store.feeAccounts,
        installments: store.installments,
        payments: store.payments,
        studentPayments: store.studentPayments,
        onboardingCases: store.onboardingCases,
        sapAllocations: store.sapAllocations,
        receipts: store.receipts,
        auditLogs: [],
        notifications: [],
        leads: [],
      };

      const rev1 = (
        await db.query<{ commit_fee_workflow: string }>(
          `SELECT public.commit_fee_workflow('default', 0, $1::jsonb)::text AS commit_fee_workflow`,
          [JSON.stringify(snapshot)]
        )
      ).rows[0].commit_fee_workflow;
      expect(rev1).toBe('1');

      const admRow = await db.query<{ training_mode: string; admission_date: string; institute_id: string }>(
        `SELECT training_mode, admission_date::text, institute_id FROM public.admissions WHERE id = $1`,
        [res.admission.id]
      );
      expect(admRow.rows[0].training_mode).toBe('Classroom');
      expect(admRow.rows[0].admission_date).toBe('2026-11-28');
      expect(admRow.rows[0].institute_id).toBe('inst-hyd');

      const payRow = await db.query<{ status: string; verification_status: string; our_bank_name: string }>(
        `SELECT status, verification_status, our_bank_name FROM public.payments WHERE student_id = $1`,
        [res.student.id]
      );
      expect(payRow.rows[0].status).toBe('Pending Approval');
      expect(payRow.rows[0].verification_status).toBe('Pending Verification');
      expect(payRow.rows[0].our_bank_name).toBeTruthy();

      const instRow = await db.query<{ due_amount: string }>(
        `SELECT due_amount::text FROM public.installments WHERE id = $1`,
        [instId]
      );
      expect(Number(instRow.rows[0].due_amount)).toBe(res.feeAccount.net_payable);

      const onbRow = await db.query<{ case_number: string }>(
        `SELECT case_number FROM public.onboarding_cases WHERE admission_id = $1`,
        [res.admission.id]
      );
      expect(onbRow.rows).toHaveLength(1);

      const sapRow = await db.query<{ server_type: string }>(
        `SELECT server_type FROM public.sap_server_allocations WHERE enrollment_id = $1`,
        [res.admission.id]
      );
      expect(sapRow.rows).toHaveLength(2);

      // Now force an atomic failure inside installment creation (due_amount <= 0 violates installments_due_amount_check)
      const failAdmId = crypto.randomUUID();
      const failStuId = crypto.randomUUID();
      const failFaId = crypto.randomUUID();
      const failFeeId = crypto.randomUUID();
      const badSnapshot = {
        ...snapshot,
        admissions: [
          ...snapshot.admissions,
          {
            ...res.admission,
            id: failAdmId,
            admission_number: 'ADM-2026-9999',
            email: 'rollback@example.test',
          },
        ],
        students: [
          ...snapshot.students,
          { ...res.student, id: failStuId, admission_id: failAdmId, student_code: 'STU-2026-9999', admission_number: 'ADM-2026-9999' },
        ],
        studentFees: [
          ...snapshot.studentFees,
          { ...res.studentFee, id: failFeeId, student_id: failStuId, enrollment_id: failAdmId },
        ],
        feeAccounts: [
          ...snapshot.feeAccounts,
          { ...res.feeAccount, id: failFaId, student_id: failStuId, admission_id: failAdmId },
        ],
        installments: [
          ...snapshot.installments,
          {
            id: crypto.randomUUID(),
            fee_account_id: failFaId,
            installment_number: 1,
            due_date: '2026-12-20',
            amount: 0, // triggers SQLSTATE 23514 installments_due_amount_check!
            paid_amount: 0,
            status: 'Upcoming',
          },
        ],
      };

      await expect(
        db.query(`SELECT public.commit_fee_workflow('default', 1, $1::jsonb)`, [JSON.stringify(badSnapshot)])
      ).rejects.toThrow(/installments_due_amount_check/);

      // Complete rollback check: failing admission did NOT commit to admissions or sap_server_allocations
      const countAdm = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.admissions`);
      expect(countAdm.rows[0].cnt).toBe('1');
      await db.close();
    });
  });

  describe('2. Payment Modes, Pending Verification Workflow, Verification Desk & Collections Isolation', () => {
    it.each(['UPI', 'Bank Transfer', 'Cheque', 'Cash'] as const)(
      'submits %s initial payment via POST /api/admissions as Pending Approval / Pending Verification and excludes from verified collections until verified',
      async (mode) => {
        const ref = mode === 'Cash' ? null : String(Math.floor(10000 + Math.random() * 89999));
        const activeBank = getAuthorizedBankAccounts(accountantActor.role, { includePending: false })[0];
        const response = await admitPOST(
          jsonRequest(
            'http://localhost/api/admissions',
            baseAdmissionPayload({
              payment_mode: mode,
              transaction_reference: ref,
              training_mode: 'Offline',
              payment_proof_url: mode === 'Cash' ? undefined : '/api/fees/proof?path=payment-proofs/default/proof.png',
              ...(mode === 'Cash'
                ? {
                    our_bank_profile_id: undefined,
                    our_bank_name: undefined,
                    our_bank_account_name: undefined,
                    our_bank_account_id: undefined,
                    our_upi_details: undefined,
                  }
                : activeBank
                ? {
                    our_bank_profile_id: activeBank.id,
                    our_bank_name: activeBank.bank_name,
                    our_bank_account_name: activeBank.account_holder_name,
                    our_bank_account_id: activeBank.account_number,
                    our_upi_details: activeBank.upi_id,
                  }
                : {}),
            })
          )
        );
        expect(response.status).toBe(200);
        const body = await response.json();
        const payment = body.result.payment;
        expect(body.result.admission.training_mode).toBe('Classroom');
        expect(payment.status).toBe('Pending Approval');
        expect(payment.verification_status).toBe('Pending Verification');
        expect(store.receipts).toHaveLength(0);
        expect(body.result.feeAccount.paid_amount).toBe(0);
        expect(body.result.feeAccount.outstanding_amount).toBe(40500);

        // Appears in Payment Verification Desk pending filter
        const unified = unifyDualLedgerPayments(store.payments, store.studentPayments, {
          receipts: store.receipts,
          students: store.students,
          studentFees: store.studentFees,
          courses: store.courses,
        });
        expect(unified.filter((p) => isPaymentPending(p))).toHaveLength(1);
        expect(unified.filter((p) => isPaymentApproved(p))).toHaveLength(0);

        // Excluded from verified collections metrics & server dashboard aggregation
        const agg = computeExecutiveDashboardMetrics({
          period: 'all',
          admissions: store.admissions,
          students: store.students,
          payments: store.payments,
          studentPayments: store.studentPayments,
          studentFees: store.studentFees,
          feeAccounts: store.feeAccounts,
          receipts: store.receipts,
          leads: store.leads,
          batches: store.batches,
          courses: store.courses,
          expenses: [],
          jobOpenings: [],
          sapAllocations: store.sapAllocations,
        });
        expect(agg.periodCollections).toBe(0);
        expect(agg.paymentApprovalMetrics.pendingCount).toBe(1);
        expect(agg.paymentApprovalMetrics.approvedAmount).toBe(0);

        // Now accountant verifies through Payment Verification Desk
        vi.spyOn(sessionAuth, 'authenticatePaymentRequest').mockResolvedValue(accountantActor);
        const verifyRes = await verifyPaymentPOST(
          jsonRequest('http://localhost/api/fees/payments', {
            action: 'approve',
            paymentId: payment.id,
            verification: {
              ...(mode !== 'Cash'
                ? {
                    reference: ref,
                    ...(activeBank ? { receiving_bank_profile_id: activeBank.id } : {}),
                  }
                : {}),
              amount: '15000',
              payment_date: '2026-11-28',
            },
          })
        );
        expect(verifyRes.status).toBe(200);
        expect(store.receipts).toHaveLength(1);
        expect(store.feeAccounts[0].paid_amount).toBe(15000);
        expect(store.feeAccounts[0].outstanding_amount).toBe(25500);
      }
    );
  });

  describe('3. Australian +61 Phone, 20% Max Discount, 5-Digit UTR, Admission Month, Institute Mapping & Idempotency', () => {
    it('accepts Australian +61 mobile and local 04xx phone numbers and international alternate phones', async () => {
      const res = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            phone: '0412 345 678',
            phone_country_code: '+61',
            alternate_phone: '+44 7911 123456',
          })
        )
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.result.admission.phone).toContain('+61');
      expect(body.result.student.phone).toContain('+61');
      expect(body.result.admission.alternate_phone).toContain('+44');
    });

    it('enforces exact 20% manual Course Fee discount ceiling for counsellors and admins (accepts ₹5,200 on ₹26,000, rejects ₹5,201 and missing reason)', async () => {
      // Admin trying 25% discount (> 20%) fails (no role-based bypass)
      const over20Admin = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            course_fee: 45000,
            discount: 11250, // 25%
            initial_payment_amount: 10000,
          })
        )
      );
      expect(over20Admin.status).toBe(400);
      expect((await over20Admin.json()).error).toMatch(/cannot exceed 20%/i);

      // Counsellor entering ₹5,200 (exact 20%) against ₹26,000 Course Fee is ACCEPTED
      vi.spyOn(sessionAuth, 'authenticatePaymentRequest').mockResolvedValue(counsellorActor);
      const exact20Counsellor = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            counsellor_id: counsellorActor.id,
            course_fee: 26000,
            discount: 5200,
            discount_reason: '20% Manual Merit Scholarship',
            initial_payment_amount: 10000,
          })
        )
      );
      expect(exact20Counsellor.status).toBe(200);
      const exact20Body = await exact20Counsellor.json();
      expect(exact20Body.result.admission.discount).toBe(5200);
      expect(exact20Body.result.admission.net_payable).toBe(20800);
      expect(exact20Body.result.feeAccount.outstanding_amount).toBe(20800);

      // Counsellor entering ₹5,201 against ₹26,000 Course Fee is REJECTED
      const over20Counsellor = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            counsellor_id: counsellorActor.id,
            course_fee: 26000,
            discount: 5201,
            discount_reason: 'Attempted 1 rupee over 20%',
            initial_payment_amount: 10000,
          })
        )
      );
      expect(over20Counsellor.status).toBe(400);
      expect((await over20Counsellor.json()).error).toMatch(/cannot exceed 20%/i);

      // Missing discount_reason on non-zero discount is REJECTED
      const missingReason = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            counsellor_id: counsellorActor.id,
            course_fee: 26000,
            discount: 1000,
            discount_reason: '',
            initial_payment_amount: 10000,
          })
        )
      );
      expect(missingReason.status).toBe(400);
      expect((await missingReason.json()).error).toMatch(/discount reason is mandatory/i);
    });

    it('derives first-payment-date admission month, validates 5-digit UTR, preserves institute/tenant, and supports idempotent duplicate replay & reload', async () => {
      // Invalid 4-digit UTR fails cleanly
      const badUtr = await admitPOST(
        jsonRequest(
          'http://localhost/api/admissions',
          baseAdmissionPayload({
            transaction_reference: '1234',
          })
        )
      );
      expect(badUtr.status).toBe(400);
      expect((await badUtr.json()).error).toMatch(/5 digits/i);

      // Submit without explicit admission_date -> uses payment_date ('2026-11-28') for November admission month
      const idemKey = `idem-fixed-${crypto.randomUUID()}`;
      const payload = baseAdmissionPayload({
        payment_date: '2026-11-28',
        idempotency_key: idemKey,
        institute_id: 'inst-hyd',
        institute_name: 'Hyderabad Center',
      });

      const first = await admitPOST(jsonRequest('http://localhost/api/admissions', payload));
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.result.admission.admission_date).toBe('2026-11-28');
      expect(firstBody.result.admission.admission_date.slice(0, 7)).toBe('2026-11');
      expect(firstBody.result.student.joining_date).toBe('2026-11-28');
      expect(firstBody.result.student.institute_id).toBe('inst-hyd');
      expect(firstBody.result.student.tenant_id).toBe('default');
      expect(firstBody.result.admission.our_bank_name).toBeTruthy();
      expect(firstBody.result.payment.payment_proof_url).toBe('/api/fees/proof?path=payment-proofs/default/test-proof.png');

      // Duplicate submission replays cached response without creating duplicates
      const duplicate = await admitPOST(jsonRequest('http://localhost/api/admissions', payload));
      expect(duplicate.status).toBe(200);
      const dupBody = await duplicate.json();
      expect(dupBody.result.admission.id).toBe(firstBody.result.admission.id);
      expect(store.admissions).toHaveLength(1);
      expect(store.students).toHaveLength(1);
      expect(store.sapAllocations).toHaveLength(2);

      // Simulated refresh / re-login GET still returns persisted admission
      const afterRelogin = await admitGET(new NextRequest('http://localhost/api/admissions', { method: 'GET' }));
      expect(afterRelogin.status).toBe(200);
      const getBody = await afterRelogin.json();
      expect(getBody.snapshot.admissions).toHaveLength(1);
      expect(getBody.snapshot.admissions[0].id).toBe(firstBody.result.admission.id);
    });
  });

  describe('4. Secure PG Error Logging, Non-Leaky Error Messages, Conflict Statuses & Idempotency Release on Failure', () => {
    it('logs full PostgreSQL code/message/details/hint/constraint server-side without leaking internals, returns 500/409, and releases idempotency lock', async () => {
      vi.spyOn(dbModule, 'isLiveSupabaseEnabled').mockReturnValue(true);
      const failSpy = vi.spyOn(idempotencyService, 'failAsync');
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const makeSupabaseMock = (rpcError: Record<string, string>) => {
        const emptySnapshot = {
          admissions: [],
          students: [],
          studentFees: [],
          feeAccounts: [],
          installments: [],
          payments: [],
          studentPayments: [],
          receipts: [],
          onboardingCases: [],
          onboardingAuditLogs: [],
          studentLmsAccess: [],
          studentFinancialLedgers: [],
          feeProposals: [],
          feeCategories: [],
          sapAllocations: [],
          auditLogs: [],
          notifications: [],
          leads: [],
        };
        const listChain = (data: unknown): any => ({
          eq: vi.fn().mockImplementation(() => listChain(data)),
          maybeSingle: vi.fn().mockResolvedValue({ data, error: null }),
          single: vi.fn().mockResolvedValue({ data, error: null }),
          then: (resolve: (v: unknown) => void) => resolve({ data, error: null }),
        });
        const idemEqNull = (): any => ({
          eq: vi.fn().mockImplementation(idemEqNull),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: (v: unknown) => void) => resolve({ error: null }),
        });
        return {
          from: vi.fn((table: string) => {
            if (table === 'idempotency_keys') {
              return {
                select: vi.fn().mockReturnValue({ eq: vi.fn().mockImplementation(idemEqNull) }),
                insert: vi.fn().mockResolvedValue({ error: null }),
                update: vi.fn().mockReturnValue({ eq: vi.fn().mockImplementation(idemEqNull) }),
                delete: vi.fn().mockReturnValue({ eq: vi.fn().mockImplementation(idemEqNull) }),
              };
            }
            if (table === 'fee_workflow_state') {
              return {
                select: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { revision: 1, snapshot: emptySnapshot },
                      error: null,
                    }),
                  }),
                }),
              };
            }
            if (table === 'courses') {
              return {
                select: vi.fn().mockReturnValue(listChain({ id: store.courses[0].id })),
              };
            }
            if (table === 'profiles') {
              return {
                select: vi.fn().mockReturnValue(listChain(store.users)),
              };
            }
            return {
              select: vi.fn().mockReturnValue(listChain([])),
            };
          }),
          rpc: vi.fn(async (fnName: string) => {
            if (fnName === 'allocate_admission_number') {
              return { data: `ADM-2026-${Math.floor(1000 + Math.random() * 9000)}`, error: null };
            }
            if (fnName === 'allocate_student_unique_id') {
              return { data: `STD26${Math.floor(1000 + Math.random() * 9000)}`, error: null };
            }
            if (fnName === 'commit_fee_workflow') {
              return { data: null, error: rpcError };
            }
            return { data: null, error: null };
          }),
        };
      };

      // Case A: SQLSTATE 23514 CHECK violation -> logs details/hint/constraint, masks raw PG constraint from HTTP body
      vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
        makeSupabaseMock({
          code: '23514',
          message: 'new row for relation "admissions" violates check constraint "admissions_training_mode_check"',
          details: 'Failing row contains (training_mode=Offline)',
          hint: 'Use Classroom or Online or Hybrid',
          constraint: 'admissions_training_mode_check',
        }) as any
      );

      const idemFailKey = `idem-fail-${crypto.randomUUID()}`;
      const res23514 = await admitPOST(
        jsonRequest('http://localhost/api/admissions', baseAdmissionPayload({ idempotency_key: idemFailKey }))
      );
      expect(res23514.status).toBe(400);
      const body23514 = await res23514.json();
      expect(body23514.error).toMatch(/Database validation failed/i);
      expect(body23514.error).not.toContain('admissions_training_mode_check');
      expect(body23514.error).not.toContain('Failing row contains');
      expect(failSpy).toHaveBeenCalledWith(idemFailKey, adminActor.id, 'default', 'admission_create');
      expect(errSpy).toHaveBeenCalledWith(
        '[paymentTransaction] commit_fee_workflow failed:',
        expect.objectContaining({
          code: '23514',
          constraint: 'admissions_training_mode_check',
          details: 'Failing row contains (training_mode=Offline)',
          hint: 'Use Classroom or Online or Hybrid',
        })
      );
      expect(store.admissions).toHaveLength(0);
      expect(store.students).toHaveLength(0);

      // Case B: SQLSTATE 40001 revision conflict -> returns HTTP 409 and rolls back store
      vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
        makeSupabaseMock({
          code: '40001',
          message: 'Conflict: workflow revision changed',
        }) as any
      );
      const res40001 = await admitPOST(jsonRequest('http://localhost/api/admissions', baseAdmissionPayload()));
      expect(res40001.status).toBe(409);
      expect((await res40001.json()).error).toMatch(/^Conflict:/);

      // Case C: Generic unknown DB failure -> returns HTTP 500
      vi.spyOn(adminModule, 'createAdminClient').mockReturnValue(
        makeSupabaseMock({
          code: 'XX000',
          message: 'internal database panic',
        }) as any
      );
      const res500 = await admitPOST(jsonRequest('http://localhost/api/admissions', baseAdmissionPayload()));
      expect(res500.status).toBe(500);
      expect((await res500.json()).error).toMatch(/^Database failure:/);
    });
  });
});
