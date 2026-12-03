import { NextResponse, type NextRequest } from 'next/server';
import {
  normalizeAndValidateStoragePath,
  verifySignedUrlToken,
  STORAGE_BUCKETS,
  StorageBucket,
} from '@/lib/services/storage-service';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const bucket = searchParams.get('bucket') || '';
    const path = searchParams.get('path') || '';
    const expires = parseInt(searchParams.get('expires') || '0', 10);
    const signature = searchParams.get('signature') || '';

    if (!bucket || !path || !expires || !signature) {
      return NextResponse.json(
        { success: false, error: 'Malformed signed URL: missing security parameters' },
        { status: 400 }
      );
    }

    if (!STORAGE_BUCKETS[bucket as StorageBucket] || bucket === 'payment-proofs') {
      return NextResponse.json(
        { success: false, error: `Invalid storage bucket "${bucket}"` },
        { status: bucket === 'payment-proofs' ? 403 : 400 }
      );
    }

    const pathCheck = normalizeAndValidateStoragePath(path);
    if (!pathCheck.valid) {
      return NextResponse.json(
        { success: false, error: pathCheck.error },
        { status: 400 }
      );
    }

    const isValid = verifySignedUrlToken(bucket, pathCheck.cleanPath, expires, signature);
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

    // In live Supabase mode, stream via authenticated server admin client
    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db.storage.from(bucket).download(pathCheck.cleanPath);
      if (error || !data) {
        return NextResponse.json(
          { success: false, error: 'Requested file not found in secure storage.' },
          { status: 404 }
        );
      }
      const buffer = Buffer.from(await data.arrayBuffer());
      const contentType = data.type || 'application/octet-stream';
      const safeFilename = (pathCheck.cleanPath.split('/').pop() || 'download').replace(/["\r\n]/g, '_');
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `inline; filename="${safeFilename}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }

    // In sandbox / mock mode: return JSON verification metadata
    return NextResponse.json({
      success: true,
      message: 'Signed URL verified and authenticated successfully',
      bucket,
      path: pathCheck.cleanPath,
      expiresAt: new Date(expires * 1000).toISOString(),
      verified: true,
      authenticatedAccess: true,
    });
  } catch (err: any) {
    console.error('Error verifying signed storage URL:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error verifying signed URL' },
      { status: 500 }
    );
  }
}
