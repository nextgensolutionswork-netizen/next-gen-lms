import { NextResponse, type NextRequest } from 'next/server';
import {
  verifySignedUrlToken,
  isStorageSigningConfigured,
  STORAGE_BUCKETS,
  StorageBucket,
} from '@/lib/services/storage-service';
import { getDb, isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    // MST-014: Reject duplicate security-sensitive query parameters
    for (const key of ['bucket', 'path', 'expires', 'signature']) {
      if (searchParams.getAll(key).length > 1) {
        return NextResponse.json(
          { success: false, error: 'Malformed signed URL: duplicate security parameters' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    }

    const bucket = searchParams.get('bucket') || '';
    const path = searchParams.get('path') || '';
    const expiresRaw = searchParams.get('expires') || '';
    const signature = searchParams.get('signature') || '';

    if (!bucket || !path || !expiresRaw || !signature) {
      return NextResponse.json(
        { success: false, error: 'Malformed signed URL: missing security parameters' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    if (!/^\d+$/.test(expiresRaw)) {
      return NextResponse.json(
        { success: false, error: 'Malformed signed URL: invalid expiration parameter' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    const expires = Number(expiresRaw);
    if (!Number.isSafeInteger(expires) || expires <= 0) {
      return NextResponse.json(
        { success: false, error: 'Malformed signed URL: invalid expiration parameter' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    if (!STORAGE_BUCKETS[bucket as StorageBucket]) {
      return NextResponse.json(
        { success: false, error: `Invalid storage bucket "${bucket}"` },
        { status: 400 }
      );
    }

    // MST-013: Enforce dedicated endpoints for payment proofs and student photos
    if (bucket === 'payment-proofs' || bucket === 'student-photos') {
      return NextResponse.json(
        {
          success: false,
          error:
            bucket === 'payment-proofs'
              ? 'Use the authenticated payment proof endpoint (/api/fees/proof).'
              : 'Use the authenticated student photo endpoint (/api/students/photo).',
        },
        { status: 403, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
      );
    }

    // MST-013: Reject path traversal / encoded traversal / backslashes / null bytes
    if (path.includes('\0') || path.includes('\\') || path.includes('://')) {
      return NextResponse.json(
        { success: false, error: 'Invalid storage object path' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    let decodedPath = path;
    for (let i = 0; i < 3; i++) {
      try {
        const next = decodeURIComponent(decodedPath);
        if (next === decodedPath) break;
        decodedPath = next;
      } catch {
        return NextResponse.json(
          { success: false, error: 'Invalid storage object path' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    }
    if (
      decodedPath.includes('\0') ||
      decodedPath.includes('\\') ||
      decodedPath.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      return NextResponse.json(
        { success: false, error: 'Invalid storage object path' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    // MST-014: Fail closed when custom signing secret is not securely configured
    if (!isStorageSigningConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Signed storage access is currently unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
      );
    }

    const isValid = verifySignedUrlToken(bucket, path, expires, signature);
    if (!isValid) {
      const now = Math.floor(Date.now() / 1000);
      if (now > expires) {
        return NextResponse.json(
          { success: false, error: 'Signed storage URL has expired. Please request a new signed link.' },
          { status: 403 }
        );
      }
      return NextResponse.json(
        { success: false, error: 'Invalid or forged signed storage URL signature' },
        { status: 403 }
      );
    }

    // In live Supabase mode, redirect to the authenticated storage object or stream
    if (isLiveSupabaseEnabled()) {
      try {
        const db = getDb();
        const { data, error } = await db.storage.from(bucket).download(path);
        if (error) throw error;
        if (data) {
          const buffer = Buffer.from(await data.arrayBuffer());
          const contentType = data.type || 'application/octet-stream';
          return new NextResponse(buffer, {
            status: 200,
            headers: {
              'Content-Type': contentType,
              'Content-Disposition': `inline; filename="${path.split('/').pop() || 'download'}"`,
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
      } catch (err: any) {
        console.warn(`Supabase stream failed for signed [${bucket}/${path}]:`, err?.message || err);
      }
    }

    // In sandbox / mock mode: return JSON verification metadata or simulated binary payload
    return NextResponse.json(
      {
        success: true,
        message: 'Signed URL verified and authenticated successfully',
        bucket,
        path,
        expiresAt: new Date(expires * 1000).toISOString(),
        verified: true,
        authenticatedAccess: true,
      },
      { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } }
    );
  } catch (err: any) {
    console.error('Error verifying signed storage URL:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error verifying signed URL' },
      { status: 500 }
    );
  }
}
