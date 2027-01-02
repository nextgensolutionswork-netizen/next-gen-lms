import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

describe('MST-015 — Live Storage Upload Fails Closed (No Mock Success)', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock('@/lib/supabase/db');
    vi.doUnmock('@/lib/supabase/admin');
    vi.restoreAllMocks();
  });

  const makeUploadRequest = (bucket = 'documents') => {
    const formData = new FormData();
    formData.append('file', new Blob(['synthetic pdf'], { type: 'application/pdf' }), 'sample.pdf');
    formData.append('bucket', bucket);
    return new NextRequest('http://localhost:3000/api/upload', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'x-forwarded-for': `10.0.15.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: formData,
    });
  };

  it('uploadFile() rejects when live Supabase returns an upload error (never returns isMock: true)', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
      getDb: () => ({
        storage: {
          from: () => ({
            upload: async () => ({ data: null, error: { message: 'storage quota exceeded' } }),
          }),
        },
      }),
    }));

    const { uploadFile } = await import('@/lib/services/storage-service');
    await expect(
      uploadFile({
        bucket: 'documents',
        file: Buffer.from('synthetic pdf'),
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow(/Storage upload failed.*storage quota exceeded/i);
  });

  it('uploadFile() rejects when live Supabase upload throws a network error', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
      getDb: () => ({
        storage: {
          from: () => ({
            upload: async () => {
              throw new Error('network timeout');
            },
          }),
        },
      }),
    }));

    const { uploadFile } = await import('@/lib/services/storage-service');
    await expect(
      uploadFile({
        bucket: 'documents',
        file: Buffer.from('synthetic pdf'),
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow(/network timeout/i);
  });

  it('uploadFile() rejects when live Supabase returns no object path', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
      getDb: () => ({
        storage: {
          from: () => ({
            upload: async () => ({ data: null, error: null }),
          }),
        },
      }),
    }));

    const { uploadFile } = await import('@/lib/services/storage-service');
    await expect(
      uploadFile({
        bucket: 'documents',
        file: Buffer.from('synthetic pdf'),
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow(/no object path returned/i);
  });

  it('uploadFile() succeeds with isMock: false when live Supabase upload succeeds', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
      getDb: () => ({
        storage: {
          from: () => ({
            upload: async (_p: string) => ({ data: { path: 'gen/doc.pdf' }, error: null }),
            createSignedUrl: async () => ({ data: { signedUrl: 'https://example.supabase.co/signed?token=abc' }, error: null }),
            getPublicUrl: () => ({ data: { publicUrl: 'https://example.supabase.co/public/doc.pdf' } }),
          }),
        },
      }),
    }));

    const { uploadFile } = await import('@/lib/services/storage-service');
    const result = await uploadFile({
      bucket: 'documents',
      file: Buffer.from('synthetic pdf'),
      fileName: 'doc.pdf',
      contentType: 'application/pdf',
    });
    expect(result.isMock).toBe(false);
    expect(result.path).toBe('gen/doc.pdf');
  });

  it('POST /api/upload returns 502 (never mock success) when live Supabase returns an error', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        storage: {
          from: () => ({
            upload: async () => ({ data: null, error: { message: 'permission denied' } }),
          }),
        },
      }),
    }));

    const { POST } = await import('@/app/api/upload/route');
    const res = await POST(makeUploadRequest('documents'));
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.success).toBe(false);
  });

  it('POST /api/upload returns 502 (never mock success) when live Supabase throws', async () => {
    vi.doMock('@/lib/supabase/db', () => ({
      isLiveSupabaseEnabled: () => true,
    }));
    vi.doMock('@/lib/supabase/admin', () => ({
      createAdminClient: () => ({
        storage: {
          from: () => ({
            upload: async () => {
              throw new Error('connection reset');
            },
          }),
        },
      }),
    }));

    const { POST } = await import('@/app/api/upload/route');
    const res = await POST(makeUploadRequest('documents'));
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.success).toBe(false);
  });
});
