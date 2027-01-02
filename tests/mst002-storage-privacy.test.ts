import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_BUCKETS, isSensitiveBucket, getStoragePublicUrl, type StorageBucket } from '@/lib/services/storage-service';

const mockAuthenticateApiRequest = vi.fn();
vi.mock('@/lib/auth/server-session', () => ({
  authenticateApiRequest: (...args: unknown[]) => mockAuthenticateApiRequest(...args),
}));

import { GET as storageProxyGet } from '@/app/api/storage/[bucket]/[...path]/route';

const SENSITIVE_BUCKETS: StorageBucket[] = [
  'payment-proofs',
  'student-photos',
  'resumes',
  'assignments',
  'doubt-attachments',
  'receipts',
  'screenshots',
  'documents',
];

const PROXY_AUTH_BUCKETS: StorageBucket[] = [
  'resumes',
  'assignments',
  'doubt-attachments',
  'receipts',
  'screenshots',
  'documents',
];

describe('MST-002 — Storage Privacy & Anonymous Access Denial', () => {
  beforeEach(() => {
    mockAuthenticateApiRequest.mockReset();
    mockAuthenticateApiRequest.mockResolvedValue({
      user: null,
      errorResponse: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    });
  });

  it('marks all sensitive document buckets as private (public: false) and keeps avatars public', () => {
    for (const bucket of SENSITIVE_BUCKETS) {
      expect(STORAGE_BUCKETS[bucket].public, `${bucket} must be private`).toBe(false);
      expect(isSensitiveBucket(bucket), `${bucket} must be flagged sensitive`).toBe(true);
    }
    expect(STORAGE_BUCKETS.avatars.public).toBe(true);
    expect(isSensitiveBucket('avatars')).toBe(false);
  });

  it('returns proxy path for private buckets in getStoragePublicUrl()', () => {
    for (const bucket of SENSITIVE_BUCKETS) {
      expect(getStoragePublicUrl(bucket, 'owner/sample.pdf')).toBe(`/api/storage/${bucket}/owner/sample.pdf`);
    }
  });

  it('denies unauthenticated GET /api/storage/[bucket]/[...path] with HTTP 401 for all private buckets', async () => {
    for (const bucket of PROXY_AUTH_BUCKETS) {
      const req = new NextRequest(`http://localhost:3000/api/storage/${bucket}/student-1/file.pdf`);
      const res = await storageProxyGet(req, {
        params: Promise.resolve({ bucket, path: ['student-1', 'file.pdf'] }),
      });
      expect(res.status, `${bucket} must reject anonymous access with 401`).toBe(401);
    }
  });

  it('blocks direct access to server-only buckets (payment-proofs, student-photos) with HTTP 403', async () => {
    for (const bucket of ['payment-proofs', 'student-photos'] as StorageBucket[]) {
      const req = new NextRequest(`http://localhost:3000/api/storage/${bucket}/tenant/file.png`);
      const res = await storageProxyGet(req, {
        params: Promise.resolve({ bucket, path: ['tenant', 'file.png'] }),
      });
      expect(res.status, `${bucket} must block direct proxy access with 403`).toBe(403);
    }
  });

  it('allows unauthenticated requests through the auth gate for public avatars bucket', async () => {
    const req = new NextRequest('http://localhost:3000/api/storage/avatars/missing-avatar-mst002.png');
    const res = await storageProxyGet(req, {
      params: Promise.resolve({ bucket: 'avatars', path: ['missing-avatar-mst002.png'] }),
    });
    expect(res.status).toBe(404);
    expect(mockAuthenticateApiRequest).not.toHaveBeenCalled();
  });

  it('validates supabase/storage_setup.sql drops legacy anonymous policies and hardens sensitive buckets', () => {
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/storage_setup.sql'), 'utf8');
    expect(sql).toContain('DROP POLICY IF EXISTS "Public can view active storage objects" ON storage.objects;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Authenticated users can upload storage objects" ON storage.objects;');
    expect(sql).toContain("'documents'");
    expect(sql).toContain("'payment-proofs'");
    expect(sql).toContain("'student-photos'");
  });

  it('applies MST-002 migration cleanly in PGlite and enforces private buckets + removes legacy anon policies', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END $$;
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE SCHEMA IF NOT EXISTS storage;
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid; $$;
        CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb; $$;

        CREATE TABLE storage.buckets (
          id text PRIMARY KEY,
          name text NOT NULL,
          public boolean NOT NULL DEFAULT false,
          file_size_limit bigint,
          allowed_mime_types text[]
        );
        CREATE TABLE storage.objects (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          bucket_id text NOT NULL,
          name text NOT NULL,
          owner uuid
        );
        ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
        GRANT USAGE ON SCHEMA storage TO anon, authenticated;
        GRANT SELECT, INSERT ON storage.objects TO anon, authenticated;

        INSERT INTO storage.buckets (id, name, public) VALUES
          ('assignments', 'assignments', true),
          ('avatars', 'avatars', true),
          ('doubt-attachments', 'doubt-attachments', true),
          ('receipts', 'receipts', false),
          ('resumes', 'resumes', false),
          ('screenshots', 'screenshots', true);

        CREATE POLICY "Public can view active storage objects" ON storage.objects FOR SELECT USING (true);
        CREATE POLICY "Authenticated users can upload storage objects" ON storage.objects FOR INSERT WITH CHECK (true);

        INSERT INTO storage.objects (bucket_id, name) VALUES
          ('receipts', 'stu-1/receipt.pdf'),
          ('resumes', 'stu-1/resume.pdf'),
          ('screenshots', 'stu-1/error.png'),
          ('documents', 'stu-1/aadhaar.pdf');
      `);

      const migrationSql = fs.readFileSync(
        path.resolve(process.cwd(), 'supabase/migrations/20261229120000_mst002_harden_storage_buckets_and_rls.sql'),
        'utf8'
      );
      await db.exec(migrationSql);

      // Verify all sensitive buckets are private and avatars remains public
      const bucketsRes = await db.query<{ id: string; public: boolean }>(
        'SELECT id, public FROM storage.buckets ORDER BY id;'
      );
      const bucketMap = new Map(bucketsRes.rows.map((r) => [r.id, r.public]));
      for (const bucket of SENSITIVE_BUCKETS) {
        expect(bucketMap.get(bucket), `${bucket} must be public=false after migration`).toBe(false);
      }
      expect(bucketMap.get('avatars')).toBe(true);

      // Verify legacy anonymous bypass policies are dropped
      const policiesRes = await db.query<{ policyname: string }>(
        "SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';"
      );
      const policyNames = policiesRes.rows.map((r) => r.policyname);
      expect(policyNames).not.toContain('Public can view active storage objects');
      expect(policyNames).not.toContain('Authenticated users can upload storage objects');
      expect(policyNames).toContain('payment_proofs_server_only');
      expect(policyNames).toContain('student_photos_server_only');
      expect(policyNames).toContain('Authorized Documents Read Policy');

      // Verify existing objects are preserved (non-destructive)
      const totalRes = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM storage.objects;');
      expect(Number(totalRes.rows[0].count)).toBe(4);

      // Verify anon sees 0 sensitive objects and cannot insert into sensitive buckets
      await db.exec('SET ROLE anon;');
      const anonRes = await db.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM storage.objects WHERE bucket_id <> 'avatars';"
      );
      expect(Number(anonRes.rows[0].count)).toBe(0);
      await expect(
        db.exec("INSERT INTO storage.objects (bucket_id, name) VALUES ('receipts', 'anon/fake.pdf');")
      ).rejects.toThrow(/row-level security/i);
    } finally {
      await db.close();
    }
  });
});
