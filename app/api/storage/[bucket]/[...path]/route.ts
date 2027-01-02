import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { STORAGE_BUCKETS, type StorageBucket } from '@/lib/services/storage-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { authenticateApiRequest } from '@/lib/auth/server-session';

const SERVER_ONLY_ENDPOINTS: Partial<Record<StorageBucket, string>> = {
  'payment-proofs': 'Use the authenticated payment proof endpoint (/api/fees/proof).',
  'student-photos': 'Use the authenticated student photo endpoint (/api/students/photo).',
};

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

function guessContentType(filePath: string, fallback?: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || fallback || 'application/octet-stream';
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ bucket: string; path: string[] }> }
) {
  try {
    const { bucket, path: pathSegments } = await params;

    const bucketConfig = STORAGE_BUCKETS[bucket as StorageBucket];
    if (!bucketConfig) {
      return NextResponse.json(
        { success: false, error: `Invalid storage bucket "${bucket}"` },
        { status: 400 }
      );
    }

    const dedicatedEndpointMsg = SERVER_ONLY_ENDPOINTS[bucket as StorageBucket];
    if (dedicatedEndpointMsg) {
      return NextResponse.json(
        { success: false, error: dedicatedEndpointMsg },
        { status: 403 }
      );
    }

    // MST-002: Enforce authentication for all private/sensitive storage buckets
    if (!bucketConfig.public) {
      const auth = await authenticateApiRequest(req);
      if (auth.errorResponse) {
        return auth.errorResponse;
      }
    }

    const safeSegments = (pathSegments || []).filter(
      (seg) => seg && seg !== '.' && seg !== '..' && !seg.includes('\\')
    );
    if (safeSegments.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Missing file path' },
        { status: 400 }
      );
    }

    const relativePath = safeSegments.join('/');
    const fileName = safeSegments[safeSegments.length - 1] || 'attachment';

    // 1. Check local temp storage (used in local/offline mode or fallback)
    const localBase = path.resolve(os.tmpdir(), 'next-gen-lms-storage', bucket);
    const localFile = path.resolve(localBase, ...safeSegments);
    if (localFile.startsWith(localBase + path.sep)) {
      try {
        const buffer = await fs.readFile(localFile);
        return new NextResponse(buffer, {
          status: 200,
          headers: {
            'Content-Type': guessContentType(fileName),
            'Content-Disposition': `inline; filename="${fileName}"`,
            'Cache-Control': bucketConfig.public ? 'public, max-age=3600' : 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      } catch {
        // Not in local temp storage; try Supabase Storage below
      }
    }

    // 2. Fetch from Supabase Storage via admin client
    if (isLiveSupabaseEnabled()) {
      try {
        const admin = createAdminClient();
        const { data, error } = await admin.storage.from(bucket).download(relativePath);
        if (!error && data) {
          const buffer = Buffer.from(await data.arrayBuffer());
          return new NextResponse(buffer, {
            status: 200,
            headers: {
              'Content-Type': guessContentType(fileName, data.type),
              'Content-Disposition': `inline; filename="${fileName}"`,
              'Cache-Control': bucketConfig.public ? 'public, max-age=3600' : 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
      } catch (err: any) {
        console.warn(`Supabase storage download failed for [${bucket}/${relativePath}]:`, err?.message || err);
      }
    }

    return NextResponse.json(
      { success: false, error: 'Attachment not found' },
      { status: 404 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to serve attachment' },
      { status: 500 }
    );
  }
}
