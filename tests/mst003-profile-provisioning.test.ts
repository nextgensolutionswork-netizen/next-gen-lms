import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/20261229130000_mst003_harden_profile_provisioning_trigger.sql'
);

describe('MST-003 — Privileged Profile Provisioning Hardening', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;

      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS crm_private;

      CREATE TABLE auth.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text,
        raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
        raw_user_meta_data jsonb DEFAULT '{}'::jsonb
      );

      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        email text NOT NULL,
        full_name text NOT NULL,
        role text NOT NULL,
        tenant_id text NOT NULL,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT NOW(),
        updated_at timestamptz NOT NULL DEFAULT NOW()
      );

      INSERT INTO public.profiles (id, email, full_name, role, tenant_id)
      VALUES ('00000000-0000-0000-0000-000000000001', 'existing@example.com', 'Existing Admin', 'super_admin', 'default');
    `);

    const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    await db.exec(sql);
  }, 30000);

  afterAll(async () => {
    if (db) await db.close();
  });

  it('migration SQL never reads raw_user_meta_data for role or tenant_id', () => {
    const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
    expect(sql).not.toMatch(/raw_user_meta_data\s*->>\s*'role'/i);
    expect(sql).not.toMatch(/raw_user_meta_data\s*->>\s*'tenant_id'/i);
    expect(sql).toContain("REVOKE ALL ON FUNCTION crm_private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("SET search_path = ''");
    expect(sql).toContain('SECURITY DEFINER');
  });

  it('ignores untrusted raw_user_meta_data role and tenant_id for all privileged roles', async () => {
    const privilegedRoles = [
      'super_admin',
      'admin',
      'accountant',
      'counsellor',
      'counsellor_lead',
      'trainer',
      'placement_coordinator',
      'support',
      'onboarding_team',
    ];

    for (const attemptedRole of privilegedRoles) {
      const email = `attacker+${attemptedRole}@example.com`;
      await db.query(
        `INSERT INTO auth.users (email, raw_app_meta_data, raw_user_meta_data)
         VALUES ($1, '{}'::jsonb, jsonb_build_object('role', $2::text, 'tenant_id', 'victim-tenant', 'full_name', 'Evil User'))`,
        [email, attemptedRole]
      );

      const res = await db.query<{ role: string; tenant_id: string; full_name: string }>(
        'SELECT role, tenant_id, full_name FROM public.profiles WHERE email = $1',
        [email]
      );
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0].role, `attemptedRole=${attemptedRole} must be downgraded to student`).toBe('student');
      expect(res.rows[0].tenant_id, `attemptedRole=${attemptedRole} must default tenant_id`).toBe('default');
      expect(res.rows[0].full_name).toBe('Evil User');
    }

    const existing = await db.query<{ role: string; tenant_id: string }>(
      "SELECT role, tenant_id FROM public.profiles WHERE id = '00000000-0000-0000-0000-000000000001'"
    );
    expect(existing.rows[0]).toEqual({ role: 'super_admin', tenant_id: 'default' });
  });

  it('honors trusted server-controlled raw_app_meta_data role and tenant_id', async () => {
    await db.exec(`
      INSERT INTO auth.users (email, raw_app_meta_data, raw_user_meta_data)
      VALUES (
        'staff@example.com',
        '{"role":"accountant","tenant_id":"tenant-alpha"}'::jsonb,
        '{"role":"super_admin","tenant_id":"evil-tenant","full_name":"Trusted Staff"}'::jsonb
      );
    `);
    const res = await db.query<{ role: string; tenant_id: string; full_name: string }>(
      "SELECT role, tenant_id, full_name FROM public.profiles WHERE email = 'staff@example.com'"
    );
    expect(res.rows[0]).toEqual({
      role: 'accountant',
      tenant_id: 'tenant-alpha',
      full_name: 'Trusted Staff',
    });
  });

  it('falls back to student/default for invalid role or blank tenant in raw_app_meta_data', async () => {
    await db.exec(`
      INSERT INTO auth.users (email, raw_app_meta_data, raw_user_meta_data)
      VALUES (
        'weird@example.com',
        '{"role":"root_god_mode","tenant_id":"   "}'::jsonb,
        '{"role":"super_admin","tenant_id":"evil-tenant"}'::jsonb
      );
    `);
    const res = await db.query<{ role: string; tenant_id: string }>(
      "SELECT role, tenant_id FROM public.profiles WHERE email = 'weird@example.com'"
    );
    expect(res.rows[0]).toEqual({ role: 'student', tenant_id: 'default' });
  });

  it('locks down EXECUTE privilege and search_path on crm_private.handle_new_auth_user()', async () => {
    const fnMeta = await db.query<{ prosecdef: boolean; proconfig: string[] }>(
      `SELECT p.prosecdef, p.proconfig
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'crm_private' AND p.proname = 'handle_new_auth_user'`
    );
    expect(fnMeta.rows[0].prosecdef).toBe(true);
    expect(fnMeta.rows[0].proconfig).toContain('search_path=""');

    const privs = await db.query<{ anon_exec: boolean; auth_exec: boolean }>(
      `SELECT
         has_function_privilege('anon', 'crm_private.handle_new_auth_user()', 'EXECUTE') AS anon_exec,
         has_function_privilege('authenticated', 'crm_private.handle_new_auth_user()', 'EXECUTE') AS auth_exec`
    );
    expect(privs.rows[0].anon_exec).toBe(false);
    expect(privs.rows[0].auth_exec).toBe(false);
  });
});
