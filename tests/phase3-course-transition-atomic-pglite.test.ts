import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const IDS = {
  admin: '00000000-0000-4000-8000-000000000001',
  sales: '00000000-0000-4000-8000-000000000002',
  consA: '00000000-0000-4000-8000-000000000003',
  consOtherInst: '00000000-0000-4000-8000-000000000004',
  adm: '10000000-0000-4000-8000-000000000001',
  stu: '20000000-0000-4000-8000-000000000001',
  fa: '30000000-0000-4000-8000-000000000001',
  lead: '40000000-0000-4000-8000-000000000001',
  crsNormal: '50000000-0000-4000-8000-000000000001',
  crsPersonal: '50000000-0000-4000-8000-000000000002',
};

describe('Phase 3 — Atomic PostgreSQL Course Transition RPC (PGlite)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;

      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        full_name text,
        email text,
        role text,
        is_active boolean DEFAULT true,
        tenant_id text DEFAULT 'default',
        institute_id text,
        allowed_institutes text[] DEFAULT '{}',
        tenant_wide_access boolean DEFAULT false
      );
      CREATE TABLE public.courses (
        id uuid PRIMARY KEY,
        course_name text,
        price numeric,
        status text
      );
      CREATE TABLE public.leads (
        id uuid PRIMARY KEY,
        training_preference text,
        updated_at timestamptz
      );
      CREATE TABLE public.admissions (
        id uuid PRIMARY KEY,
        tenant_id text,
        institute_id text,
        lead_id uuid,
        course_id uuid,
        batch_id uuid,
        counsellor_id uuid,
        training_category text,
        training_mode text,
        course_fee numeric,
        discount numeric,
        discount_reason text,
        net_payable numeric,
        updated_at timestamptz
      );
      CREATE TABLE public.students (
        id uuid PRIMARY KEY,
        admission_id uuid,
        course_id uuid,
        batch_id uuid,
        total_fee numeric,
        outstanding_amount numeric,
        updated_at timestamptz
      );
      CREATE TABLE public.student_dashboard_profiles (
        student_id uuid PRIMARY KEY,
        tenant_id text,
        consultant_id uuid,
        consultant_name text,
        updated_at timestamptz
      );
      CREATE TABLE public.student_fee_accounts (
        id uuid PRIMARY KEY,
        admission_id uuid,
        original_fee numeric,
        discount numeric,
        discount_reason text,
        net_payable numeric,
        outstanding_amount numeric,
        outstanding_balance numeric,
        created_at timestamptz DEFAULT now(),
        updated_at timestamptz
      );
      CREATE TABLE public.student_payments (
        id uuid PRIMARY KEY,
        student_id uuid,
        paid_amount numeric,
        verification_status text,
        status text
      );
      CREATE TABLE public.payments (
        id uuid PRIMARY KEY,
        student_id uuid,
        amount numeric,
        verification_status text,
        status text
      );
      CREATE TABLE public.idempotency_keys (
        key text NOT NULL,
        tenant_id text NOT NULL,
        actor_id text NOT NULL,
        operation text NOT NULL,
        payload_hash text NOT NULL,
        status text NOT NULL,
        result jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz,
        PRIMARY KEY (tenant_id, actor_id, key)
      );
      CREATE TABLE public.audit_logs (
        id uuid PRIMARY KEY,
        user_id uuid,
        user_email text,
        action text,
        module text,
        record_id text,
        payload jsonb,
        created_at timestamptz
      );
    `);

    const sql = fs.readFileSync(
      path.resolve('supabase/proposed/20261229_transition_admission_course_atomic.sql'),
      'utf8'
    );
    await db.exec(sql);
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.exec(`
      DROP TRIGGER IF EXISTS fail_fa_update ON public.student_fee_accounts;
      TRUNCATE public.audit_logs, public.idempotency_keys, public.student_payments, public.payments,
               public.student_dashboard_profiles, public.student_fee_accounts, public.students,
               public.admissions, public.leads, public.courses, public.profiles;
    `);
    await db.exec(`
      INSERT INTO public.profiles (id, full_name, email, role, is_active, tenant_id, institute_id, allowed_institutes) VALUES
        ('${IDS.admin}', 'Admin One', 'admin@example.com', 'admin', true, 'default', 'inst-1', ARRAY['inst-1']),
        ('${IDS.sales}', 'Sales One', 'sales@example.com', 'counsellor', true, 'default', 'inst-1', ARRAY['inst-1']),
        ('${IDS.consA}', 'Consultant A', 'ca@example.com', 'consultant', true, 'default', 'inst-1', ARRAY['inst-1']),
        ('${IDS.consOtherInst}', 'Consultant B', 'cb@example.com', 'consultant', true, 'default', 'inst-2', ARRAY['inst-2']);

      INSERT INTO public.courses (id, course_name, price, status) VALUES
        ('${IDS.crsNormal}', 'SAP FICO Normal Training', 24999, 'Published'),
        ('${IDS.crsPersonal}', 'SAP FICO Personal Training', 34999, 'Published');

      INSERT INTO public.leads (id, training_preference) VALUES ('${IDS.lead}', 'Online');

      INSERT INTO public.admissions (id, tenant_id, institute_id, lead_id, course_id, counsellor_id, training_category, training_mode, course_fee, discount, net_payable)
        VALUES ('${IDS.adm}', 'default', 'inst-1', '${IDS.lead}', '${IDS.crsNormal}', '${IDS.sales}', 'Normal Training', 'Online', 24999, 2000, 22999);

      INSERT INTO public.students (id, admission_id, course_id, total_fee, outstanding_amount)
        VALUES ('${IDS.stu}', '${IDS.adm}', '${IDS.crsNormal}', 22999, 0);

      INSERT INTO public.student_fee_accounts (id, admission_id, original_fee, discount, net_payable, outstanding_amount, outstanding_balance)
        VALUES ('${IDS.fa}', '${IDS.adm}', 24999, 2000, 22999, 0, 0);
    `);
  });

  it('commits Normal -> Personal upgrade atomically, resets old discount, computes exact balance, and writes audit + idempotency', async () => {
    // 24,999 verified + 5,000 reversed (excluded) + 1,000 legacy payment (must NOT double-count!)
    await db.exec(`
      INSERT INTO public.student_payments (id, student_id, paid_amount, verification_status, status) VALUES
        ('60000000-0000-4000-8000-000000000001', '${IDS.stu}', 24999, 'Verified', 'Approved'),
        ('60000000-0000-4000-8000-000000000002', '${IDS.stu}', 5000, 'Verified', 'Reversed');
      INSERT INTO public.payments (id, student_id, amount, verification_status, status) VALUES
        ('70000000-0000-4000-8000-000000000001', '${IDS.stu}', 1000, 'Verified', 'Success');
    `);

    const res = await db.query<{ r: any }>(`
      SELECT public.transition_admission_course_atomic(
        '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsPersonal}'::uuid,
        'Personal Training', 'Online', 'idem-pg-1', NULL, NULL,
        '${IDS.consA}'::uuid, 'Upgrade test', CURRENT_DATE, 'hash-1', NULL, NULL, 10
      ) AS r;
    `);
    const out = res.rows[0].r;
    expect(out.new_standard_fee).toBe(34999);
    expect(out.new_discount).toBe(0);
    expect(out.new_net_fee).toBe(34999);
    expect(out.verified_paid_amount).toBe(24999);
    expect(out.revised_outstanding).toBe(10000);
    expect(out.balance_status).toBe('due');
    expect(out.consultant_id).toBe(IDS.consA);

    const audits = await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM public.audit_logs`);
    expect(Number(audits.rows[0].c)).toBe(1);

    // Identical retry returns stable prior result without inserting a second audit log
    const retry = await db.query<{ r: any }>(`
      SELECT public.transition_admission_course_atomic(
        '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsPersonal}'::uuid,
        'Personal Training', 'Online', 'idem-pg-1', NULL, NULL,
        '${IDS.consA}'::uuid, 'Upgrade test', CURRENT_DATE, 'hash-1', NULL, NULL, 10
      ) AS r;
    `);
    expect(retry.rows[0].r).toEqual(out);
    const auditsAfter = await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM public.audit_logs`);
    expect(Number(auditsAfter.rows[0].c)).toBe(1);

    // Same key with different payload hash raises P0409
    await expect(
      db.query(`
        SELECT public.transition_admission_course_atomic(
          '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsPersonal}'::uuid,
          'Personal Training', 'Online', 'idem-pg-1', 1000, 'override',
          '${IDS.consA}'::uuid, 'Different', CURRENT_DATE, 'hash-DIFFERENT', NULL, NULL, 10
        );
      `)
    ).rejects.toThrow(/Idempotency key reuse conflict/);
  });

  it('rolls back EVERY table (including audit_logs and idempotency_keys) when a downstream write fails', async () => {
    await db.exec(`
      CREATE OR REPLACE FUNCTION public._fail_fa() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Simulated fee account failure'; END $$;
      CREATE TRIGGER fail_fa_update BEFORE UPDATE ON public.student_fee_accounts
      FOR EACH ROW EXECUTE FUNCTION public._fail_fa();
    `);

    await expect(
      db.query(`
        SELECT public.transition_admission_course_atomic(
          '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsPersonal}'::uuid,
          'Personal Training', 'Online', 'idem-rollback-1', NULL, NULL,
          '${IDS.consA}'::uuid, 'Should rollback', CURRENT_DATE, 'hash-rb', NULL, NULL, 10
        );
      `)
    ).rejects.toThrow(/Simulated fee account failure/);

    const adm = await db.query<{ training_category: string; course_id: string }>(
      `SELECT training_category, course_id FROM public.admissions WHERE id = '${IDS.adm}'`
    );
    expect(adm.rows[0].training_category).toBe('Normal Training');
    expect(adm.rows[0].course_id).toBe(IDS.crsNormal);

    const stu = await db.query<{ course_id: string }>(`SELECT course_id FROM public.students WHERE id = '${IDS.stu}'`);
    expect(stu.rows[0].course_id).toBe(IDS.crsNormal);

    const audits = await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM public.audit_logs`);
    expect(Number(audits.rows[0].c)).toBe(0);

    const idems = await db.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM public.idempotency_keys`);
    expect(Number(idems.rows[0].c)).toBe(0);
  });

  it('blocks cross-institute consultant and blocks Sales overpayment downgrade while allowing Admin', async () => {
    await expect(
      db.query(`
        SELECT public.transition_admission_course_atomic(
          '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsPersonal}'::uuid,
          'Personal Training', 'Online', NULL, NULL, NULL,
          '${IDS.consOtherInst}'::uuid, NULL, CURRENT_DATE, NULL, NULL, NULL, 10
        );
      `)
    ).rejects.toThrow(/not authorized for institute/);

    // Seed overpayment for Personal -> Normal downgrade
    await db.exec(`
      UPDATE public.admissions SET course_id = '${IDS.crsPersonal}', training_category = 'Personal Training', course_fee = 34999, net_payable = 34999 WHERE id = '${IDS.adm}';
      INSERT INTO public.student_payments (id, student_id, paid_amount, verification_status, status)
        VALUES ('60000000-0000-4000-8000-000000000009', '${IDS.stu}', 34999, 'Verified', 'Approved');
    `);

    await expect(
      db.query(`
        SELECT public.transition_admission_course_atomic(
          '${IDS.sales}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsNormal}'::uuid,
          'Normal Training', 'Online', NULL, NULL, NULL, NULL, NULL, CURRENT_DATE, NULL, NULL, NULL, 10
        );
      `)
    ).rejects.toThrow(/Overpayment credit/);

    const ok = await db.query<{ r: any }>(`
      SELECT public.transition_admission_course_atomic(
        '${IDS.admin}'::uuid, '${IDS.adm}'::uuid, '${IDS.crsNormal}'::uuid,
        'Normal Training', 'Online', 'idem-overpay-1', NULL, NULL, NULL, 'Downgrade approved', CURRENT_DATE, 'hash-op', NULL, NULL, 10
      ) AS r;
    `);
    expect(ok.rows[0].r.signed_balance).toBe(-10000);
    expect(ok.rows[0].r.overpayment_amount).toBe(10000);
    expect(ok.rows[0].r.balance_status).toBe('overpayment');
    expect(ok.rows[0].r.revised_outstanding).toBe(0);
  });
});
