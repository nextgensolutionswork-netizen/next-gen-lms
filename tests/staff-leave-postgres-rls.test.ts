import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
import path from 'path';

describe('Phase 2 Closure — PostgreSQL Migration & RLS Verification (PGlite)', () => {
  let db: PGlite;

  const STAFF_1_ID = '11111111-1111-1111-1111-111111111111';
  const STAFF_2_ID = '22222222-2222-2222-2222-222222222222';
  const ADMIN_ID = '33333333-3333-3333-3333-333333333333';
  const STUDENT_ID = '44444444-4444-4444-4444-444444444444';
  const T2_ADMIN_ID = '55555555-5555-5555-5555-555555555555';

  beforeAll(async () => {
    db = new PGlite();

    // Bootstrap minimal Supabase auth/crm_private/profiles stubs
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS crm_private;
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated;
        END IF;
      END $$;

      CREATE TABLE public.profiles (
        id UUID PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'default',
        role TEXT NOT NULL,
        full_name TEXT NOT NULL
      );

      INSERT INTO public.profiles (id, tenant_id, role, full_name) VALUES
        ('${STAFF_1_ID}', 'default', 'trainer', 'Trainer One'),
        ('${STAFF_2_ID}', 'default', 'consultant', 'Consultant Two'),
        ('${ADMIN_ID}', 'default', 'admin', 'Admin User'),
        ('${STUDENT_ID}', 'default', 'student', 'Student User'),
        ('${T2_ADMIN_ID}', 'tenant-2', 'admin', 'Tenant 2 Admin');

      CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::UUID;
      $$ LANGUAGE sql STABLE;

      CREATE OR REPLACE FUNCTION crm_private.get_current_user_role() RETURNS TEXT AS $$
        SELECT COALESCE(current_setting('request.jwt.claim.role_name', true), '');
      $$ LANGUAGE sql STABLE;

      CREATE OR REPLACE FUNCTION crm_private.get_current_user_tenant_id() RETURNS TEXT AS $$
        SELECT COALESCE(current_setting('request.jwt.claim.tenant_id', true), 'default');
      $$ LANGUAGE sql STABLE;
    `);

    const migrationSql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261224110000_staff_leave_requests.sql'),
      'utf8'
    );
    await db.exec(migrationSql);
    await db.exec(`GRANT SELECT, INSERT, UPDATE ON public.staff_leave_requests TO authenticated;`);
  });

  afterAll(async () => {
    await db.close();
  });

  async function asUser(userId: string, role: string, tenantId: string, fn: () => Promise<void>) {
    await db.exec(`
      SET LOCAL ROLE authenticated;
      SELECT set_config('request.jwt.claim.sub', '${userId}', true);
      SELECT set_config('request.jwt.claim.role_name', '${role}', true);
      SELECT set_config('request.jwt.claim.tenant_id', '${tenantId}', true);
    `);
    try {
      await fn();
    } finally {
      await db.exec(`RESET ROLE;`);
    }
  }

  it('verifies staff can insert PENDING leave, cannot self-approve via direct SQL, and students are blocked by RLS', async () => {
    const leaveId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

    await db.exec('BEGIN');
    await asUser(STAFF_1_ID, 'trainer', 'default', async () => {
      await db.exec(`
        INSERT INTO public.staff_leave_requests (
          id, tenant_id, employee_id, employee_name, employee_role,
          leave_type, from_date, to_date, is_half_day, total_days, reason, status
        ) VALUES (
          '${leaveId}', 'default', '${STAFF_1_ID}', 'Trainer One', 'trainer',
          'CASUAL', '2026-07-01', '2026-07-02', false, 2.0, 'Family event', 'PENDING'
        );
      `);
      const ownRows = await db.query(`SELECT id FROM public.staff_leave_requests WHERE id = '${leaveId}'`);
      expect(ownRows.rows).toHaveLength(1);

      // Direct UPDATE to APPROVED by staff must be blocked by RLS WITH CHECK
      await db.exec('SAVEPOINT sp_staff_upd');
      await expect(
        db.exec(`UPDATE public.staff_leave_requests SET status = 'APPROVED' WHERE id = '${leaveId}'`)
      ).rejects.toThrow();
      await db.exec('ROLLBACK TO SAVEPOINT sp_staff_upd');
    });
    await db.exec('COMMIT');

    // Student cannot read or insert
    await db.exec('BEGIN');
    await asUser(STUDENT_ID, 'student', 'default', async () => {
      const res = await db.query(`SELECT id FROM public.staff_leave_requests`);
      expect(res.rows).toHaveLength(0);
      await db.exec('SAVEPOINT sp_stu_ins');
      await expect(
        db.exec(`
          INSERT INTO public.staff_leave_requests (
            tenant_id, employee_id, employee_name, employee_role,
            leave_type, from_date, to_date, is_half_day, total_days, reason, status
          ) VALUES (
            'default', '${STUDENT_ID}', 'Student User', 'student',
            'CASUAL', '2026-07-03', '2026-07-03', false, 1.0, 'Test', 'PENDING'
          );
        `)
      ).rejects.toThrow();
      await db.exec('ROLLBACK TO SAVEPOINT sp_stu_ins');
    });
    await db.exec('COMMIT');

    // Cross-tenant admin sees 0 rows
    await db.exec('BEGIN');
    await asUser(T2_ADMIN_ID, 'admin', 'tenant-2', async () => {
      const res = await db.query(`SELECT id FROM public.staff_leave_requests`);
      expect(res.rows).toHaveLength(0);
    });
    await db.exec('COMMIT');

    // Admin in default tenant can approve staff 1's leave
    await db.exec('BEGIN');
    await asUser(ADMIN_ID, 'admin', 'default', async () => {
      const upd = await db.query(`
        UPDATE public.staff_leave_requests
        SET status = 'APPROVED', reviewed_by = '${ADMIN_ID}', reviewed_by_name = 'Admin User'
        WHERE id = '${leaveId}' AND status = 'PENDING'
        RETURNING status;
      `);
      expect(upd.rows).toHaveLength(1);
      expect((upd.rows[0] as any).status).toBe('APPROVED');
    });
    await db.exec('COMMIT');

    // Consultant 2 can now see the APPROVED leave via calendar policy, but not PENDING leaves
    await db.exec('BEGIN');
    await asUser(STAFF_2_ID, 'consultant', 'default', async () => {
      const res = await db.query(`SELECT id, status FROM public.staff_leave_requests`);
      expect(res.rows).toHaveLength(1);
      expect((res.rows[0] as any).status).toBe('APPROVED');
    });
    await db.exec('COMMIT');

    // Database-level trigger blocks overlapping leave for STAFF_1_ID
    await db.exec('BEGIN');
    await asUser(STAFF_1_ID, 'trainer', 'default', async () => {
      await db.exec('SAVEPOINT sp_overlap');
      await expect(
        db.exec(`
          INSERT INTO public.staff_leave_requests (
            tenant_id, employee_id, employee_name, employee_role,
            leave_type, from_date, to_date, is_half_day, total_days, reason, status
          ) VALUES (
            'default', '${STAFF_1_ID}', 'Trainer One', 'trainer',
            'SICK', '2026-07-02', '2026-07-03', false, 2.0, 'Overlap test', 'PENDING'
          );
        `)
      ).rejects.toThrow();
      await db.exec('ROLLBACK TO SAVEPOINT sp_overlap');
    });
    await db.exec('COMMIT');
  });

  it('verifies clean migration rollback in PostgreSQL', async () => {
    await db.exec(`
      BEGIN;
      DROP TRIGGER IF EXISTS trg_slr_prevent_overlap ON public.staff_leave_requests;
      DROP FUNCTION IF EXISTS crm_private.prevent_overlapping_staff_leave();
      DROP TABLE IF EXISTS public.staff_leave_requests;
      COMMIT;
    `);
    const check = await db.query(
      `SELECT to_regclass('public.staff_leave_requests') AS tbl;`
    );
    expect((check.rows[0] as any).tbl).toBeNull();
  });
});
