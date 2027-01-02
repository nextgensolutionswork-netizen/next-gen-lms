import { NextResponse, type NextRequest } from 'next/server';
import { createSignedUrl, StorageBucket, STORAGE_BUCKETS } from '@/lib/services/storage-service';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

export const dynamic = 'force-dynamic';

const DEFAULT_EXPIRES_SECONDS = 900;
const MIN_EXPIRES_SECONDS = 60;
const MAX_EXPIRES_SECONDS = 3600;

const DEDICATED_BUCKET_ERRORS: Partial<Record<StorageBucket, string>> = {
  'payment-proofs': 'Use the authenticated payment proof endpoint (/api/fees/proof).',
  'student-photos': 'Use the authenticated student photo endpoint (/api/students/photo).',
};

const STAFF_ROLES = new Set([
  'super_admin',
  'admin',
  'accountant',
  'counsellor',
  'onboarding_team',
  'trainer',
  'placement_officer',
  'consultant',
]);

const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

function validateAndNormalizePath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\') || trimmed.includes('://')) {
    return null;
  }

  let decoded = trimmed;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return null;
    }
    if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes('://')) {
      return null;
    }
  }

  const normalized = decoded.replace(/^\/+/, '');
  if (!normalized) return null;
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  return segments.join('/');
}

function normalizeExpiresIn(rawValue: unknown): number | null {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return DEFAULT_EXPIRES_SECONDS;
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return Math.min(Math.max(Math.floor(num), MIN_EXPIRES_SECONDS), MAX_EXPIRES_SECONDS);
}

function authorizeSignedUrlAccess(
  actor: UserProfile,
  bucket: StorageBucket,
  normalizedPath: string
): { allowed: true } | { allowed: false; status: number; error: string } {
  if (!actor.is_active) {
    return { allowed: false, status: 403, error: 'Forbidden: Account is inactive.' };
  }

  const dedicatedMsg = DEDICATED_BUCKET_ERRORS[bucket];
  if (dedicatedMsg) {
    return { allowed: false, status: 403, error: dedicatedMsg };
  }

  const actorTenant = tenantId(actor);
  const firstSegment = normalizedPath.split('/')[0] || '';

  // Block explicit cross-tenant path prefixes (e.g. "tenant-b/..." or "tenants/tenant-b/...")
  if (firstSegment === 'tenants') {
    const pathTenant = normalizedPath.split('/')[1] || '';
    if (pathTenant && pathTenant !== actorTenant && actor.role !== 'super_admin') {
      return { allowed: false, status: 403, error: 'Forbidden: Object belongs to another tenant.' };
    }
  } else if (
    firstSegment.startsWith('tenant-') &&
    firstSegment !== actorTenant &&
    actor.role !== 'super_admin'
  ) {
    return { allowed: false, status: 403, error: 'Forbidden: Object belongs to another tenant.' };
  }

  // Public bucket (avatars) allows any authenticated user within policy
  if (STORAGE_BUCKETS[bucket].public) {
    return { allowed: true };
  }

  // Staff roles may access private tenant-scoped buckets (subject to tenant prefix check above)
  if (STAFF_ROLES.has(actor.role)) {
    return { allowed: true };
  }

  // Students: strictly restrict to own documents or shared assignment course materials
  if (actor.role === 'student') {
    if (bucket === 'assignments' && (firstSegment === 'lessons' || firstSegment === 'courses')) {
      return { allowed: true };
    }

    const ownedIds = new Set<string>([actor.id]);
    const linkedStudent = resolveOwnStudent(store.students, actor);
    if (linkedStudent?.id) ownedIds.add(linkedStudent.id);
    if (linkedStudent?.student_code) ownedIds.add(linkedStudent.student_code);

    const segments = normalizedPath.split('/');
    if (ownedIds.has(firstSegment) || (segments[0] === actorTenant && ownedIds.has(segments[1] || ''))) {
      return { allowed: true };
    }

    return {
      allowed: false,
      status: 403,
      error: 'Forbidden: You are not authorized to access this storage object.',
    };
  }

  return { allowed: false, status: 403, error: 'Forbidden: Insufficient permissions for signed URL.' };
}

async function handleIssueSignedUrl(
  request: NextRequest,
  rawBucket: unknown,
  rawPath: unknown,
  rawExpires: unknown
) {
  const auth = await authenticateApiRequest(request);
  if (auth.errorResponse) {
    return auth.errorResponse;
  }

  if (!rawBucket || typeof rawBucket !== 'string' || !rawPath) {
    return NextResponse.json(
      { success: false, error: 'Missing required parameters: bucket and path' },
      { status: 400, headers: PRIVATE_HEADERS }
    );
  }

  const bucket = rawBucket as StorageBucket;
  if (!STORAGE_BUCKETS[bucket]) {
    return NextResponse.json(
      {
        success: false,
        error: `Invalid storage bucket: "${rawBucket}". Allowed buckets: ${Object.keys(STORAGE_BUCKETS).join(', ')}`,
      },
      { status: 400, headers: PRIVATE_HEADERS }
    );
  }

  const normalizedPath = validateAndNormalizePath(rawPath);
  if (!normalizedPath) {
    return NextResponse.json(
      { success: false, error: 'Invalid storage object path.' },
      { status: 400, headers: PRIVATE_HEADERS }
    );
  }

  const expiresInSeconds = normalizeExpiresIn(rawExpires);
  if (expiresInSeconds === null) {
    return NextResponse.json(
      { success: false, error: 'Invalid expiration duration.' },
      { status: 400, headers: PRIVATE_HEADERS }
    );
  }

  const authz = authorizeSignedUrlAccess(auth.user, bucket, normalizedPath);
  if (!authz.allowed) {
    return NextResponse.json(
      { success: false, error: authz.error },
      { status: authz.status, headers: PRIVATE_HEADERS }
    );
  }

  const result = await createSignedUrl(bucket, normalizedPath, expiresInSeconds);

  return NextResponse.json(
    {
      success: true,
      bucket,
      path: normalizedPath,
      expiresInSeconds,
      signedUrl: result.signedUrl,
      token: result.token,
      expiresAt: result.expiresAt,
    },
    { headers: PRIVATE_HEADERS }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { bucket, path, expiresInSeconds } = body || {};
    return await handleIssueSignedUrl(request, bucket, path, expiresInSeconds);
  } catch (err: any) {
    const message = err?.message || 'Failed to generate signed storage URL';
    const isConfigErr = /not securely configured/i.test(message);
    return NextResponse.json(
      { success: false, error: isConfigErr ? 'Signed storage URL issuance is currently unavailable.' : message },
      { status: isConfigErr ? 503 : 400, headers: PRIVATE_HEADERS }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const bucketParam = searchParams.get('bucket');
    const pathParam = searchParams.get('path');
    const expiresParam = searchParams.get('expiresIn') || searchParams.get('expiresInSeconds');
    return await handleIssueSignedUrl(request, bucketParam, pathParam, expiresParam);
  } catch (err: any) {
    const message = err?.message || 'Failed to generate signed storage URL';
    const isConfigErr = /not securely configured/i.test(message);
    return NextResponse.json(
      { success: false, error: isConfigErr ? 'Signed storage URL issuance is currently unavailable.' : message },
      { status: isConfigErr ? 503 : 400, headers: PRIVATE_HEADERS }
    );
  }
}
