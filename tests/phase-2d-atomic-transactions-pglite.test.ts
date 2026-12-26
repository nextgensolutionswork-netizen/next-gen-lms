import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';

describe('Phase 2D — Isolated PostgreSQL Atomic Payment Approval (PGlite)', () => {
  let db: PGlite;
  const TENANT = 'tenant-a';
  const OTHER_TENANT = 'tenant-b';
  const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
  const COUNSELLOR_ID = '22222222-2222-4222-8222-222222222222';
  const INACTIVE_ID = '33333333-3333-4333-8333-333333333333';
  const STUDENT_ID = '44444444-4444-4444-8444-444444444444';
  const FA_ID = '55555555-5555-4555-8555-555555555555';
  const PAY_ID_1 = '66666666-6666-4666-8666-666666666666';
  const PAY_ID_2 = '77777777-7777-4777-8777-777777777777';

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        full_name text,
        email text,
        role text NOT NULL,
        is_active boolean NOT NULL DEFAULT true,
        tenant_id text NOT NULL
      );
      CREATE TABLE public.students (
        id uuid PRIMARY KEY,
        full_name text,
        student_code text,
        institute_id text,
        tenant_id text NOT NULL
      );
      CREATE TABLE public.student_fee_accounts (
        id uuid PRIMARY KEY,
        student_id uuid NOT NULL,
        original_fee numeric NOT NULL,
        discount numeric NOT NULL DEFAULT 0,
        net_payable numeric NOT NULL,
        collected_amount numeric NOT NULL DEFAULT 0,
        outstanding_balance numeric NOT NULL,
        status text NOT NULL DEFAULT 'Pending',
        institute_id text,
        tenant_id text NOT NULL,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.payments (
        id uuid PRIMARY KEY,
        fee_account_id uuid NOT NULL,
        student_id uuid NOT NULL,
        amount numeric NOT NULL,
        payment_mode text,
        transaction_reference text,
        payment_date date,
        receipt_number text,
        status text NOT NULL,
        verification_status text,
        verified_by uuid,
        verified_at timestamptz,
        remarks text,
        institute_id text,
        tenant_id text NOT NULL,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE public.receipts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        receipt_number text UNIQUE NOT NULL,
        payment_id uuid UNIQUE NOT NULL,
        student_id uuid NOT NULL,
        student_name text,
        student_code text,
        course_name text,
        amount numeric NOT NULL,
        payment_mode text,
        transaction_reference text,
        receipt_date date,
        issued_by uuid,
        tenant_id text NOT NULL,
        institute_id text
      );
      CREATE TABLE public.audit_logs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid,
        user_email text,
        module text,
        action text,
        record_id text,
        payload jsonb,
        tenant_id text NOT NULL,
        created_at timestamptz DEFAULT now()
      );

      INSERT INTO public.profiles VALUES
        ('${ACTOR_ID}', 'Accounts User', 'acc@test.local', 'accountant', true, '${TENANT}'),
        ('${COUNSELLOR_ID}', 'Counsellor', 'cou@test.local', 'counsellor', true, '${TENANT}'),
        ('${INACTIVE_ID}', 'Inactive Admin', 'old@test.local', 'admin', false, '${TENANT}');

      INSERT INTO public.students VALUES
        ('${STUDENT_ID}', 'Test Student', 'STU-TEST-001', 'inst-myerp-hub', '${TENANT}');

      INSERT INTO public.student_fee_accounts (id, student_id, original_fee, discount, net_payable, collected_amount, outstanding_balance, institute_id, tenant_id)
      VALUES ('${FA_ID}', '${STUDENT_ID}', 35000, 5000, 30000, 0, 30000, 'inst-myerp-hub', '${TENANT}');

      INSERT INTO public.payments (id, fee_account_id, student_id, amount, payment_mode, transaction_reference, payment_date, status, verification_status, institute_id, tenant_id)
      VALUES
        ('${PAY_ID_1}', '${FA_ID}', '${STUDENT_ID}', 15000, 'UPI', '12345', '2026-12-20', 'Pending Approval', 'Pending Verification', 'inst-myerp-hub', '${TENANT}'),
        ('${PAY_ID_2}', '${FA_ID}', '${STUDENT_ID}', 15000, 'UPI', '67890', '2026-12-21', 'Pending Approval', 'Pending Verification', NULL, '${TENANT}');
    `);

    const migrationSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase', 'migrations', '20261224160000_atomic_financial_rpc_hardening.sql'),
      'utf8'
    );
    await db.exec(migrationSql);
  });

  afterAll(async () => {
    await db.close();
  });

  it('rejects unauthorized role, inactive actor, and cross-tenant caller with zero writes', async () => {
    await expect(
      db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_1, TENANT, COUNSELLOR_ID, 'REC-TEST-001'])
    ).rejects.toThrow(/Forbidden/);

    await expect(
      db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_1, TENANT, INACTIVE_ID, 'REC-TEST-001'])
    ).rejects.toThrow(/Unauthorized/);

    await expect(
      db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_1, OTHER_TENANT, ACTOR_ID, 'REC-TEST-001'])
    ).rejects.toThrow(/Unauthorized/);
  });

  it('atomically persists payment, receipt, fee account, and audit log with exact institute propagation', async () => {
    await db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4, $5)`, [
      PAY_ID_1,
      TENANT,
      ACTOR_ID,
      'REC-2026-900001',
      'Verified against bank statement',
    ]);

    const pay = (await db.query(`SELECT status, receipt_number, institute_id FROM public.payments WHERE id = $1`, [PAY_ID_1])).rows[0] as any;
    expect(pay.status).toBe('Approved');
    expect(pay.receipt_number).toBe('REC-2026-900001');
    expect(pay.institute_id).toBe('inst-myerp-hub');

    const rcpt = (await db.query(`SELECT amount, institute_id FROM public.receipts WHERE payment_id = $1`, [PAY_ID_1])).rows[0] as any;
    expect(Number(rcpt.amount)).toBe(15000);
    expect(rcpt.institute_id).toBe('inst-myerp-hub');

    const fa = (await db.query(`SELECT collected_amount, outstanding_balance, status FROM public.student_fee_accounts WHERE id = $1`, [FA_ID])).rows[0] as any;
    expect(Number(fa.collected_amount)).toBe(15000);
    expect(Number(fa.outstanding_balance)).toBe(15000);
    expect(fa.status).toBe('Partial');

    const aud = (await db.query(`SELECT action FROM public.audit_logs WHERE record_id = $1`, [PAY_ID_1])).rows;
    expect(aud).toHaveLength(1);
    expect((aud[0] as any).action).toBe('PAYMENT_APPROVED_ATOMIC');
  });

  it('rolls back completely when receipt_number collides with an existing receipt', async () => {
    await expect(
      db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_2, TENANT, ACTOR_ID, 'REC-2026-900001'])
    ).rejects.toThrow(/duplicate key|unique/i);

    const pay2 = (await db.query(`SELECT status, receipt_number FROM public.payments WHERE id = $1`, [PAY_ID_2])).rows[0] as any;
    expect(pay2.status).toBe('Pending Approval');
    expect(pay2.receipt_number).toBeNull();

    const fa = (await db.query(`SELECT collected_amount, outstanding_balance FROM public.student_fee_accounts WHERE id = $1`, [FA_ID])).rows[0] as any;
    expect(Number(fa.collected_amount)).toBe(15000);
    expect(Number(fa.outstanding_balance)).toBe(15000);
  });

  it('blocks repeated approval of an already approved payment', async () => {
    await expect(
      db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_1, TENANT, ACTOR_ID, 'REC-2026-900099'])
    ).rejects.toThrow(/already approved/i);
  });

  it('completes second approval atomically, propagates NULL institute_id from fee account, and marks account Paid', async () => {
    await db.query(`SELECT public.approve_payment_atomic($1, $2, $3, $4)`, [PAY_ID_2, TENANT, ACTOR_ID, 'REC-2026-900002']);

    const pay2 = (await db.query(`SELECT status, institute_id FROM public.payments WHERE id = $1`, [PAY_ID_2])).rows[0] as any;
    expect(pay2.status).toBe('Approved');
    expect(pay2.institute_id).toBe('inst-myerp-hub');

    const fa = (await db.query(`SELECT collected_amount, outstanding_balance, status FROM public.student_fee_accounts WHERE id = $1`, [FA_ID])).rows[0] as any;
    expect(Number(fa.collected_amount)).toBe(30000);
    expect(Number(fa.outstanding_balance)).toBe(0);
    expect(fa.status).toBe('Paid');
  });
});
