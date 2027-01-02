import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('MST-034 — Atomic Bank Preset Lifecycle Closure Contract', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20261231153000_mst034_atomic_bank_preset_lifecycle.sql'
  );
  const rollbackPath = path.resolve(
    process.cwd(),
    'supabase/rollbacks/20261231153000_mst034_atomic_bank_preset_lifecycle_rollback.sql'
  );
  const routePath = path.resolve(process.cwd(), 'app/api/settings/bank-accounts/route.ts');

  it('forward migration defines least-privilege SECURITY DEFINER atomic RPC with row locking and composite PK idempotency', () => {
    const sql = readFileSync(migrationPath, 'utf8');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.commit_bank_preset_lifecycle_transition');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain('SET search_path = public, pg_temp');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain('ON CONFLICT (tenant_id, actor_id, key) DO UPDATE');
    expect(sql).toContain('INSERT INTO public.audit_logs');
    expect(sql).toContain('FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('TO service_role;');
  });

  it('rollback migration drops the atomic RPC without restoring insecure grants', () => {
    const sql = readFileSync(rollbackPath, 'utf8');
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.commit_bank_preset_lifecycle_transition');
    expect(sql).not.toContain('GRANT EXECUTE');
    expect(sql).not.toContain('Public can view');
  });

  it('live POST /api/settings/bank-accounts routes exclusively through the atomic RPC with no sequential fallback', () => {
    const src = readFileSync(routePath, 'utf8');
    expect(src).toContain("db.rpc('commit_bank_preset_lifecycle_transition'");
    expect(src).not.toContain("db.from('audit_logs').insert");
    expect(src).toContain('Array.isArray(body)');
    expect(src).toContain('private, no-store');
  });
});
