import { spawnSync } from 'node:child_process';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersistentStorageAdapter } from '@/lib/services/persistent-storage-adapter';
import { GET as backupGET, POST as backupPOST } from '@/app/api/database/backup/route';

vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: vi.fn(async () => ({
    user: null,
    errorResponse: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
  })),
}));

describe('MST-001 Phase 0 — Containment & Isolation Security Tests', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('refuses to hydrate committed disk JSON when NODE_ENV=production and no LMS_TEST_STORAGE_DIR', () => {
    (process.env as any).NODE_ENV = 'production';
    delete process.env.LMS_TEST_STORAGE_DIR;
    const adapter = new PersistentStorageAdapter();
    expect(adapter.loadState()).toBeNull();
  });

  it('refuses to hydrate committed disk JSON when targeting production Supabase ref', () => {
    (process.env as any).NODE_ENV = 'development';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://tgohtdzwehhjfahtgovq.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key-live';
    delete process.env.LMS_TEST_STORAGE_DIR;
    const adapter = new PersistentStorageAdapter();
    expect(adapter.loadState()).toBeNull();
  });

  it('blocks unauthorized GET/POST /api/database/backup with 401', async () => {
    const getRes = await backupGET(new NextRequest('http://localhost/api/database/backup'));
    expect(getRes.status).toBe(401);

    const postRes = await backupPOST(
      new NextRequest('http://localhost/api/database/backup', { method: 'POST' })
    );
    expect(postRes.status).toBe(401);
  });

  it('staging scripts fail closed against production project tgohtdzwehhjfahtgovq', () => {
    const scripts = [
      'scripts/provision-staging-auth-users.mjs',
      'scripts/seed-staging-database.mjs',
      'scripts/verify-step3-synthetic-accounts.mjs',
    ];
    for (const s of scripts) {
      const res = spawnSync(process.execPath, [s], {
        env: {
          ...process.env,
          STAGING_SUPABASE_URL: 'https://tgohtdzwehhjfahtgovq.supabase.co',
          STAGING_SUPABASE_SERVICE_ROLE_KEY: 'dummy-key',
          STAGING_SUPABASE_ANON_KEY: 'dummy-anon',
        },
        encoding: 'utf8',
      });
      expect(res.status).not.toBe(0);
      expect(res.stderr + res.stdout).toMatch(/SAFETY BLOCK|tgohtdzwehhjfahtgovq/i);
    }
  });
});
