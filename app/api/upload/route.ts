import { NextResponse, type NextRequest } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import {
  generateStoragePath,
  StorageBucket,
  STORAGE_BUCKETS,
  validateFile,
} from '@/lib/services/storage-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { checkRateLimit, validateCsrfOrigin, getClientIp } from '@/lib/security/rate-limiter';

export async function POST(request: NextRequest) {
  try {
    // 1. Validate CSRF Origin
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request origin or CSRF verification failed' },
        { status: 403 }
      );
    }

    // 2. Sliding window rate limiting per IP
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`upload:${clientIp}`, 30, 60);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'Rate limit exceeded for file uploads. Please try again later.',
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateCheck.resetSeconds),
            'X-RateLimit-Limit': '30',
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(rateCheck.resetSeconds),
          },
        }
      );
    }
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const bucket = (formData.get('bucket') as StorageBucket) || 'screenshots';
    if (bucket === 'payment-proofs') return NextResponse.json({ success: false, error: 'Use the authenticated payment proof endpoint.' }, { status: 403 });
    const entityId = (formData.get('entityId') as string) || undefined;

    if (!file) {
      return NextResponse.json(
        { success: false, error: 'No file was provided in the upload request' },
        { status: 400 }
      );
    }

    if (!STORAGE_BUCKETS[bucket]) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid bucket "${bucket}". Allowed buckets: ${Object.keys(STORAGE_BUCKETS).join(', ')}`,
        },
        { status: 400 }
      );
    }

    // Pre-validate file size and type
    const validation = validateFile(
      {
        name: file.name,
        size: file.size,
        type: file.type,
      },
      bucket
    );

    if (!validation.valid) {
      return NextResponse.json(
        { success: false, error: validation.error },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const storagePath = generateStoragePath(bucket, file.name, entityId);
    const mimeType = file.type || 'application/octet-stream';

    if (isLiveSupabaseEnabled()) {
      try {
        const admin = createAdminClient();
        const isPublic = STORAGE_BUCKETS[bucket].public;
        let { data, error } = await admin.storage
          .from(bucket)
          .upload(storagePath, buffer, {
            contentType: mimeType,
            upsert: true,
          });

        if (
          error &&
          (/bucket\s*not\s*found/i.test(error.message || '') ||
            (error as any)?.statusCode === '404' ||
            (error as any)?.status === 404)
        ) {
          await admin.storage.createBucket(bucket, { public: isPublic });
          const retry = await admin.storage
            .from(bucket)
            .upload(storagePath, buffer, {
              contentType: mimeType,
              upsert: true,
            });
          data = retry.data;
          error = retry.error;
        }

        if (error || !data?.path) {
          console.error(`Admin Supabase upload to [${bucket}] failed:`, error?.message || 'no object path returned');
          return NextResponse.json(
            { success: false, error: 'Storage upload failed. Please try again.' },
            { status: 502 }
          );
        }

        const url = `/api/storage/${bucket}/${data.path}`;
        return NextResponse.json({
          success: true,
          url,
          path: data.path,
          fileName: file.name,
          size: file.size,
          mimeType,
          isMock: false,
        });
      } catch (err: any) {
        console.error(`Admin Supabase upload to [${bucket}] threw an error:`, err?.message || err);
        return NextResponse.json(
          { success: false, error: 'Storage upload failed. Please try again.' },
          { status: 502 }
        );
      }
    }

    // Local storage fallback so /api/storage/[bucket]/[...path] can serve the uploaded file
    const localFile = path.resolve(os.tmpdir(), 'next-gen-lms-storage', bucket, ...storagePath.split('/'));
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    await fs.writeFile(localFile, buffer);

    return NextResponse.json({
      success: true,
      url: `/api/storage/${bucket}/${storagePath}`,
      path: storagePath,
      fileName: file.name,
      size: file.size,
      mimeType,
      isMock: true,
    });
  } catch (err: any) {
    console.error('File upload API error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error processing file upload' },
      { status: 500 }
    );
  }
}
