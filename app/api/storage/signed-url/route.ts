import { NextResponse, type NextRequest } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  authorizeStorageAccess,
  createSignedUrl,
  normalizeAndValidateStoragePath,
  StorageBucket,
  STORAGE_BUCKETS,
} from '@/lib/services/storage-service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.errorResponse) return auth.errorResponse;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request payload.' },
        { status: 400 }
      );
    }

    const { bucket, path, expiresInSeconds = 3600 } = body;

    if (!bucket || !path) {
      return NextResponse.json(
        { success: false, error: 'Missing required parameters: bucket and path' },
        { status: 400 }
      );
    }

    if (!STORAGE_BUCKETS[bucket as StorageBucket]) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid storage bucket: "${bucket}". Allowed buckets: ${Object.keys(STORAGE_BUCKETS).join(', ')}`,
        },
        { status: 400 }
      );
    }

    const pathCheck = normalizeAndValidateStoragePath(String(path));
    if (!pathCheck.valid) {
      return NextResponse.json(
        { success: false, error: pathCheck.error },
        { status: 400 }
      );
    }

    const accessCheck = authorizeStorageAccess(auth.user, bucket as StorageBucket, pathCheck.cleanPath, 'read');
    if (!accessCheck.allowed) {
      return NextResponse.json(
        { success: false, error: accessCheck.error },
        { status: accessCheck.status }
      );
    }

    const ttl = Math.min(86400, Math.max(60, Math.floor(Number(expiresInSeconds) || 3600)));
    const result = await createSignedUrl(bucket as StorageBucket, pathCheck.cleanPath, ttl);

    return NextResponse.json({
      success: true,
      bucket,
      path: pathCheck.cleanPath,
      expiresInSeconds: ttl,
      signedUrl: result.signedUrl,
      token: result.token,
      expiresAt: result.expiresAt,
    });
  } catch (err: any) {
    console.error('Error creating signed storage URL:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to generate signed storage URL' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(request.url);
    const bucketParam = searchParams.get('bucket');
    const pathParam = searchParams.get('path');
    const expiresInSeconds = Math.min(
      86400,
      Math.max(60, Math.floor(Number(searchParams.get('expiresIn') || searchParams.get('expiresInSeconds') || 3600)))
    );

    if (!bucketParam || !pathParam) {
      return NextResponse.json(
        { success: false, error: 'Missing required parameters: bucket and path' },
        { status: 400 }
      );
    }

    if (!STORAGE_BUCKETS[bucketParam as StorageBucket]) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid storage bucket: "${bucketParam}". Allowed buckets: ${Object.keys(STORAGE_BUCKETS).join(', ')}`,
        },
        { status: 400 }
      );
    }

    const pathCheck = normalizeAndValidateStoragePath(pathParam);
    if (!pathCheck.valid) {
      return NextResponse.json(
        { success: false, error: pathCheck.error },
        { status: 400 }
      );
    }

    const bucket = bucketParam as StorageBucket;
    const accessCheck = authorizeStorageAccess(auth.user, bucket, pathCheck.cleanPath, 'read');
    if (!accessCheck.allowed) {
      return NextResponse.json(
        { success: false, error: accessCheck.error },
        { status: accessCheck.status }
      );
    }

    const result = await createSignedUrl(bucket, pathCheck.cleanPath, expiresInSeconds);

    return NextResponse.json({
      success: true,
      bucket,
      path: pathCheck.cleanPath,
      expiresInSeconds,
      signedUrl: result.signedUrl,
      token: result.token,
      expiresAt: result.expiresAt,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to generate signed storage URL' },
      { status: 500 }
    );
  }
}

