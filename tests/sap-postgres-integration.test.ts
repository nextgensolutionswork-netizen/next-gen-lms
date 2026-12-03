import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const MIGRATION_PATH = path.join(process.cwd(), 'supabase', 'migrations', '20261203_sap_transactional_rpcs.sql');

const BASE_SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS crm_private;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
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

CREATE TABLE public.courses (
  id uuid PRIMARY KEY,
  course_name text NOT NULL
);

CREATE TABLE public.batches (
  id uuid PRIMARY KEY,
  trainer_id uuid REFERENCES public.profiles(id)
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
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.student_fee_accounts (
  id uuid PRIMARY KEY,
  student_id uuid UNIQUE NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  admission_id uuid UNIQUE NOT NULL REFERENCES public.admissions(id) ON DELETE CASCADE,
  original_fee numeric NOT NULL DEFAULT 30000,
  discount numeric NOT NULL DEFAULT 0,
  net_payable numeric NOT NULL DEFAULT 30000,
  collected_amount numeric NOT NULL DEFAULT 0,
  outstanding_balance numeric NOT NULL DEFAULT 30000,
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN ('Paid', 'Partial', 'Pending', 'Overdue')),
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE TABLE public.installments (
  id uuid PRIMARY KEY,
  fee_account_id uuid NOT NULL REFERENCES public.student_fee_accounts(id) ON DELETE CASCADE,
  installment_number integer NOT NULL,
  due_date date NOT NULL,
  due_amount numeric NOT NULL CHECK (due_amount > 0),
  paid_amount numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Upcoming' CHECK (status IN ('Paid', 'Partial', 'Upcoming', 'Overdue')),
  paid_at timestamptz,
  tenant_id text NOT NULL DEFAULT 'default'
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY,
  external_payment_id text UNIQUE,
  receipt_number text UNIQUE NOT NULL,
  fee_account_id uuid NOT NULL REFERENCES public.student_fee_accounts(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  amount numeric NOT NULL CHECK (amount > 0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('UPI', 'Credit Card', 'Debit Card', 'Net Banking', 'Cash', 'Cheque', 'Bank Transfer')),
  transaction_reference text UNIQUE,
  payment_date date NOT NULL DEFAULT CURRENT_DATE,
  collected_by uuid NOT NULL REFERENCES public.profiles(id),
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
  sap_allocation_id text,
  created_at timestamptz DEFAULT NOW()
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
  user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT NOW()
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
  enrollment_id uuid REFERENCES public.admissions(id) ON DELETE SET NULL,
  student_name text NOT NULL,
  admission_number text NOT NULL,
  course_id uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  course_name text NOT NULL,
  system_id uuid NOT NULL REFERENCES public.sap_server_systems(id) ON DELETE CASCADE,
  system_name text NOT NULL,
  server_host text NOT NULL,
  sid text NOT NULL,
  instance_number text NOT NULL,
  client_number text NOT NULL DEFAULT '800',
  sap_user_id text NOT NULL,
  sap_password text NOT NULL,
  server_type text,
  is_complimentary boolean DEFAULT false,
  entitlement_amount numeric DEFAULT 0,
  entitlement_months integer,
  entitlement_key text,
  complimentary_consumed boolean DEFAULT false,
  activated_at timestamptz,
  applied_payment_ids jsonb DEFAULT '[]'::jsonb,
  tenant_id text NOT NULL DEFAULT 'default',
  institute_id text,
  institute_name text,
  provisioning_status text NOT NULL DEFAULT 'pending',
  sap_provisioned_at timestamptz,
  provisioning_reference text,
  valid_from date,
  valid_to date,
  status text NOT NULL DEFAULT 'Pending Allocation',
  allocated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION crm_private.get_current_user_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.role FROM public.profiles p WHERE p.id = auth.uid() AND p.is_active IS TRUE;
$$;

GRANT USAGE ON SCHEMA crm_private TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION crm_private.get_current_user_role() TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
`;

function makeUuid(prefixHex: string, index: number): string {
  const tail = index.toString(16).padStart(12, '0');
  return `${prefixHex}-0000-4000-8000-${tail}`;
}

async function setupAuditCompatibleDb() {
  const db = new PGlite();
  await db.exec(BASE_SCHEMA_SQL);

  const supportId = makeUuid('10000000', 1);
  const accountantId = makeUuid('10000000', 2);
  const counsellorId = makeUuid('10000000', 3);
  const otherInstSupportId = makeUuid('10000000', 4);
  const courseId = makeUuid('20000000', 1);
  const sysS4hId = 'd1000000-0000-4000-a000-000000000001';
  const sysEccId = 'd1000000-0000-4000-a000-000000000002';

  await db.query(
    `INSERT INTO public.profiles (id, email, full_name, role, is_active, tenant_id, institute_id, allowed_institutes) VALUES
      ($1, 'support@myerphub.com', 'Academic Support', 'support', true, 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub']),
      ($2, 'accountant@myerphub.com', 'Chief Accountant', 'accountant', true, 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub']),
      ($3, 'counsellor@myerphub.com', 'Counsellor', 'counsellor', true, 'default', 'inst-myerp-hub', ARRAY['inst-myerp-hub']),
      ($4, 'other-support@other.com', 'Other Inst Support', 'support', true, 'default', 'inst-other', ARRAY['inst-other'])`,
    [supportId, accountantId, counsellorId, otherInstSupportId]
  );

  await db.query(`INSERT INTO public.courses (id, course_name) VALUES ($1, 'SAP S/4HANA Finance')`, [courseId]);
  await db.query(
    `INSERT INTO public.sap_server_systems (id, system_name, sid, instance_number, server_host, default_client, status) VALUES
      ($1, 'SAP S/4HANA 2022 FPS02 Enterprise Sandbox', 'S4H', '00', 's4h.lab.test', '800', 'Online'),
      ($2, 'SAP ECC 6.0 EHP8 Production Simulation', 'DEV', '01', 'ecc.lab.test', '100', 'Online')`,
    [sysS4hId, sysEccId]
  );

  const snapshotStudentPayments: any[] = [];
  const snapshotPayments: any[] = [];
  const snapshotAdmissions: any[] = [];
  const snapshotStudents: any[] = [];
  const snapshotFeeAccounts: any[] = [];

  // Seed 16 students/admissions/fee_accounts, 32 pending complimentary allocations (16 ECC + 16 S4H), and 16 pending payments
  for (let i = 1; i <= 16; i++) {
    const admId = makeUuid('30000000', i);
    const stuId = makeUuid('40000000', i);
    const faId = makeUuid('50000000', i);
    const payUuid = makeUuid('60000000', i);
    const extPayId = `spr-audit-${i}`;
    const admNum = `ADM-2026-${String(i).padStart(4, '0')}`;
    const stuCode = `STU-2026-${String(i).padStart(4, '0')}`;

    await db.query(
      `INSERT INTO public.admissions (id, admission_number, student_name, course_id, counsellor_id, status, tenant_id, institute_id, institute_name)
       VALUES ($1, $2, $3, $4, $5, 'Confirmed', 'default', 'inst-myerp-hub', 'MyERP Hub')`,
      [admId, admNum, `Student ${i}`, courseId, counsellorId]
    );
    await db.query(
      `INSERT INTO public.students (id, admission_id, student_code, admission_number, full_name, course_id, tenant_id, institute_id, institute_name)
       VALUES ($1, $2, $3, $4, $5, $6, 'default', 'inst-myerp-hub', 'MyERP Hub')`,
      [stuId, admId, stuCode, admNum, `Student ${i}`, courseId]
    );
    await db.query(
      `INSERT INTO public.student_fee_accounts (id, student_id, admission_id, tenant_id, institute_id, institute_name)
       VALUES ($1, $2, $3, 'default', 'inst-myerp-hub', 'MyERP Hub')`,
      [faId, stuId, admId]
    );

    // 16 pending payments across all 3 representations
    await db.query(
      `INSERT INTO public.payments (id, external_payment_id, receipt_number, fee_account_id, student_id, amount, payment_mode, transaction_reference, collected_by, status, verification_status, tenant_id, institute_id)
       VALUES ($1, $2, $3, $4, $5, 10000, 'UPI', $6, $7, 'Pending Approval', 'Pending Verification', 'default', 'inst-myerp-hub')`,
      [payUuid, extPayId, `PENDING-${extPayId}`, faId, stuId, `UTR${10000 + i}`, counsellorId]
    );

    snapshotStudentPayments.push({
      id: extPayId,
      fee_id: `fee-${i}`,
      enrollment_id: admId,
      student_id: stuId,
      amount_paid: 10000,
      status: 'Pending Approval',
      verification_status: 'Pending Verification',
      receipt_number: `PENDING-${extPayId}`,
      recorded_by: counsellorId,
      institute_id: 'inst-myerp-hub',
      tenant_id: 'default',
    });
    snapshotPayments.push({
      id: `pay-${extPayId}`,
      fee_account_id: faId,
      student_id: stuId,
      amount: 10000,
      status: 'Pending',
      receipt_number: `PENDING-${extPayId}`,
      tenant_id: 'default',
    });
    snapshotAdmissions.push({ id: admId, admission_number: admNum, student_name: `Student ${i}`, course_id: courseId, institute_id: 'inst-myerp-hub' });
    snapshotStudents.push({ id: stuId, admission_id: admId, student_code: stuCode, admission_number: admNum, full_name: `Student ${i}`, course_id: courseId, institute_id: 'inst-myerp-hub' });
    snapshotFeeAccounts.push({ id: faId, student_id: stuId, admission_id: admId, original_fee: 30000, net_payable: 30000, paid_amount: 0, outstanding_amount: 30000, institute_id: 'inst-myerp-hub' });

    // 16 ECC + 16 S/4HANA = 32 pending complimentary allocations
    await db.query(
      `INSERT INTO public.sap_server_allocations (
        id, student_id, enrollment_id, student_name, admission_number, course_id, course_name,
        system_id, system_name, server_host, sid, instance_number, client_number,
        sap_user_id, sap_password, server_type, is_complimentary, entitlement_amount,
        entitlement_months, entitlement_key, complimentary_consumed, provisioning_status,
        status, tenant_id, institute_id, institute_name
      ) VALUES
      ($1, $3, $4, $5, $6, $7, 'SAP S/4HANA Finance', $8, 'SAP ECC 6.0', 'ecc.lab.test', 'DEV', '01', '100', 'PENDING', '', 'SAP_ECC', true, 0, 3, $10, false, 'pending', 'Pending Allocation', 'default', 'inst-myerp-hub', 'MyERP Hub'),
      ($2, $3, $4, $5, $6, $7, 'SAP S/4HANA Finance', $9, 'SAP S/4HANA 2022', 's4h.lab.test', 'S4H', '00', '800', 'PENDING', '', 'SAP_S4HANA', true, 0, 1, $11, false, 'pending', 'Pending Allocation', 'default', 'inst-myerp-hub', 'MyERP Hub')`,
      [
        makeUuid('70000000', i),
        makeUuid('80000000', i),
        stuId,
        admId,
        `Student ${i}`,
        admNum,
        courseId,
        sysEccId,
        sysS4hId,
        `${admId}::SAP_ECC`,
        `${admId}::SAP_S4HANA`,
      ]
    );
  }

  const initialSnapshot = {
    admissions: snapshotAdmissions,
    students: snapshotStudents,
    feeAccounts: snapshotFeeAccounts,
    installments: [],
    studentPayments: snapshotStudentPayments,
    payments: snapshotPayments,
    receipts: [] as any[],
    onboardingCases: [] as any[],
    auditLogs: [] as any[],
  };

  await db.query(
    `INSERT INTO public.fee_workflow_state (tenant_id, revision, snapshot) VALUES ('default', 26, $1::jsonb)`,
    [JSON.stringify(initialSnapshot)]
  );

  const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  await db.exec(migrationSql);

  return {
    db,
    supportId,
    accountantId,
    counsellorId,
    otherInstSupportId,
    initialSnapshot,
  };
}

describe('Real PostgreSQL (PGlite) SAP Transactional Migration & RPC Integration Tests', () => {
  it('applies cleanly on the 32-allocation / 16-pending-payment revision-26 database state without altering pending records', async () => {
    const { db } = await setupAuditCompatibleDb();
    try {
      const allocCounts = await db.query<{ cnt: string; pend: string }>(
        `SELECT COUNT(*)::text AS cnt, COUNT(*) FILTER (WHERE status = 'Pending Allocation' AND complimentary_consumed = false)::text AS pend FROM public.sap_server_allocations`
      );
      expect(allocCounts.rows[0].cnt).toBe('32');
      expect(allocCounts.rows[0].pend).toBe('32');

      const payCounts = await db.query<{ cnt: string; pend: string }>(
        `SELECT COUNT(*)::text AS cnt, COUNT(*) FILTER (WHERE status = 'Pending Approval' AND verification_status = 'Pending Verification')::text AS pend FROM public.payments`
      );
      expect(payCounts.rows[0].cnt).toBe('16');
      expect(payCounts.rows[0].pend).toBe('16');

      const revRes = await db.query<{ revision: string }>(
        `SELECT revision::text FROM public.fee_workflow_state WHERE tenant_id = 'default'`
      );
      expect(revRes.rows[0].revision).toBe('26');

      const spTable = await db.query<{ exists: string | null }>(
        `SELECT to_regclass('public.student_payments')::text AS exists`
      );
      expect(spTable.rows[0].exists).toBeNull();
    } finally {
      await db.close();
    }
  });

  it('activates complimentary ECC (3m) and S/4HANA (1m) atomically with audit_logs, blocks duplicate activation, and blocks cross-institute actors', async () => {
    const { db, supportId, otherInstSupportId } = await setupAuditCompatibleDb();
    try {
      const eccAllocId = makeUuid('70000000', 1);
      const s4hAllocId = makeUuid('80000000', 1);

      // NULL-institute non-super_admin actor denied (no NULL authorization bypass)
      const nullInstSupportId = makeUuid('10000000', 99);
      await db.query(
        `INSERT INTO public.profiles (id, email, full_name, role, is_active, tenant_id, institute_id, allowed_institutes, tenant_wide_access)
         VALUES ($1, 'nullinst@test.local', 'Null Inst Support', 'support', true, 'default', NULL, ARRAY[]::text[], false)`,
        [nullInstSupportId]
      );
      await expect(
        db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_NULL', 'Secret#99', 'REF-000', '2026-12-04')`, [
          eccAllocId,
          nullInstSupportId,
        ])
      ).rejects.toThrow(/institute|Unauthorized/i);

      // Cross-institute support denied (42501)
      await expect(
        db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_CROSS', 'Secret#99', 'REF-001', '2026-12-04')`, [
          eccAllocId,
          otherInstSupportId,
        ])
      ).rejects.toThrow(/Cross-institute/);

      // Authorized support activates ECC (3 months)
      const eccRes = await db.query<{ res: any }>(
        `SELECT public.confirm_sap_provisioning_tx($1, $2, 'sap_stu1_dev', 'Secret#99', 'SU01-DEV-101', '2026-12-04') AS res`,
        [eccAllocId, supportId]
      );
      expect(eccRes.rows[0].res.status).toBe('Active – Complimentary');
      expect(eccRes.rows[0].res.sap_user_id).toBe('SAP_STU1_DEV');
      expect(eccRes.rows[0].res.sap_password).toBe(''); // Redacted in RPC return
      expect(eccRes.rows[0].res.valid_from).toBe('2026-12-04');
      expect(eccRes.rows[0].res.valid_to).toBe('2027-03-04');
      expect(eccRes.rows[0].res.complimentary_consumed).toBe(true);

      // Duplicate activation fails (23505)
      await expect(
        db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'sap_stu1_dev2', 'Secret#99', 'SU01-DEV-102', '2026-12-04')`, [
          eccAllocId,
          supportId,
        ])
      ).rejects.toThrow(/already/);

      // Authorized support activates S/4HANA (1 month)
      const s4hRes = await db.query<{ res: any }>(
        `SELECT public.confirm_sap_provisioning_tx($1, $2, 'sap_stu1_s4h', 'Secret#88', 'SU01-S4H-101', '2026-12-04') AS res`,
        [s4hAllocId, supportId]
      );
      expect(s4hRes.rows[0].res.valid_to).toBe('2027-01-04');

      // Audit log recorded with actual audit_logs schema
      const aud = await db.query<{ action: string; user_email: string; payload: any }>(
        `SELECT action, user_email, payload FROM public.audit_logs WHERE record_id = $1`,
        [eccAllocId]
      );
      expect(aud.rows).toHaveLength(1);
      expect(aud.rows[0].action).toBe('SAP_PROVISIONING_CONFIRMED');
      expect(aud.rows[0].user_email).toBe('support@myerphub.com');
      expect(aud.rows[0].payload.new_value.sap_user_id).toBe('SAP_STU1_DEV');
    } finally {
      await db.close();
    }
  });

  it('blocks pending/rejected/voided payments, consumes verified SERVER_FEE once via external_payment_id or UUID, rejects retries, and stops stale snapshot reversions', async () => {
    const { db, supportId, accountantId, initialSnapshot } = await setupAuditCompatibleDb();
    try {
      const eccAllocId = makeUuid('70000000', 1);
      const stu1Id = makeUuid('40000000', 1);
      const fa1Id = makeUuid('50000000', 1);

      // Activate complimentary ECC first (2026-12-04 -> 2027-03-04)
      await db.query(
        `SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_STU1_DEV', 'Secret#99', 'SU01-DEV-101', '2026-12-04')`,
        [eccAllocId, supportId]
      );

      // Insert a PENDING Server Fee payment, a REJECTED Server Fee payment, and a VERIFIED Server Fee payment
      const pendSrvId = makeUuid('61000000', 1);
      const rejSrvId = makeUuid('61000000', 2);
      const verSrvId = makeUuid('61000000', 3);
      const verExtId = 'spr-srv-ecc-verified-1';

      // Commit via commit_fee_workflow (revision 26 -> 27) with all 3 server fee payments
      const snapWithServerFees = {
        ...initialSnapshot,
        studentPayments: [
          ...initialSnapshot.studentPayments,
          {
            id: 'spr-srv-pending',
            fee_id: 'fee-1',
            enrollment_id: makeUuid('30000000', 1),
            student_id: stu1Id,
            amount_paid: 1000,
            status: 'Pending Approval',
            verification_status: 'Pending Verification',
            payment_category: 'SERVER_FEE',
            fee_category: 'Server Fee',
            server_type: 'SAP_ECC',
            server_validity_months: 3,
            server_start_date: '2026-12-04',
            receipt_number: 'PENDING-spr-srv-pending',
            recorded_by: makeUuid('10000000', 3),
            institute_id: 'inst-myerp-hub',
            tenant_id: 'default',
          },
          {
            id: 'spr-srv-rejected',
            fee_id: 'fee-1',
            enrollment_id: makeUuid('30000000', 1),
            student_id: stu1Id,
            amount_paid: 1000,
            status: 'Rejected',
            verification_status: 'Rejected',
            payment_category: 'SERVER_FEE',
            fee_category: 'Server Fee',
            server_type: 'SAP_ECC',
            server_validity_months: 3,
            server_start_date: '2026-12-04',
            receipt_number: 'PENDING-spr-srv-rejected',
            recorded_by: makeUuid('10000000', 3),
            institute_id: 'inst-myerp-hub',
            tenant_id: 'default',
          },
          {
            id: 'spr-srv-multimonth-rejected',
            fee_id: 'fee-1',
            enrollment_id: makeUuid('30000000', 1),
            student_id: stu1Id,
            amount_paid: 2000,
            status: 'Approved',
            verification_status: 'Verified',
            verified_by: accountantId,
            verified_at: '2026-12-04T00:00:00Z',
            payment_category: 'SERVER_FEE',
            fee_category: 'Server Fee',
            server_type: 'SAP_ECC',
            server_validity_months: 6,
            server_start_date: '2026-12-04',
            receipt_number: 'REC-2026-000100',
            recorded_by: makeUuid('10000000', 3),
            institute_id: 'inst-myerp-hub',
            tenant_id: 'default',
          },
          {
            id: verExtId,
            fee_id: 'fee-1',
            enrollment_id: makeUuid('30000000', 1),
            student_id: stu1Id,
            amount_paid: 1000,
            status: 'Approved',
            verification_status: 'Verified',
            verified_by: accountantId,
            verified_at: '2026-12-04T00:00:00Z',
            payment_category: 'SERVER_FEE',
            fee_category: 'Server Fee',
            server_type: 'SAP_ECC',
            server_validity_months: 3,
            server_start_date: '2026-12-04',
            receipt_number: 'REC-2026-000101',
            recorded_by: makeUuid('10000000', 3),
            institute_id: 'inst-myerp-hub',
            tenant_id: 'default',
          },
        ],
      };

      const rev27 = await db.query<{ rev: string }>(
        `SELECT public.commit_fee_workflow('default', 26, $1::jsonb)::text AS rev`,
        [JSON.stringify(snapWithServerFees)]
      );
      expect(rev27.rows[0].rev).toBe('27');

      // Pending payment CANNOT extend SAP validity
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-FAIL-PEND')`, [
          eccAllocId,
          'spr-srv-pending',
          supportId,
        ])
      ).rejects.toThrow(/approved and verified/);

      // Rejected payment CANNOT extend SAP validity
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-FAIL-REJ')`, [
          eccAllocId,
          'spr-srv-rejected',
          supportId,
        ])
      ).rejects.toThrow(/approved and verified/);

      // Multi-month / unapproved package (6m @ ₹2,000 for ECC) MUST be rejected by fixed-plan rule
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-FAIL-MULTI')`, [
          eccAllocId,
          'spr-srv-multimonth-rejected',
          supportId,
        ])
      ).rejects.toThrow(/valid server plan/);

      // Verified fixed-package 3-month ECC payment (₹1,000) extends 2027-03-04 -> 2027-06-04 via external_payment_id ('pay-' prefixed!)
      const renewRes = await db.query<{ res: any }>(
        `SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-REN-201') AS res`,
        [eccAllocId, `pay-${verExtId}`, supportId]
      );
      expect(renewRes.rows[0].res.status).toBe('Active – Paid');
      expect(renewRes.rows[0].res.valid_to).toBe('2027-06-04');

      // Confirm public.payments, sap_payment_consumptions, audit_logs, and fee_workflow_state were all atomically updated
      const payRow = await db.query<{ id: string; sap_allocation_id: string; server_expiry_date: string }>(
        `SELECT id::text, sap_allocation_id, to_char(server_expiry_date, 'YYYY-MM-DD') AS server_expiry_date
         FROM public.payments WHERE external_payment_id = $1`,
        [verExtId]
      );
      expect(payRow.rows[0].sap_allocation_id).toBe(eccAllocId);
      expect(payRow.rows[0].server_expiry_date).toBe('2027-06-04');

      const consRow = await db.query<{ payment_id: string; allocation_id: string }>(
        `SELECT payment_id::text, allocation_id::text FROM public.sap_payment_consumptions WHERE payment_id = $1::uuid`,
        [payRow.rows[0].id]
      );
      expect(consRow.rows).toHaveLength(1);
      expect(consRow.rows[0].allocation_id).toBe(eccAllocId);

      // Fee workflow state revision bumped from 27 -> 28 and snapshot payment carries sap_allocation_id
      const fwsAfter = await db.query<{ revision: string; sp_alloc: string }>(
        `SELECT revision::text,
                (SELECT elem->>'sap_allocation_id'
                 FROM jsonb_array_elements(snapshot->'studentPayments') elem
                 WHERE elem->>'id' = $1) AS sp_alloc
         FROM public.fee_workflow_state WHERE tenant_id = 'default'`,
        [verExtId]
      );
      expect(fwsAfter.rows[0].revision).toBe('28');
      expect(fwsAfter.rows[0].sp_alloc).toBe(eccAllocId);

      // Retry with same payment (either UUID or external ID) MUST fail and MUST NOT extend validity again
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-RETRY-1')`, [
          eccAllocId,
          payRow.rows[0].id,
          supportId,
        ])
      ).rejects.toThrow(/consumed/);

      const allocAfterRetry = await db.query<{ valid_to: string }>(
        `SELECT to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM public.sap_server_allocations WHERE id = $1`,
        [eccAllocId]
      );
      expect(allocAfterRetry.rows[0].valid_to).toBe('2027-06-04');

      // Stale snapshot write with old revision (27) fails with 40001 conflict
      await expect(
        db.query(`SELECT public.commit_fee_workflow('default', 27, $1::jsonb)`, [
          JSON.stringify(snapWithServerFees),
        ])
      ).rejects.toThrow(/Conflict: workflow revision changed/);

      // Even at current revision (28), a snapshot attempting to revert a consumed payment to Pending fails with 40001
      const tamperedSnap = structuredClone(snapWithServerFees);
      const targetSp = tamperedSnap.studentPayments.find((p: any) => p.id === verExtId);
      targetSp.status = 'Pending Approval';
      targetSp.verification_status = 'Pending Verification';
      await expect(
        db.query(`SELECT public.commit_fee_workflow('default', 28, $1::jsonb)`, [
          JSON.stringify(tamperedSnap),
        ])
      ).rejects.toThrow(/already been consumed/);

      // At current revision (28), a snapshot that merely omits sap_allocation_id on the consumed payment preserves consumption in DB + snapshot
      const omittedSnap = structuredClone(snapWithServerFees);
      const rev29 = await db.query<{ rev: string }>(
        `SELECT public.commit_fee_workflow('default', 28, $1::jsonb)::text AS rev`,
        [JSON.stringify(omittedSnap)]
      );
      expect(rev29.rows[0].rev).toBe('29');

      const preservedSnap = await db.query<{ sp_alloc: string }>(
        `SELECT (SELECT elem->>'sap_allocation_id'
                 FROM jsonb_array_elements(snapshot->'studentPayments') elem
                 WHERE elem->>'id' = $1) AS sp_alloc
         FROM public.fee_workflow_state WHERE tenant_id = 'default'`,
        [verExtId]
      );
      expect(preservedSnap.rows[0].sp_alloc).toBe(eccAllocId);

      // Direct voided receipt blocks renewal even if payment row hadn't been synced
      const voidSrvExtId = 'spr-srv-voided';
      const snapWithVoid = structuredClone(omittedSnap);
      snapWithVoid.studentPayments.push({
        id: voidSrvExtId,
        fee_id: 'fee-1',
        enrollment_id: makeUuid('30000000', 1),
        student_id: stu1Id,
        amount_paid: 1000,
        status: 'Approved',
        verification_status: 'Verified',
        payment_category: 'SERVER_FEE',
        server_type: 'SAP_ECC',
        server_validity_months: 3,
        receipt_number: 'REC-2026-000102',
        recorded_by: makeUuid('10000000', 3),
        institute_id: 'inst-myerp-hub',
        tenant_id: 'default',
      });
      snapWithVoid.receipts.push({
        id: makeUuid('90000000', 1),
        receipt_number: 'REC-2026-000102',
        payment_id: voidSrvExtId,
        student_id: stu1Id,
        payment_amount: 1000,
        issued_by: accountantId,
        status: 'Void',
      });
      await db.query(`SELECT public.commit_fee_workflow('default', 29, $1::jsonb)`, [
        JSON.stringify(snapWithVoid),
      ]);
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-VOID-FAIL')`, [
          eccAllocId,
          voidSrvExtId,
          supportId,
        ])
      ).rejects.toThrow(/approved and verified/);
    } finally {
      await db.close();
    }
  });

  it('enforces public and private RPC permissions and column-level sap_password ACLs for anon, authenticated, and service_role', async () => {
    const { db, supportId } = await setupAuditCompatibleDb();
    try {
      const eccAllocId = makeUuid('70000000', 1);

      // Check privilege matrix directly via has_function_privilege and has_column_privilege
      const privs = await db.query<{
        anon_confirm: boolean;
        auth_confirm: boolean;
        svc_confirm: boolean;
        anon_renew: boolean;
        auth_renew: boolean;
        svc_renew: boolean;
        anon_priv_confirm: boolean;
        auth_priv_confirm: boolean;
        auth_commit: boolean;
        svc_commit: boolean;
        auth_sel_pwd: boolean;
        auth_sel_uid: boolean;
        auth_ins_alloc: boolean;
        auth_ins_cons: boolean;
      }>(`
        SELECT
          has_function_privilege('anon', 'public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS anon_confirm,
          has_function_privilege('authenticated', 'public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS auth_confirm,
          has_function_privilege('service_role', 'public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS svc_confirm,
          has_function_privilege('anon', 'public.renew_sap_allocation_tx(uuid, text, uuid, text)', 'EXECUTE') AS anon_renew,
          has_function_privilege('authenticated', 'public.renew_sap_allocation_tx(uuid, text, uuid, text)', 'EXECUTE') AS auth_renew,
          has_function_privilege('service_role', 'public.renew_sap_allocation_tx(uuid, text, uuid, text)', 'EXECUTE') AS svc_renew,
          has_function_privilege('anon', 'crm_private.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS anon_priv_confirm,
          has_function_privilege('authenticated', 'crm_private.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS auth_priv_confirm,
          has_function_privilege('authenticated', 'public.commit_fee_workflow(text, bigint, jsonb)', 'EXECUTE') AS auth_commit,
          has_function_privilege('service_role', 'public.commit_fee_workflow(text, bigint, jsonb)', 'EXECUTE') AS svc_commit,
          has_column_privilege('authenticated', 'public.sap_server_allocations', 'sap_password', 'SELECT') AS auth_sel_pwd,
          has_column_privilege('authenticated', 'public.sap_server_allocations', 'sap_user_id', 'SELECT') AS auth_sel_uid,
          has_table_privilege('authenticated', 'public.sap_server_allocations', 'INSERT') AS auth_ins_alloc,
          has_table_privilege('authenticated', 'public.sap_payment_consumptions', 'INSERT') AS auth_ins_cons
      `);

      const p = privs.rows[0];
      expect(p.anon_confirm).toBe(false);
      expect(p.auth_confirm).toBe(false);
      expect(p.svc_confirm).toBe(true);
      expect(p.anon_renew).toBe(false);
      expect(p.auth_renew).toBe(false);
      expect(p.svc_renew).toBe(true);
      expect(p.anon_priv_confirm).toBe(false);
      expect(p.auth_priv_confirm).toBe(false);
      expect(p.auth_commit).toBe(false);
      expect(p.svc_commit).toBe(true);
      expect(p.auth_sel_pwd).toBe(false);
      expect(p.auth_sel_uid).toBe(true);
      expect(p.auth_ins_alloc).toBe(false);
      expect(p.auth_ins_cons).toBe(false);

      // Verify runtime role execution denial under SET LOCAL ROLE authenticated (separate tx per expected error)
      await db.exec('BEGIN');
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [supportId]);
      await db.exec('SET LOCAL ROLE authenticated');
      await expect(
        db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_HACK', 'Secret#99', 'REF-HACK')`, [
          eccAllocId,
          supportId,
        ])
      ).rejects.toThrow(/permission denied/);
      await db.exec('ROLLBACK');

      await db.exec('BEGIN');
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [supportId]);
      await db.exec('SET LOCAL ROLE authenticated');
      await expect(
        db.query(`SELECT sap_password FROM public.sap_server_allocations LIMIT 1`)
      ).rejects.toThrow(/permission denied/);
      await db.exec('ROLLBACK');

      await db.exec('BEGIN');
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [supportId]);
      await db.exec('SET LOCAL ROLE authenticated');
      const safeSelect = await db.query(`SELECT id, sap_user_id, status FROM public.sap_server_allocations`);
      expect(safeSelect.rows).toHaveLength(32);
      await db.exec('ROLLBACK');

      // reset_sap_password_tx RPC privilege check
      const resetPrivs = await db.query<{ anon_reset: boolean; auth_reset: boolean; svc_reset: boolean }>(
        `SELECT
          has_function_privilege('anon', 'public.reset_sap_password_tx(uuid, uuid, text, text)', 'EXECUTE') AS anon_reset,
          has_function_privilege('authenticated', 'public.reset_sap_password_tx(uuid, uuid, text, text)', 'EXECUTE') AS auth_reset,
          has_function_privilege('service_role', 'public.reset_sap_password_tx(uuid, uuid, text, text)', 'EXECUTE') AS svc_reset`
      );
      expect(resetPrivs.rows[0].anon_reset).toBe(false);
      expect(resetPrivs.rows[0].auth_reset).toBe(false);
      expect(resetPrivs.rows[0].svc_reset).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('rolls back entire transaction when audit_logs insertion fails, blocks deleting/reassigning consumed payments, and protects sap_password in reset_sap_password_tx', async () => {
    const { db, supportId, accountantId, counsellorId, initialSnapshot } = await setupAuditCompatibleDb();
    try {
      const eccAllocId = makeUuid('70000000', 2);
      const s4hAllocId = makeUuid('80000000', 2);
      const stu2Id = makeUuid('40000000', 2);

      // Install a temporary failing trigger on public.audit_logs to simulate audit failure
      await db.exec(`
        CREATE OR REPLACE FUNCTION public.fail_audit_for_test() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'Simulated audit_logs write failure';
        END $$;
        CREATE TRIGGER trg_fail_audit_test BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.fail_audit_for_test();
      `);

      // confirm_sap_provisioning_tx must roll back sap_server_allocations completely when audit_logs fails
      await expect(
        db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_RB_1', 'Secret#99', 'SU01-RB-1', '2026-12-04')`, [
          eccAllocId,
          supportId,
        ])
      ).rejects.toThrow(/Simulated audit_logs write failure/);

      const afterConfirmRollback = await db.query<{ status: string; complimentary_consumed: boolean; sap_user_id: string }>(
        `SELECT status, complimentary_consumed, sap_user_id FROM public.sap_server_allocations WHERE id = $1`,
        [eccAllocId]
      );
      expect(afterConfirmRollback.rows[0].status).toBe('Pending Allocation');
      expect(afterConfirmRollback.rows[0].complimentary_consumed).toBe(false);
      expect(afterConfirmRollback.rows[0].sap_user_id).toBe('PENDING');

      // Remove failing trigger, activate ECC & S4H, commit a verified S4H 1m payment
      await db.exec(`DROP TRIGGER trg_fail_audit_test ON public.audit_logs;`);
      await db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_RB_1', 'Secret#99', 'SU01-RB-1', '2026-12-04')`, [
        eccAllocId,
        supportId,
      ]);
      await db.query(`SELECT public.confirm_sap_provisioning_tx($1, $2, 'SAP_RB_S4H', 'Secret#99', 'SU01-RB-2', '2026-12-04')`, [
        s4hAllocId,
        supportId,
      ]);

      const s4hExtId = 'spr-srv-s4h-1m';
      const s4hBadExtId = 'spr-srv-s4h-2m';
      const snap = structuredClone(initialSnapshot);
      snap.studentPayments.push(
        {
          id: s4hBadExtId,
          fee_id: 'fee-2',
          enrollment_id: makeUuid('30000000', 2),
          student_id: stu2Id,
          amount_paid: 2000,
          status: 'Approved',
          verification_status: 'Verified',
          verified_by: accountantId,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_S4HANA',
          server_validity_months: 2,
          receipt_number: 'REC-2026-000201',
          recorded_by: counsellorId,
          institute_id: 'inst-myerp-hub',
          tenant_id: 'default',
        },
        {
          id: s4hExtId,
          fee_id: 'fee-2',
          enrollment_id: makeUuid('30000000', 2),
          student_id: stu2Id,
          amount_paid: 1000,
          status: 'Approved',
          verification_status: 'Verified',
          verified_by: accountantId,
          payment_category: 'SERVER_FEE',
          server_type: 'SAP_S4HANA',
          server_validity_months: 1,
          receipt_number: 'REC-2026-000202',
          recorded_by: counsellorId,
          institute_id: 'inst-myerp-hub',
          tenant_id: 'default',
        }
      );
      const revRes = await db.query<{ rev: string }>(
        `SELECT public.commit_fee_workflow('default', 26, $1::jsonb)::text AS rev`,
        [JSON.stringify(snap)]
      );
      expect(revRes.rows[0].rev).toBe('27');

      // 2-month S/4HANA package rejected by fixed-plan rule
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-S4H-BAD')`, [
          s4hAllocId,
          s4hBadExtId,
          supportId,
        ])
      ).rejects.toThrow(/valid server plan/);

      // Re-attach failing trigger to verify renew_sap_allocation_tx & reset_sap_password_tx roll back atomically
      await db.exec(`CREATE TRIGGER trg_fail_audit_test BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.fail_audit_for_test();`);
      await expect(
        db.query(`SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-REN-RB')`, [
          s4hAllocId,
          s4hExtId,
          supportId,
        ])
      ).rejects.toThrow(/Simulated audit_logs write failure/);

      const s4hAfterRenewRollback = await db.query<{ valid_to: string; status: string }>(
        `SELECT to_char(valid_to, 'YYYY-MM-DD') AS valid_to, status FROM public.sap_server_allocations WHERE id = $1`,
        [s4hAllocId]
      );
      expect(s4hAfterRenewRollback.rows[0].valid_to).toBe('2027-01-04');
      expect(s4hAfterRenewRollback.rows[0].status).toBe('Active – Complimentary');
      const consAfterRollback = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM public.sap_payment_consumptions`);
      expect(consAfterRollback.rows[0].cnt).toBe('0');

      await expect(
        db.query(`SELECT public.reset_sap_password_tx($1, $2, 'NewSecret#123', 'SU01-PWD-RB')`, [
          s4hAllocId,
          supportId,
        ])
      ).rejects.toThrow(/Simulated audit_logs write failure/);
      const pwdAfterRollback = await db.query<{ sap_password: string }>(
        `SELECT sap_password FROM public.sap_server_allocations WHERE id = $1`,
        [s4hAllocId]
      );
      expect(pwdAfterRollback.rows[0].sap_password).toBe('Secret#99');

      // Drop test trigger and execute real renewal + password reset
      await db.exec(`DROP TRIGGER trg_fail_audit_test ON public.audit_logs;`);
      const s4hRenew = await db.query<{ res: any }>(
        `SELECT public.renew_sap_allocation_tx($1, $2, $3, 'SU01-S4H-OK') AS res`,
        [s4hAllocId, s4hExtId, supportId]
      );
      expect(s4hRenew.rows[0].res.valid_to).toBe('2027-02-04');
      expect(s4hRenew.rows[0].res.sap_password).toBe('');

      const resetRes = await db.query<{ res: any }>(
        `SELECT public.reset_sap_password_tx($1, $2, 'RotatedSap#2026', 'SU01-PWD-2026') AS res`,
        [s4hAllocId, supportId]
      );
      expect(resetRes.rows[0].res.sap_password).toBe('');
      const resetAudit = await db.query<{ payload: any }>(
        `SELECT payload FROM public.audit_logs WHERE action = 'SAP_PASSWORD_RESET' AND record_id = $1`,
        [s4hAllocId]
      );
      expect(resetAudit.rows).toHaveLength(1);
      expect(JSON.stringify(resetAudit.rows[0].payload)).not.toContain('RotatedSap#2026');

      // Deleting or altering consumed payment in DB or snapshot is blocked
      const payRow = await db.query<{ id: string }>(`SELECT id::text FROM public.payments WHERE external_payment_id = $1`, [s4hExtId]);
      await expect(db.query(`DELETE FROM public.payments WHERE id = $1::uuid`, [payRow.rows[0].id])).rejects.toThrow(
        /cannot be deleted/
      );
      await expect(
        db.query(`UPDATE public.payments SET sap_allocation_id = NULL WHERE id = $1::uuid`, [payRow.rows[0].id])
      ).rejects.toThrow(/cannot be reverted/);

      const deletedFromSnap = structuredClone(snap);
      deletedFromSnap.studentPayments = deletedFromSnap.studentPayments.filter((p: any) => p.id !== s4hExtId);
      await expect(
        db.query(`SELECT public.commit_fee_workflow('default', 28, $1::jsonb)`, [JSON.stringify(deletedFromSnap)])
      ).rejects.toThrow(/cannot be deleted from workflow snapshot/);
    } finally {
      await db.close();
    }
  });

  it('executes read-only preflight and post-migration verification queries cleanly against 32 pending allocations and 16 pending payments', async () => {
    const { db } = await setupAuditCompatibleDb();
    try {
      // Read-only Preflight SQL verification
      const preflight = await db.query<{
        pending_sap_total: string;
        pending_ecc: string;
        pending_s4h: string;
        missing_sap_institutes: string;
        dup_entitlement_groups: string;
        tbl_payments_cnt: string;
        snap_payments_cnt: string;
        snap_sp_cnt: string;
        fws_rev: string;
        has_student_payments_table: boolean;
      }>(`
        WITH dup_groups AS (
          SELECT tenant_id, student_id, enrollment_id, server_type
          FROM public.sap_server_allocations
          GROUP BY 1, 2, 3, 4
          HAVING COUNT(*) > 1
        )
        SELECT
          (SELECT COUNT(*) FROM public.sap_server_allocations WHERE status = 'Pending Allocation')::text AS pending_sap_total,
          (SELECT COUNT(*) FROM public.sap_server_allocations WHERE status = 'Pending Allocation' AND server_type = 'SAP_ECC')::text AS pending_ecc,
          (SELECT COUNT(*) FROM public.sap_server_allocations WHERE status = 'Pending Allocation' AND server_type = 'SAP_S4HANA')::text AS pending_s4h,
          (SELECT COUNT(*) FROM public.sap_server_allocations WHERE NULLIF(BTRIM(COALESCE(institute_id, '')), '') IS NULL)::text AS missing_sap_institutes,
          (SELECT COUNT(*) FROM dup_groups)::text AS dup_entitlement_groups,
          (SELECT COUNT(*) FROM public.payments)::text AS tbl_payments_cnt,
          (SELECT jsonb_array_length(COALESCE(snapshot->'payments', '[]'::jsonb)) FROM public.fee_workflow_state WHERE tenant_id = 'default')::text AS snap_payments_cnt,
          (SELECT jsonb_array_length(COALESCE(snapshot->'studentPayments', '[]'::jsonb)) FROM public.fee_workflow_state WHERE tenant_id = 'default')::text AS snap_sp_cnt,
          (SELECT revision FROM public.fee_workflow_state WHERE tenant_id = 'default')::text AS fws_rev,
          (to_regclass('public.student_payments') IS NOT NULL) AS has_student_payments_table
      `);

      const pre = preflight.rows[0];
      expect(pre.pending_sap_total).toBe('32');
      expect(pre.pending_ecc).toBe('16');
      expect(pre.pending_s4h).toBe('16');
      expect(pre.missing_sap_institutes).toBe('0');
      expect(pre.dup_entitlement_groups).toBe('0');
      expect(pre.tbl_payments_cnt).toBe('16');
      expect(pre.snap_payments_cnt).toBe('16');
      expect(pre.snap_sp_cnt).toBe('16');
      expect(pre.fws_rev).toBe('26');
      expect(pre.has_student_payments_table).toBe(false);

      // Post-migration Verification SQL
      const postcheck = await db.query<{
        has_consumptions_table: boolean;
        has_trigger: boolean;
        consumed_count: string;
        svc_confirm: boolean;
        auth_confirm: boolean;
        svc_renew: boolean;
        auth_renew: boolean;
        svc_reset: boolean;
        auth_reset: boolean;
        auth_sel_pwd: boolean;
      }>(`
        SELECT
          (to_regclass('public.sap_payment_consumptions') IS NOT NULL) AS has_consumptions_table,
          EXISTS (
            SELECT 1 FROM pg_trigger t
            JOIN pg_class c ON c.oid = t.tgrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = 'payments' AND t.tgname = 'trg_protect_consumed_sap_payment' AND NOT t.tgisinternal
          ) AS has_trigger,
          (SELECT COUNT(*) FROM public.sap_payment_consumptions)::text AS consumed_count,
          has_function_privilege('service_role', 'public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS svc_confirm,
          has_function_privilege('authenticated', 'public.confirm_sap_provisioning_tx(uuid, uuid, text, text, text, date)', 'EXECUTE') AS auth_confirm,
          has_function_privilege('service_role', 'public.renew_sap_allocation_tx(uuid, text, uuid, text)', 'EXECUTE') AS svc_renew,
          has_function_privilege('authenticated', 'public.renew_sap_allocation_tx(uuid, text, uuid, text)', 'EXECUTE') AS auth_renew,
          has_function_privilege('service_role', 'public.reset_sap_password_tx(uuid, uuid, text, text)', 'EXECUTE') AS svc_reset,
          has_function_privilege('authenticated', 'public.reset_sap_password_tx(uuid, uuid, text, text)', 'EXECUTE') AS auth_reset,
          has_column_privilege('authenticated', 'public.sap_server_allocations', 'sap_password', 'SELECT') AS auth_sel_pwd
      `);

      const post = postcheck.rows[0];
      expect(post.has_consumptions_table).toBe(true);
      expect(post.has_trigger).toBe(true);
      expect(post.consumed_count).toBe('0');
      expect(post.svc_confirm).toBe(true);
      expect(post.auth_confirm).toBe(false);
      expect(post.svc_renew).toBe(true);
      expect(post.auth_renew).toBe(false);
      expect(post.svc_reset).toBe(true);
      expect(post.auth_reset).toBe(false);
      expect(post.auth_sel_pwd).toBe(false);
    } finally {
      await db.close();
    }
  });
});
