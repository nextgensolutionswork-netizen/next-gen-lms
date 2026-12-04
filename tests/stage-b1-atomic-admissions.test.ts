import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enteredPaymentVerification } from './payment-verification-fixture';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { workflowKeys } from '@/lib/services/payment-workflow-state';
import type { UserProfile } from '@/types';

const MIGRATION_SAP = path.join(process.cwd(), 'supabase', 'migrations', '20261203_sap_transactional_rpcs.sql');
const MIGRATION_B1 = path.join(process.cwd(), 'supabase', 'migrations', '20261204150000_phase_b_atomic_admissions.sql');

const PGLITE_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS crm_private;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  full_name text,
  role text NOT NULL,
  is_active boolean DEFAULT true,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  allowed_institutes text[] NOT NULL DEFAULT ARRAY[]::text[],
  tenant_wide_access boolean NOT NULL DEFAULT false
);

CREATE TABLE public.courses (id uuid PRIMARY KEY, course_name text NOT NULL);
CREATE TABLE public.batches (id uuid PRIMARY KEY, trainer_id uuid REFERENCES public.profiles(id));
CREATE TABLE public.leads (
  id uuid PRIMARY KEY,
  full_name text NOT NULL DEFAULT 'Lead',
  stage text NOT NULL DEFAULT 'New',
  notes text,
  tenant_id text NOT NULL DEFAULT 'default',
  created_by uuid,
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.admissions (
  id uuid PRIMARY KEY,
  admission_number text UNIQUE NOT NULL,
  student_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  dob date NOT NULL DEFAULT CURRENT_DATE,
  gender text NOT NULL DEFAULT 'Other',
  address text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  education text NOT NULL DEFAULT '',
  experience_years numeric DEFAULT 0,
  current_employment_status text NOT NULL DEFAULT 'Student',
  course_id uuid REFERENCES public.courses(id),
  training_mode text NOT NULL DEFAULT 'Online',
  admission_date date NOT NULL DEFAULT CURRENT_DATE,
  course_fee numeric NOT NULL DEFAULT 30000,
  discount numeric DEFAULT 0,
  discount_reason text,
  net_payable numeric NOT NULL DEFAULT 30000,
  payment_plan text NOT NULL DEFAULT 'Full Payment',
  counsellor_id uuid REFERENCES public.profiles(id),
  status text NOT NULL DEFAULT 'Confirmed',
  tenant_id text NOT NULL DEFAULT 'default',
  student_unique_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  lead_id uuid,
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.students (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES public.profiles(id),
  admission_id uuid UNIQUE REFERENCES public.admissions(id) ON DELETE CASCADE,
  student_code text UNIQUE NOT NULL,
  admission_number text,
  full_name text NOT NULL,
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  course_id uuid REFERENCES public.courses(id),
  batch_id uuid REFERENCES public.batches(id),
  total_fee numeric NOT NULL DEFAULT 30000,
  paid_amount numeric NOT NULL DEFAULT 0,
  outstanding_amount numeric NOT NULL DEFAULT 30000,
  status text NOT NULL DEFAULT 'Active',
  tenant_id text NOT NULL DEFAULT 'default',
  student_unique_id text,
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.student_fee_accounts (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  admission_id uuid NOT NULL REFERENCES public.admissions(id) ON DELETE CASCADE,
  original_fee numeric NOT NULL DEFAULT 30000,
  discount numeric NOT NULL DEFAULT 0,
  net_payable numeric NOT NULL DEFAULT 30000,
  collected_amount numeric NOT NULL DEFAULT 0,
  outstanding_balance numeric NOT NULL DEFAULT 30000,
  status text NOT NULL DEFAULT 'Pending',
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.installments (
  id uuid PRIMARY KEY,
  fee_account_id uuid NOT NULL REFERENCES public.student_fee_accounts(id) ON DELETE CASCADE,
  installment_number integer NOT NULL,
  due_date date NOT NULL,
  due_amount numeric NOT NULL,
  paid_amount numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Upcoming',
  paid_at timestamptz,
  tenant_id text NOT NULL DEFAULT 'default'
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY,
  external_payment_id text,
  receipt_number text UNIQUE NOT NULL,
  fee_account_id uuid NOT NULL REFERENCES public.student_fee_accounts(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  amount numeric NOT NULL,
  payment_mode text NOT NULL DEFAULT 'UPI',
  transaction_reference text UNIQUE,
  payment_date date NOT NULL DEFAULT CURRENT_DATE,
  collected_by uuid REFERENCES public.profiles(id),
  remarks text,
  our_bank_profile_id text,
  our_bank_name text,
  our_bank_account_name text,
  our_bank_account_id text,
  our_upi_details text,
  status text NOT NULL DEFAULT 'Pending Approval',
  verification_status text NOT NULL DEFAULT 'Pending Verification',
  verified_by uuid REFERENCES public.profiles(id),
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
  sap_allocation_id text
);

CREATE TABLE public.receipts (
  id uuid PRIMARY KEY,
  receipt_number text UNIQUE NOT NULL,
  payment_id uuid UNIQUE NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  student_name text NOT NULL,
  student_code text NOT NULL,
  course_name text NOT NULL,
  amount numeric NOT NULL,
  amount_in_words text NOT NULL,
  payment_mode text NOT NULL,
  transaction_reference text,
  receipt_date date NOT NULL DEFAULT CURRENT_DATE,
  issued_by uuid NOT NULL REFERENCES public.profiles(id),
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
  created_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.onboarding_cases (
  id uuid PRIMARY KEY,
  case_number text NOT NULL,
  admission_id uuid,
  admission_number text,
  student_id uuid,
  student_name text NOT NULL,
  student_email text NOT NULL DEFAULT '',
  student_phone text NOT NULL DEFAULT '',
  course_id uuid,
  course_name text NOT NULL DEFAULT 'Course',
  status text NOT NULL DEFAULT 'in_progress',
  checklist jsonb DEFAULT '{}'::jsonb,
  documents jsonb DEFAULT '[]'::jsonb,
  tenant_id text NOT NULL DEFAULT 'default',
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.student_lms_access (
  user_id uuid PRIMARY KEY,
  tenant_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_email text NOT NULL,
  module text NOT NULL,
  action text NOT NULL,
  record_id text,
  payload jsonb,
  ip_address text,
  created_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.fee_workflow_state (
  tenant_id text PRIMARY KEY,
  revision bigint NOT NULL CHECK (revision > 0),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE public.sap_server_systems (
  id uuid PRIMARY KEY,
  system_name text NOT NULL,
  sid text NOT NULL,
  instance_number text NOT NULL DEFAULT '00',
  server_host text NOT NULL,
  sap_router text,
  default_client text NOT NULL DEFAULT '800',
  description text,
  status text NOT NULL DEFAULT 'Online',
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.sap_server_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  enrollment_id uuid REFERENCES public.admissions(id) ON DELETE CASCADE,
  student_name text NOT NULL,
  admission_number text NOT NULL,
  course_id uuid REFERENCES public.courses(id),
  course_name text NOT NULL,
  system_id uuid NOT NULL REFERENCES public.sap_server_systems(id),
  system_name text NOT NULL,
  server_host text NOT NULL,
  sid text NOT NULL,
  instance_number text NOT NULL DEFAULT '00',
  client_number text NOT NULL DEFAULT '800',
  sap_user_id text NOT NULL DEFAULT 'PENDING',
  sap_password text NOT NULL DEFAULT '',
  valid_from date,
  valid_to date,
  status text NOT NULL DEFAULT 'Pending Allocation',
  allocated_by uuid REFERENCES public.profiles(id),
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  server_type text CHECK (server_type IN ('SAP_ECC', 'SAP_S4HANA')),
  is_complimentary boolean NOT NULL DEFAULT false,
  entitlement_amount numeric NOT NULL DEFAULT 0,
  entitlement_months integer NOT NULL DEFAULT 1,
  entitlement_key text,
  complimentary_consumed boolean NOT NULL DEFAULT false,
  provisioning_status text NOT NULL DEFAULT 'pending',
  activated_at timestamptz,
  sap_provisioned_at timestamptz,
  provisioning_reference text,
  applied_payment_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE UNIQUE INDEX sap_server_allocations_entitlement_key_uidx
  ON public.sap_server_allocations (entitlement_key) WHERE entitlement_key IS NOT NULL;

CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.role FROM public.profiles p WHERE p.id = auth.uid() AND COALESCE(p.is_active, false) = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION crm_private.get_current_user_tenant_id()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.tenant_id FROM public.profiles p WHERE p.id = auth.uid() AND COALESCE(p.is_active, false) = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_sap_allocations_safe()
RETURNS SETOF public.sap_server_allocations
LANGUAGE sql STABLE SECURITY INVOKER AS $$ SELECT * FROM public.sap_server_allocations; $$;
`;

describe('Stage B1 — Admissions Atomicity & Complimentary SAP Persistence (AUD-010)', () => {
  let snapshotRestore: Record<string, any> = {};

  beforeEach(() => {
    snapshotRestore = {
      ...Object.fromEntries(workflowKeys.map((k) => [k, structuredClone((store as any)[k])])),
      sapAllocations: structuredClone(store.sapAllocations || []),
      batches: structuredClone(store.batches || []),
    };
  });

  afterEach(() => {
    Object.assign(store, snapshotRestore);
  });

  it('creates Admission, Student, Unique Codes, Fee Account, Payment, Onboarding Case & Complimentary ECC (3m) + S/4HANA (1m) SAP Allocations together and rejects duplicates', async () => {
    const admin = store.users.find((u) => u.role === 'super_admin' || u.role === 'admin')!;
    const counsellor = store.users.find((u) => u.role === 'counsellor' && u.is_active)!;
    const course = store.courses[0];
    const batch = store.batches.find((b) => b.course_id === course.id)!;
    batch.maximum_capacity = Math.max(batch.maximum_capacity || 25, 25);
    batch.current_enrolled = 5;
    const initialEnrolled = batch.current_enrolled;
    const email = `stageb1.${Date.now()}@example.com`;

    const res = await paymentTransaction(admin, () =>
      createAdmissionWorkflow(
        {
          student_name: 'Rohan Kulkarni',
          phone: '+91 98111 22233',
          email,
          dob: '1998-06-15',
          gender: 'Male',
          address: 'Madhapur',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 2,
          current_employment_status: 'Employed',
          course_id: course.id,
          batch_id: batch.id,
          admission_date: '2026-12-04',
          course_fee: 45000,
          discount: 5000,
          discount_reason: 'Merit',
          payment_plan: 'Full Payment',
          counsellor_id: counsellor.id,
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
          initial_payment_amount: 15000,
          payment_mode: 'UPI',
          transaction_reference: '01234',
        },
        admin.id,
        true
      )
    );

    expect(res.admission.id).toBeTruthy();
    expect(res.student.admission_id).toBe(res.admission.id);
    expect(res.feeAccount.admission_id).toBe(res.admission.id);
    expect(res.payment?.transaction_reference).toBe('01234');
    expect(batch.current_enrolled).toBe(initialEnrolled + 1);

    const obCaseBeforeVerify = store.onboardingCases.find((c) => c.admission_id === res.admission.id);
    expect(obCaseBeforeVerify).toBeDefined();
    expect(obCaseBeforeVerify?.checklist.fee_clearance_verification.completed).toBe(false);
    expect(obCaseBeforeVerify?.institute_id).toBe('inst-myerp-hub');

    const accountant = store.users.find((u) => u.role === 'accountant' && u.is_active)!;
    feeWorkflowService.verifyPayment(res.payment!.id, accountant.id, undefined, enteredPaymentVerification(res.payment!.id));
    const obCaseAfterVerify = store.onboardingCases.find((c) => c.admission_id === res.admission.id);
    expect(obCaseAfterVerify).toBeDefined();
    expect(obCaseAfterVerify?.checklist.fee_clearance_verification.completed).toBe(true);

    const sapRows = store.sapAllocations.filter((a) => a.enrollment_id === res.admission.id);
    expect(sapRows).toHaveLength(2);
    const ecc = sapRows.find((a) => a.server_type === 'SAP_ECC');
    const s4h = sapRows.find((a) => a.server_type === 'SAP_S4HANA');
    expect(ecc?.entitlement_months).toBe(3);
    expect(ecc?.entitlement_amount).toBe(0);
    expect(s4h?.entitlement_months).toBe(1);
    expect(s4h?.entitlement_amount).toBe(0);

    // Duplicate email+course submission without idempotency replay rejects cleanly with 409
    await expect(
      createAdmissionWorkflow(
        {
          student_name: 'Rohan Kulkarni Duplicate',
          phone: '+91 98111 22234',
          email,
          dob: '1998-06-15',
          gender: 'Male',
          address: 'Madhapur',
          city: 'Hyderabad',
          education: 'B.Tech',
          experience_years: 2,
          current_employment_status: 'Employed',
          course_id: course.id,
          admission_date: '2026-12-04',
          course_fee: 45000,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: counsellor.id,
          institute_id: 'inst-myerp-hub',
        },
        admin.id,
        true
      )
    ).rejects.toThrow(/Duplicate admission/);
  });

  it('rolls back store.sapAllocations, store.onboardingCases, store.admissions, store.students & batch count cleanly when transaction aborts', async () => {
    const admin = store.users.find((u) => u.role === 'super_admin' || u.role === 'admin')!;
    const course = store.courses[0];
    const batch = store.batches.find((b) => b.course_id === course.id)!;
    batch.maximum_capacity = Math.max(batch.maximum_capacity || 25, 25);
    batch.current_enrolled = 5;
    const beforeCounts = {
      adm: store.admissions.length,
      stu: store.students.length,
      sap: store.sapAllocations.length,
      onb: store.onboardingCases.length,
      enrolled: batch.current_enrolled || 0,
    };

    await expect(
      paymentTransaction(admin, async () => {
        await createAdmissionWorkflow(
          {
            student_name: 'Rollback Candidate',
            phone: '+91 98222 33344',
            email: `rollback.${Date.now()}@example.com`,
            dob: '1999-01-01',
            gender: 'Female',
            address: 'Kukatpally',
            city: 'Hyderabad',
            education: 'MBA',
            experience_years: 1,
            current_employment_status: 'Student',
            course_id: course.id,
            batch_id: batch.id,
            admission_date: '2026-12-04',
            course_fee: 40000,
            discount: 0,
            payment_plan: 'Full Payment',
            institute_id: 'inst-myerp-hub',
          },
          admin.id,
          true
        );
        throw new Error('Simulated DB failure mid-transaction');
      })
    ).rejects.toThrow('Simulated DB failure mid-transaction');

    expect(store.admissions.length).toBe(beforeCounts.adm);
    expect(store.students.length).toBe(beforeCounts.stu);
    expect(store.sapAllocations.length).toBe(beforeCounts.sap);
    expect(store.onboardingCases.length).toBe(beforeCounts.onb);
    expect(store.batches.find((b) => b.id === batch.id)?.current_enrolled || 0).toBe(beforeCounts.enrolled);
  });

  it('commits Admission + Lead Conversion + Onboarding + Complimentary SAP Entitlements atomically in PostgreSQL and preserves them across finance commits & failed rollbacks', async () => {
    const db = new PGlite();
    await db.exec(PGLITE_SCHEMA_SQL);
    await db.exec(fs.readFileSync(MIGRATION_SAP, 'utf8'));
    await db.exec(fs.readFileSync(MIGRATION_B1, 'utf8'));

    const adminId = crypto.randomUUID();
    const courseId = crypto.randomUUID();
    const leadId = crypto.randomUUID();
    const sysEccId = crypto.randomUUID();
    const sysS4hId = crypto.randomUUID();
    const admId = crypto.randomUUID();
    const stuId = crypto.randomUUID();
    const faId = crypto.randomUUID();
    const ocId = crypto.randomUUID();

    await db.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active, tenant_id, institute_id, tenant_wide_access)
       VALUES ($1, 'admin@test.local', 'Admin User', 'admin', true, 'default', 'inst-myerp-hub', true)`,
      [adminId]
    );
    await db.query(`INSERT INTO public.courses (id, course_name) VALUES ($1, 'SAP S/4HANA Finance')`, [courseId]);
    await db.query(
      `INSERT INTO public.leads (id, full_name, stage, tenant_id, created_by) VALUES ($1, 'Lead One', 'Demo Attended', 'default', $2)`,
      [leadId, adminId]
    );
    await db.query(
      `INSERT INTO public.sap_server_systems (id, system_name, sid, instance_number, server_host, default_client)
       VALUES ($1, 'SAP ECC 6.0', 'DEV', '01', 'ecc.test.local', '100'),
              ($2, 'SAP S/4HANA 2022', 'S4H', '00', 's4h.test.local', '800')`,
      [sysEccId, sysS4hId]
    );

    // 1. Atomic sequence allocation (no collisions)
    const uid1 = (await db.query<{ allocate_student_unique_id: string }>(`SELECT public.allocate_student_unique_id('default', 2026)`)).rows[0].allocate_student_unique_id;
    const uid2 = (await db.query<{ allocate_student_unique_id: string }>(`SELECT public.allocate_student_unique_id('default', 2026)`)).rows[0].allocate_student_unique_id;
    expect(uid1).not.toBe(uid2);
    expect(uid1).toMatch(/^NGERP-2026-\d+$/);

    const snapshot = {
      admissions: [
        {
          id: admId,
          admission_number: 'ADM-2026-0101',
          student_id: stuId,
          student_unique_id: uid1,
          lead_id: leadId,
          student_name: 'PostgreSQL Student',
          phone: '+91 9876543210',
          email: 'pg.student@example.com',
          course_id: courseId,
          course_name: 'SAP S/4HANA Finance',
          admission_date: '2026-12-04',
          course_fee: 50000,
          discount: 0,
          net_payable: 50000,
          counsellor_id: adminId,
          status: 'Confirmed',
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
          tenant_id: 'default',
        },
      ],
      students: [
        {
          id: stuId,
          admission_id: admId,
          student_code: 'STU-FICO-101',
          admission_number: 'ADM-2026-0101',
          student_unique_id: uid1,
          full_name: 'PostgreSQL Student',
          email: 'pg.student@example.com',
          phone: '+91 9876543210',
          course_id: courseId,
          total_fee: 50000,
          paid_amount: 0,
          outstanding_amount: 50000,
          status: 'Active',
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
          tenant_id: 'default',
        },
      ],
      feeAccounts: [
        {
          id: faId,
          student_id: stuId,
          admission_id: admId,
          original_fee: 50000,
          discount: 0,
          net_payable: 50000,
          paid_amount: 0,
          outstanding_amount: 50000,
          status: 'Pending',
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
          tenant_id: 'default',
        },
      ],
      onboardingCases: [
        {
          id: ocId,
          case_number: 'ONB-2026-0101',
          admission_id: admId,
          admission_number: 'ADM-2026-0101',
          student_id: stuId,
          student_name: 'PostgreSQL Student',
          student_email: 'pg.student@example.com',
          student_phone: '+91 9876543210',
          course_id: courseId,
          course_name: 'SAP S/4HANA Finance',
          status: 'in_progress',
          checklist: {},
          documents: [],
          institute_id: 'inst-myerp-hub',
          institute_name: 'MyERP Hub',
        },
      ],
      studentPayments: [],
      payments: [],
      receipts: [],
      installments: [],
      auditLogs: [],
    };

    const rev1 = (
      await db.query<{ commit_fee_workflow: string }>(
        `SELECT public.commit_fee_workflow('default', 0, $1::jsonb)::text AS commit_fee_workflow`,
        [JSON.stringify(snapshot)]
      )
    ).rows[0].commit_fee_workflow;
    expect(rev1).toBe('1');

    // Verify CRM Lead atomically converted & both complimentary SAP allocations inserted
    const leadRow = await db.query<{ stage: string; notes: string }>(`SELECT stage, notes FROM public.leads WHERE id = $1`, [leadId]);
    expect(leadRow.rows[0].stage).toBe('Converted');
    expect(leadRow.rows[0].notes).toContain('ADM-2026-0101');

    const sapAllocs = await db.query<{ server_type: string; entitlement_months: number; entitlement_amount: string; institute_id: string }>(
      `SELECT server_type, entitlement_months, entitlement_amount::text, institute_id FROM public.sap_server_allocations WHERE enrollment_id = $1 ORDER BY server_type`,
      [admId]
    );
    expect(sapAllocs.rows).toHaveLength(2);
    expect(sapAllocs.rows[0]).toMatchObject({ server_type: 'SAP_ECC', entitlement_months: 3, entitlement_amount: '0', institute_id: 'inst-myerp-hub' });
    expect(sapAllocs.rows[1]).toMatchObject({ server_type: 'SAP_S4HANA', entitlement_months: 1, entitlement_amount: '0', institute_id: 'inst-myerp-hub' });

    // 2. Subsequent finance snapshot commit preserves complimentary SAP entitlements untouched
    const rev2 = (
      await db.query<{ commit_fee_workflow: string }>(
        `SELECT public.commit_fee_workflow('default', 1, $1::jsonb)::text AS commit_fee_workflow`,
        [JSON.stringify(snapshot)]
      )
    ).rows[0].commit_fee_workflow;
    expect(rev2).toBe('2');
    const sapAfter = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.sap_server_allocations WHERE enrollment_id = $1`, [admId]);
    expect(sapAfter.rows[0].cnt).toBe('2');

    // 3. Invalid lead reference rolls back entire admission atomically
    const badAdmId = crypto.randomUUID();
    const badStuId = crypto.randomUUID();
    const badFaId = crypto.randomUUID();
    const badSnapshot = {
      ...snapshot,
      admissions: [
        ...snapshot.admissions,
        {
          id: badAdmId,
          admission_number: 'ADM-2026-0102',
          student_id: badStuId,
          student_unique_id: uid2,
          lead_id: crypto.randomUUID(), // nonexistent lead
          student_name: 'Failing Student',
          phone: '+91 9000000000',
          email: 'fail@example.com',
          course_id: courseId,
          admission_date: '2026-12-04',
          course_fee: 30000,
          discount: 0,
          net_payable: 30000,
          counsellor_id: adminId,
          status: 'Confirmed',
          institute_id: 'inst-myerp-hub',
        },
      ],
      students: [
        ...snapshot.students,
        {
          id: badStuId,
          admission_id: badAdmId,
          student_code: 'STU-FICO-102',
          admission_number: 'ADM-2026-0102',
          student_unique_id: uid2,
          full_name: 'Failing Student',
          email: 'fail@example.com',
          phone: '+91 9000000000',
          course_id: courseId,
          total_fee: 30000,
          paid_amount: 0,
          outstanding_amount: 30000,
          institute_id: 'inst-myerp-hub',
        },
      ],
      feeAccounts: [
        ...snapshot.feeAccounts,
        {
          id: badFaId,
          student_id: badStuId,
          admission_id: badAdmId,
          original_fee: 30000,
          discount: 0,
          net_payable: 30000,
          paid_amount: 0,
          outstanding_amount: 30000,
          institute_id: 'inst-myerp-hub',
        },
      ],
    };

    await expect(
      db.query(`SELECT public.commit_fee_workflow('default', 2, $1::jsonb)`, [JSON.stringify(badSnapshot)])
    ).rejects.toThrow(/does not exist/);

    const postFailAdm = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.admissions`);
    const postFailSap = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.sap_server_allocations`);
    expect(postFailAdm.rows[0].cnt).toBe('1');
    expect(postFailSap.rows[0].cnt).toBe('2');

    await db.close();
  }, 30000);
});
