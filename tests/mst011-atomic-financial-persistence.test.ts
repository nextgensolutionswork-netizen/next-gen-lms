import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';

const MIGRATION_PATH = path.join(
  process.cwd(),
  'supabase',
  'migrations',
  '20261230161000_mst011_atomic_delta_workflow_commit.sql'
);
const ROLLBACK_PATH = path.join(
  process.cwd(),
  'supabase',
  'rollbacks',
  '20261230161000_mst011_atomic_delta_workflow_commit_rollback.sql'
);
const TX_SERVICE_PATH = path.join(
  process.cwd(),
  'lib',
  'services',
  'payment-workflow-transaction.ts'
);

describe('MST-011 — Atomic Financial Persistence (Source & PGlite)', () => {
  it('removes non-atomic sequential PostgREST upserts and permanent timeout poisoning from payment-workflow-transaction.ts', () => {
    const source = fs.readFileSync(TX_SERVICE_PATH, 'utf8');
    expect(source).toContain("db.rpc('commit_fee_workflow_delta'");
    expect(source).not.toContain('timedOutTenants');
    expect(source).not.toContain(".from('fee_workflow_state')\n          .update(");
    expect(source).not.toContain(".from('admissions').upsert(");
    expect(source).not.toContain(".from('students').upsert(");
    expect(source).not.toContain(".from('student_fee_accounts').upsert(");
    expect(source).not.toContain(".from('installments').upsert(");
    expect(source).not.toContain(".from('payments').upsert(");
    expect(source).not.toContain(".from('receipts').upsert(");
    expect(source).not.toContain(".from('onboarding_cases').upsert(");
    expect(source).not.toContain(".from('audit_logs').upsert(");
    expect(source).not.toContain(".from('student_lms_access').upsert(");
  });

  it('defines commit_fee_workflow_delta with service_role-only EXECUTE grant and search_path hardening', () => {
    const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    expect(sql).toContain("SET search_path TO ''");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.commit_fee_workflow_delta(text, bigint, jsonb, jsonb) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.commit_fee_workflow_delta(text, bigint, jsonb, jsonb) TO service_role;');
    expect(sql).toContain("USING ERRCODE = '40001'");
    expect(sql).toContain("USING ERRCODE = '42501'");
    expect(sql).toContain("USING ERRCODE = '22023'");
    expect(sql).toContain('Receipt amount mismatch');
  });

  describe('PGlite transactional atomicity, large snapshot, and failure injection', () => {
    let db: PGlite;
    const TENANT_A = 'tenant-mst011-a';
    const TENANT_B = 'tenant-mst011-b';
    const ACTOR_ACTIVE = '11111111-1111-4111-8111-111111111011';
    const ACTOR_INACTIVE = '22222222-2222-4222-8222-222222222011';
    const ACTOR_COUNSELLOR = '33333333-3333-4333-8333-333333333011';
    const ACTOR_OTHER_TENANT = '44444444-4444-4444-8444-444444444011';
    const COURSE_ID = '55555555-5555-4555-8555-555555555011';
    const ADM_ID = '66666666-6666-4666-8666-666666666011';
    const STU_ID = '77777777-7777-4777-8777-777777777011';
    const FA_ID = '88888888-8888-4888-8888-888888888011';
    const PAY_ID = '99999999-9999-4999-8999-999999999011';
    const RCPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa011';
    const ONB_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb011';
    const AUD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccc011';

    beforeAll(async () => {
      db = new PGlite();
      await db.exec(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
        END $$;

        CREATE TABLE public.fee_workflow_state (
          tenant_id text PRIMARY KEY,
          revision bigint NOT NULL DEFAULT 0,
          snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.profiles (
          id uuid PRIMARY KEY,
          full_name text,
          email text,
          role text NOT NULL,
          is_active boolean NOT NULL DEFAULT true,
          tenant_id text NOT NULL
        );
        CREATE TABLE public.admissions (
          id uuid PRIMARY KEY,
          admission_number text UNIQUE NOT NULL,
          student_name text,
          phone text,
          email text,
          dob date,
          gender text,
          address text,
          city text,
          education text,
          experience_years numeric,
          current_employment_status text,
          course_id uuid,
          training_mode text,
          admission_date date,
          course_fee numeric,
          discount numeric,
          discount_reason text,
          net_payable numeric,
          payment_plan text,
          counsellor_id uuid,
          status text,
          tenant_id text NOT NULL,
          student_unique_id text,
          our_bank_name text,
          our_bank_account_name text,
          our_bank_account_id text,
          our_upi_details text,
          lead_id uuid,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.students (
          id uuid PRIMARY KEY,
          admission_id uuid,
          student_code text UNIQUE NOT NULL,
          admission_number text,
          full_name text,
          email text,
          phone text,
          course_id uuid,
          total_fee numeric,
          paid_amount numeric,
          outstanding_amount numeric,
          status text,
          tenant_id text NOT NULL,
          student_unique_id text,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.student_lms_access (
          user_id uuid PRIMARY KEY,
          tenant_id text NOT NULL,
          enabled boolean NOT NULL DEFAULT false,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.student_fee_accounts (
          id uuid PRIMARY KEY,
          student_id uuid NOT NULL,
          admission_id uuid,
          original_fee numeric,
          discount numeric,
          net_payable numeric,
          collected_amount numeric,
          outstanding_balance numeric,
          status text,
          tenant_id text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.installments (
          id uuid PRIMARY KEY,
          fee_account_id uuid NOT NULL,
          installment_number integer,
          due_date date,
          due_amount numeric,
          paid_amount numeric,
          status text,
          paid_at timestamptz,
          tenant_id text NOT NULL
        );
        CREATE TABLE public.payments (
          id uuid PRIMARY KEY,
          external_payment_id text,
          receipt_number text UNIQUE,
          fee_account_id uuid,
          student_id uuid NOT NULL,
          amount numeric NOT NULL,
          payment_mode text,
          transaction_reference text,
          payment_date date,
          collected_by uuid,
          remarks text,
          our_bank_profile_id text,
          our_bank_name text,
          our_bank_account_name text,
          our_bank_account_id text,
          our_upi_details text,
          status text,
          verification_status text,
          verified_by uuid,
          verified_at timestamptz,
          rejection_reason text,
          tenant_id text NOT NULL
        );
        CREATE TABLE public.receipts (
          id uuid PRIMARY KEY,
          receipt_number text UNIQUE NOT NULL,
          payment_id uuid UNIQUE NOT NULL,
          student_id uuid NOT NULL,
          student_name text,
          student_code text,
          course_name text,
          amount numeric NOT NULL,
          amount_in_words text,
          payment_mode text,
          transaction_reference text,
          receipt_date date,
          issued_by uuid NOT NULL,
          tenant_id text NOT NULL
        );
        CREATE TABLE public.onboarding_cases (
          id uuid PRIMARY KEY,
          case_number text UNIQUE NOT NULL,
          admission_id uuid,
          admission_number text,
          student_id uuid,
          student_name text,
          student_email text,
          student_phone text,
          course_id uuid,
          course_name text,
          status text,
          checklist jsonb,
          documents jsonb,
          tenant_id text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE public.audit_logs (
          id uuid PRIMARY KEY,
          user_id uuid,
          user_email text,
          module text,
          action text,
          record_id text,
          payload jsonb
        );

        INSERT INTO public.profiles VALUES
          ('${ACTOR_ACTIVE}', 'Active Accountant', 'acc@a.test', 'accountant', true, '${TENANT_A}'),
          ('${ACTOR_INACTIVE}', 'Inactive Accountant', 'old@a.test', 'accountant', false, '${TENANT_A}'),
          ('${ACTOR_COUNSELLOR}', 'Counsellor', 'cou@a.test', 'counsellor', true, '${TENANT_A}'),
          ('${ACTOR_OTHER_TENANT}', 'Other Admin', 'adm@b.test', 'admin', true, '${TENANT_B}');

        INSERT INTO public.fee_workflow_state(tenant_id, revision, snapshot)
        VALUES ('${TENANT_A}', 1, '{"admissions":[],"students":[]}'::jsonb);
      `);

      const migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
      await db.exec(migrationSql);
    });

    afterAll(async () => {
      await db.close();
    });

    const buildDelta = (overrides: { issuedBy?: string; receiptAmount?: number; receiptNumber?: string } = {}) => ({
      admissions: [{
        id: ADM_ID,
        admission_number: 'ADM-MST011-001',
        student_name: 'Synthetic Student',
        phone: '9000000011',
        email: 'mst011@test.local',
        course_id: COURSE_ID,
        course_fee: 30000,
        discount: 0,
        net_payable: 30000,
        status: 'Confirmed',
      }],
      students: [{
        id: STU_ID,
        admission_id: ADM_ID,
        student_code: 'STU-MST011-001',
        admission_number: 'ADM-MST011-001',
        full_name: 'Synthetic Student',
        email: 'mst011@test.local',
        phone: '9000000011',
        course_id: COURSE_ID,
        total_fee: 30000,
        paid_amount: 15000,
        outstanding_amount: 15000,
        status: 'Active',
      }],
      feeAccounts: [{
        id: FA_ID,
        student_id: STU_ID,
        admission_id: ADM_ID,
        original_fee: 30000,
        discount: 0,
        net_payable: 30000,
        paid_amount: 15000,
        outstanding_amount: 15000,
        status: 'Partial',
      }],
      installments: [],
      studentPayments: [{
        id: PAY_ID,
        student_id: STU_ID,
        amount_paid: 15000,
        payment_mode: 'UPI',
        transaction_reference: 'UTR-MST011-001',
        receipt_number: overrides.receiptNumber ?? 'REC-MST011-001',
        status: 'Approved',
        verification_status: 'Verified',
        recorded_by: ACTOR_ACTIVE,
        verified_by: ACTOR_ACTIVE,
      }],
      receipts: [{
        id: RCPT_ID,
        receipt_number: overrides.receiptNumber ?? 'REC-MST011-001',
        payment_id: PAY_ID,
        student_id: STU_ID,
        student_name: 'Synthetic Student',
        student_code: 'STU-MST011-001',
        course_name: 'SAP',
        payment_amount: overrides.receiptAmount ?? 15000,
        payment_mode: 'UPI',
        issued_by: overrides.issuedBy ?? ACTOR_ACTIVE,
      }],
      onboardingCases: [{
        id: ONB_ID,
        case_number: 'ONB-MST011-001',
        admission_id: ADM_ID,
        admission_number: 'ADM-MST011-001',
        student_id: STU_ID,
        student_name: 'Synthetic Student',
        status: 'in_progress',
        checklist: {},
        documents: [],
      }],
      auditLogs: [{
        id: AUD_ID,
        user_id: ACTOR_ACTIVE,
        user_name: 'acc@a.test',
        module: 'FINANCE',
        action: 'PAYMENT_VERIFIED',
        record_id: PAY_ID,
        new_value: { amount: 15000 },
      }],
    });

    const getCounts = async () => {
      const res = await db.query<{
        rev: string;
        adms: string;
        stus: string;
        fas: string;
        pays: string;
        rcpts: string;
        onbs: string;
        auds: string;
      }>(`
        SELECT
          (SELECT revision FROM public.fee_workflow_state WHERE tenant_id = '${TENANT_A}')::text AS rev,
          (SELECT count(*) FROM public.admissions)::text AS adms,
          (SELECT count(*) FROM public.students)::text AS stus,
          (SELECT count(*) FROM public.student_fee_accounts)::text AS fas,
          (SELECT count(*) FROM public.payments)::text AS pays,
          (SELECT count(*) FROM public.receipts)::text AS rcpts,
          (SELECT count(*) FROM public.onboarding_cases)::text AS onbs,
          (SELECT count(*) FROM public.audit_logs)::text AS auds
      `);
      return res.rows[0];
    };

    it('leaves zero partial commits when receipt issuer is unauthorized, inactive, or cross-tenant', async () => {
      const snapshot = { marker: 'should-rollback', largePadding: Array.from({ length: 250 }, (_, i) => ({ id: `pad-${i}` })) };
      for (const badIssuer of [ACTOR_COUNSELLOR, ACTOR_INACTIVE, ACTOR_OTHER_TENANT]) {
        await expect(
          db.query('SELECT public.commit_fee_workflow_delta($1, $2, $3::jsonb, $4::jsonb)', [
            TENANT_A,
            1,
            JSON.stringify(snapshot),
            JSON.stringify(buildDelta({ issuedBy: badIssuer })),
          ])
        ).rejects.toThrow(/Unauthorized or inactive receipt issuer/i);

        expect(await getCounts()).toEqual({
          rev: '1',
          adms: '0',
          stus: '0',
          fas: '0',
          pays: '0',
          rcpts: '0',
          onbs: '0',
          auds: '0',
        });
      }
    });

    it('leaves zero partial commits when receipt amount mismatches payment amount', async () => {
      await expect(
        db.query('SELECT public.commit_fee_workflow_delta($1, $2, $3::jsonb, $4::jsonb)', [
          TENANT_A,
          1,
          JSON.stringify({ marker: 'mismatch' }),
          JSON.stringify(buildDelta({ receiptAmount: 14000 })),
        ])
      ).rejects.toThrow(/Receipt amount mismatch/i);

      expect(await getCounts()).toEqual({
        rev: '1',
        adms: '0',
        stus: '0',
        fas: '0',
        pays: '0',
        rcpts: '0',
        onbs: '0',
        auds: '0',
      });
    });

    it('rejects stale revision conflicts (40001) with zero writes', async () => {
      await expect(
        db.query('SELECT public.commit_fee_workflow_delta($1, $2, $3::jsonb, $4::jsonb)', [
          TENANT_A,
          99,
          JSON.stringify({ marker: 'stale' }),
          JSON.stringify(buildDelta()),
        ])
      ).rejects.toThrow(/Conflict: workflow revision changed/i);

      expect(await getCounts()).toEqual({
        rev: '1',
        adms: '0',
        stus: '0',
        fas: '0',
        pays: '0',
        rcpts: '0',
        onbs: '0',
        auds: '0',
      });
    });

    it('commits large snapshot delta atomically across all normalized tables in one call', async () => {
      const largeSnapshot = {
        admissions: Array.from({ length: 260 }, (_, i) => ({ id: `large-adm-${i}` })),
        students: Array.from({ length: 260 }, (_, i) => ({ id: `large-stu-${i}` })),
      };
      const res = await db.query<{ rev: string }>(
        'SELECT public.commit_fee_workflow_delta($1, $2, $3::jsonb, $4::jsonb) AS rev',
        [TENANT_A, 1, JSON.stringify(largeSnapshot), JSON.stringify(buildDelta())]
      );
      expect(Number(res.rows[0].rev)).toBe(2);
      expect(await getCounts()).toEqual({
        rev: '2',
        adms: '1',
        stus: '1',
        fas: '1',
        pays: '1',
        rcpts: '1',
        onbs: '1',
        auds: '1',
      });
    });

    it('supports fail-closed rollback migration cleanly', async () => {
      const rollbackSql = fs.readFileSync(ROLLBACK_PATH, 'utf8');
      await db.exec(rollbackSql);
      const exists = await db.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'commit_fee_workflow_delta'"
      );
      expect(exists.rows[0].cnt).toBe('0');
    });
  });

  describe('paymentTransaction fallback behavior on 57014 timeout', () => {
    it('retries once via atomic commit_fee_workflow_delta and rolls back store + post-commit tasks on failure', async () => {
      vi.resetModules();
      const rpcCalls: string[] = [];
      const tableWrites: string[] = [];

      const mockDb = {
        from: (table: string) => {
          const builder: any = {
            select: () => builder,
            eq: () => builder,
            or: () => builder,
            order: () => builder,
            range: () => Promise.resolve({ data: [], error: null }),
            maybeSingle: () =>
              Promise.resolve(
                table === 'fee_workflow_state'
                  ? { data: { revision: 3, snapshot: {} }, error: null }
                  : { data: null, error: null }
              ),
            upsert: () => {
              tableWrites.push(table);
              return Promise.resolve({ error: null });
            },
            update: () => {
              tableWrites.push(table);
              return builder;
            },
            insert: () => {
              tableWrites.push(table);
              return builder;
            },
          };
          return builder;
        },
        rpc: (name: string) => {
          rpcCalls.push(name);
          if (name === 'commit_fee_workflow') {
            return Promise.resolve({
              data: null,
              error: { code: '57014', message: 'canceling statement due to statement timeout' },
            });
          }
          if (name === 'commit_fee_workflow_delta') {
            return Promise.resolve({
              data: null,
              error: { code: '57014', message: 'canceling statement due to statement timeout' },
            });
          }
          return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'unexpected rpc' } });
        },
      };

      vi.doMock('@/lib/supabase/db', () => ({
        isLiveSupabaseEnabled: () => true,
        isProductionEnvironment: () => true,
      }));
      vi.doMock('@/lib/supabase/admin', () => ({
        createAdminClient: () => mockDb,
      }));

      const { paymentTransaction, onTransactionCommit } = await import('@/lib/services/payment-workflow-transaction');
      const { store } = await import('@/lib/services/data-store');
      const actor = {
        id: '11111111-1111-4111-8111-111111111999',
        email: 'acc@mst011.test',
        full_name: 'Accountant',
        role: 'accountant' as const,
        is_active: true,
        tenant_id: 'tenant-mst011-mock',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const beforeAuditLen = store.auditLogs.length;
      let postCommitRan = false;

      await expect(
        paymentTransaction(actor, async () => {
          store.auditLogs.push({
            id: 'aud-mst011-mock',
            user_id: actor.id,
            user_name: actor.email,
            module: 'FINANCE',
            action: 'TEST',
            record_id: 'rec-1',
            timestamp: new Date().toISOString(),
            new_value: {},
          } as any);
          onTransactionCommit(async () => {
            postCommitRan = true;
          });
          return 'ok';
        })
      ).rejects.toThrow(/Database timeout/i);

      expect(rpcCalls).toEqual(['commit_fee_workflow', 'commit_fee_workflow_delta']);
      expect(tableWrites).toEqual([]);
      expect(postCommitRan).toBe(false);
      expect(store.auditLogs.length).toBe(beforeAuditLen);

      vi.doUnmock('@/lib/supabase/db');
      vi.doUnmock('@/lib/supabase/admin');
      vi.resetModules();
    });
  });
});
