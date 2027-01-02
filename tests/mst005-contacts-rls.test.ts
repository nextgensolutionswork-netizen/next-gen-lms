import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/20261230150000_mst005_harden_contacts_rls.sql'
);

const USERS = {
  superAdmin: '00000000-0000-0000-0000-000000000001',
  t1Counsellor: '00000000-0000-0000-0000-000000000002',
  t2Counsellor: '00000000-0000-0000-0000-000000000003',
  t1Student: '00000000-0000-0000-0000-000000000004',
  inactiveStaff: '00000000-0000-0000-0000-000000000005',
};

const CONTACTS = {
  t1StudentContact: '10000000-0000-0000-0000-000000000001',
  t1OtherContact: '10000000-0000-0000-0000-000000000002',
  t2Contact: '20000000-0000-0000-0000-000000000001',
};

async function setSession(db: PGlite, role: 'anon' | 'authenticated', uid?: string) {
  await db.exec('RESET ROLE;');
  if (uid) {
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false);`, [uid]);
  } else {
    await db.exec(`SELECT set_config('request.jwt.claim.sub', '', false);`);
  }
  await db.exec(`SET ROLE ${role};`);
}

describe('MST-005 — Contacts Master Table Tenant RLS Hardening', () => {
  let db: PGlite;
  let migrationSql: string;

  beforeAll(async () => {
    migrationSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    db = new PGlite();

    // 1. First verify clean no-op when public.contacts does not exist
    await db.exec(migrationSql);

    // 2. Now simulate origin/main schema with vulnerable contacts_authenticated_access policy
    await db.exec(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;

      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;

      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        role text NOT NULL,
        tenant_id text NOT NULL,
        is_active boolean NOT NULL DEFAULT true
      );

      CREATE TABLE public.contacts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id text NOT NULL DEFAULT 'default',
        full_name text NOT NULL
      );

      CREATE TABLE public.students (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL
      );

      ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
      CREATE POLICY contacts_authenticated_access
        ON public.contacts FOR ALL TO authenticated USING (true) WITH CHECK (true);

      GRANT USAGE ON SCHEMA public TO anon, authenticated;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.contacts TO authenticated;
      GRANT SELECT ON public.profiles, public.students TO authenticated;
      GRANT SELECT ON public.contacts TO anon;

      INSERT INTO public.profiles (id, role, tenant_id, is_active) VALUES
        ('${USERS.superAdmin}', 'super_admin', 'default', true),
        ('${USERS.t1Counsellor}', 'counsellor', 'tenant-1', true),
        ('${USERS.t2Counsellor}', 'counsellor', 'tenant-2', true),
        ('${USERS.t1Student}', 'student', 'tenant-1', true),
        ('${USERS.inactiveStaff}', 'admin', 'tenant-1', false);

      INSERT INTO public.contacts (id, tenant_id, full_name) VALUES
        ('${CONTACTS.t1StudentContact}', 'tenant-1', 'T1 Student Self'),
        ('${CONTACTS.t1OtherContact}', 'tenant-1', 'T1 Other Contact'),
        ('${CONTACTS.t2Contact}', 'tenant-2', 'T2 Contact');

      INSERT INTO public.students (user_id, contact_id) VALUES
        ('${USERS.t1Student}', '${CONTACTS.t1StudentContact}');
    `);

    // 3. Apply MST-005 hardening migration over vulnerable schema
    await db.exec(migrationSql);
  }, 30000);

  afterAll(async () => {
    if (db) await db.close();
  });

  it('drops the insecure contacts_authenticated_access policy and preserves existing rows', async () => {
    await db.exec('RESET ROLE;');
    const policies = await db.query<{ policyname: string }>(
      "SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'contacts';"
    );
    const names = policies.rows.map((r) => r.policyname);
    expect(names).not.toContain('contacts_authenticated_access');
    expect(names).toContain('contacts_tenant_staff_select');
    expect(names).toContain('contacts_tenant_staff_insert');
    expect(names).toContain('contacts_tenant_staff_update');
    expect(names).toContain('contacts_super_admin_delete');

    const count = await db.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM public.contacts;');
    expect(Number(count.rows[0].c)).toBe(3);
  });

  it('denies anonymous SELECT on public.contacts', async () => {
    await setSession(db, 'anon');
    const res = await db.query('SELECT id FROM public.contacts;');
    expect(res.rows).toHaveLength(0);
  });

  it('allows same-tenant staff to read and write own tenant, but denies cross-tenant reads, inserts, updates, and deletes', async () => {
    await setSession(db, 'authenticated', USERS.t1Counsellor);

    // SELECT: sees only tenant-1 (2 rows)
    const sel = await db.query<{ id: string; tenant_id: string }>('SELECT id, tenant_id FROM public.contacts ORDER BY id;');
    expect(sel.rows.every((r) => r.tenant_id === 'tenant-1')).toBe(true);
    expect(sel.rows).toHaveLength(2);

    // INSERT into tenant-1: allowed
    await db.query(
      "INSERT INTO public.contacts (id, tenant_id, full_name) VALUES ('10000000-0000-0000-0000-000000000099', 'tenant-1', 'T1 New');"
    );

    // INSERT into tenant-2: denied
    await expect(
      db.query(
        "INSERT INTO public.contacts (id, tenant_id, full_name) VALUES ('20000000-0000-0000-0000-000000000099', 'tenant-2', 'Spoofed');"
      )
    ).rejects.toThrow(/row-level security/i);

    // UPDATE tenant-1 row to move it to tenant-2: denied
    await expect(
      db.query(`UPDATE public.contacts SET tenant_id = 'tenant-2' WHERE id = '${CONTACTS.t1OtherContact}';`)
    ).rejects.toThrow(/row-level security/i);

    // UPDATE tenant-2 row: affects 0 rows
    const updCross = await db.query(
      `UPDATE public.contacts SET full_name = 'Hacked' WHERE id = '${CONTACTS.t2Contact}' RETURNING id;`
    );
    expect(updCross.rows).toHaveLength(0);

    // DELETE denied for non-super_admin
    const delRes = await db.query(
      `DELETE FROM public.contacts WHERE id = '10000000-0000-0000-0000-000000000099' RETURNING id;`
    );
    expect(delRes.rows).toHaveLength(0);
  });

  it('restricts students to their own linked contact and denies all writes', async () => {
    await setSession(db, 'authenticated', USERS.t1Student);
    const sel = await db.query<{ id: string }>('SELECT id FROM public.contacts;');
    expect(sel.rows).toEqual([{ id: CONTACTS.t1StudentContact }]);

    await expect(
      db.query("INSERT INTO public.contacts (tenant_id, full_name) VALUES ('tenant-1', 'Unauthorized');")
    ).rejects.toThrow(/row-level security/i);
  });

  it('denies inactive staff all reads and writes', async () => {
    await setSession(db, 'authenticated', USERS.inactiveStaff);
    const sel = await db.query('SELECT id FROM public.contacts;');
    expect(sel.rows).toHaveLength(0);

    await expect(
      db.query("INSERT INTO public.contacts (tenant_id, full_name) VALUES ('tenant-1', 'Inactive Write');")
    ).rejects.toThrow(/row-level security/i);
  });

  it('allows active super_admin full cross-tenant management including delete', async () => {
    await setSession(db, 'authenticated', USERS.superAdmin);
    const sel = await db.query('SELECT id FROM public.contacts;');
    expect(sel.rows.length).toBeGreaterThanOrEqual(4);

    const del = await db.query(
      "DELETE FROM public.contacts WHERE id = '10000000-0000-0000-0000-000000000099' RETURNING id;"
    );
    expect(del.rows).toHaveLength(1);
  });
});
