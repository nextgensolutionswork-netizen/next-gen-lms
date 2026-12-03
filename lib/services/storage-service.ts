import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

export type StorageBucket =
  | 'payment-proofs'
  | 'student-photos'
  | 'resumes'
  | 'assignments'
  | 'doubt-attachments'
  | 'receipts'
  | 'screenshots'
  | 'avatars'
  | 'documents';

export interface BucketConfig {
  name: StorageBucket;
  public: boolean;
  maxSizeBytes: number;
  allowedMimes: string[];
  allowedExtensions: string[];
  description: string;
}

export const STORAGE_BUCKETS: Record<StorageBucket, BucketConfig> = {
  'payment-proofs': {
    name: 'payment-proofs', public: false, maxSizeBytes: 10 * 1024 * 1024,
    allowedMimes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
    description: 'Private payment evidence, accessible only through the tenant-authorized payment API',
  },
  'student-photos': {
    name: 'student-photos',
    public: false,
    maxSizeBytes: 2 * 1024 * 1024, // 2MB
    allowedMimes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'],
    allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
    description: 'Secured student photograph attachments uploaded during enrollment and profile management',
  },
  resumes: {
    name: 'resumes',
    public: false,
    maxSizeBytes: 10 * 1024 * 1024, // 10MB
    allowedMimes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    allowedExtensions: ['.pdf', '.doc', '.docx'],
    description: 'Student resumes and curriculum vitae for placement and profile review',
  },
  assignments: {
    name: 'assignments',
    public: false,
    maxSizeBytes: 25 * 1024 * 1024, // 25MB
    allowedMimes: [
      'application/pdf',
      'application/zip',
      'application/x-zip-compressed',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/x-rar-compressed',
    ],
    allowedExtensions: ['.pdf', '.zip', '.docx', '.xlsx', '.rar'],
    description: 'Student homework submissions, assignment PDFs, SAP configuration workbooks, and blueprints',
  },
  'doubt-attachments': {
    name: 'doubt-attachments',
    public: false,
    maxSizeBytes: 15 * 1024 * 1024, // 15MB
    allowedMimes: [
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'image/gif',
      'application/pdf',
    ],
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf'],
    description: 'Academic doubts screenshots, SAP GUI error captures, and faculty feedback notes',
  },
  receipts: {
    name: 'receipts',
    public: false,
    maxSizeBytes: 10 * 1024 * 1024, // 10MB
    allowedMimes: [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/jpg',
    ],
    allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg'],
    description: 'Tuition fee receipts, payment proof screenshots, and tax invoices',
  },
  screenshots: {
    name: 'screenshots',
    public: true,
    maxSizeBytes: 15 * 1024 * 1024, // 15MB
    allowedMimes: [
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'image/gif',
      'application/pdf',
    ],
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf'],
    description: 'Academic doubts screenshots and GUI error captures (legacy alias for doubt-attachments)',
  },
  avatars: {
    name: 'avatars',
    public: true,
    maxSizeBytes: 5 * 1024 * 1024, // 5MB
    allowedMimes: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'],
    allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
    description: 'User and student profile display pictures',
  },
  documents: {
    name: 'documents',
    public: false,
    maxSizeBytes: 20 * 1024 * 1024, // 20MB
    allowedMimes: [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
    ],
    allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp'],
    description: 'Student onboarding verification documents: government IDs, marksheets, degree certificates, and photos',
  },
};

/**
 * Validates a file against the target bucket policy (size limit and MIME/extension type).
 */
export function validateFile(
  file: { name: string; size: number; type?: string },
  bucket: StorageBucket
): { valid: boolean; error?: string } {
  const config = STORAGE_BUCKETS[bucket];
  if (!config) {
    return { valid: false, error: `Invalid storage bucket: ${bucket}` };
  }

  // 1. Validate file size
  if (file.size > config.maxSizeBytes) {
    const maxMb = Math.round(config.maxSizeBytes / (1024 * 1024));
    return {
      valid: false,
      error: `File size exceeds the ${maxMb}MB limit for ${bucket}.`,
    };
  }

  // 2. Validate file extension
  const lastDot = file.name.lastIndexOf('.');
  const ext = lastDot >= 0 ? file.name.slice(lastDot).toLowerCase() : '';
  const hasValidExt = Boolean(ext && config.allowedExtensions.includes(ext));

  // 3. Validate BOTH extension and MIME type (when MIME type is declared)
  const cleanMime = (file.type || '').trim().toLowerCase();
  const hasValidMime = !cleanMime || config.allowedMimes.includes(cleanMime);

  if (!hasValidExt || !hasValidMime) {
    return {
      valid: false,
      error: `Invalid file format "${ext || cleanMime}". Allowed types: ${config.allowedExtensions.join(', ')}`,
    };
  }

  return { valid: true };
}

export function normalizeAndValidateStoragePath(rawPath: string): { valid: true; cleanPath: string } | { valid: false; error: string } {
  if (!rawPath || typeof rawPath !== 'string') {
    return { valid: false, error: 'Storage object path is required.' };
  }
  const cleanPath = rawPath.trim().replace(/^\/+/, '');
  if (
    !cleanPath ||
    cleanPath.length > 512 ||
    cleanPath.includes('..') ||
    cleanPath.includes('\\') ||
    cleanPath.includes('//') ||
    /[\u0000-\u001F\u007F]/.test(cleanPath)
  ) {
    return { valid: false, error: 'Invalid or unsafe storage object path.' };
  }
  return { valid: true, cleanPath };
}

export function getStorageSigningSecret(): string {
  const configured = process.env.STORAGE_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (!isProductionEnvironment() && process.env.NODE_ENV === 'test') {
    return 'test-storage-signing-secret-only-for-vitest-2026';
  }
  throw new Error('Server configuration error: STORAGE_SIGNING_SECRET environment variable is required.');
}

export function authorizeStorageAccess(
  actor: UserProfile,
  bucket: StorageBucket,
  cleanPath: string,
  mode: 'read' | 'write',
  entityId?: string
): { allowed: true } | { allowed: false; status: 403; error: string } {
  if (!actor || actor.is_active === false) {
    return { allowed: false, status: 403, error: 'Forbidden: Active user account required.' };
  }
  if (bucket === 'payment-proofs') {
    return { allowed: false, status: 403, error: 'Use the authenticated payment proof endpoint.' };
  }

  const scopeSegment = (cleanPath.split('/')[0] || entityId || '').trim();
  const studentRecord =
    actor.role === 'student'
      ? (store.students || []).find(
          (s) =>
            s.user_id === actor.id ||
            s.id === actor.id ||
            (actor.email && s.email?.toLowerCase() === actor.email.toLowerCase())
        )
      : undefined;

  const targetStudent = scopeSegment
    ? (store.students || []).find((s) => s.id === scopeSegment || s.user_id === scopeSegment || s.student_code === scopeSegment)
    : undefined;

  if (targetStudent && actor.role !== 'super_admin' && actor.role !== 'student') {
    if (!canAccessInstituteRecord(actor, targetStudent)) {
      return { allowed: false, status: 403, error: 'Forbidden: Cross-tenant or cross-institute storage access denied.' };
    }
  }

  const ownsPathPrefix = (): boolean => {
    const ownedPrefixes = [actor.id, studentRecord?.id, studentRecord?.student_code].filter(
      (v): v is string => Boolean(v && v.trim())
    );
    return ownedPrefixes.some((p) => cleanPath === p || cleanPath.startsWith(`${p}/`));
  };

  if (mode === 'write') {
    if (bucket === 'receipts') {
      if (!['super_admin', 'admin', 'accountant'].includes(actor.role)) {
        return { allowed: false, status: 403, error: 'Forbidden: Role not permitted to upload fee receipts.' };
      }
      return { allowed: true };
    }
    if (bucket === 'resumes') {
      if (['super_admin', 'admin', 'placement_coordinator'].includes(actor.role)) return { allowed: true };
      if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: You may only upload resumes under your own student scope.' };
    }
    if (bucket === 'student-photos' || bucket === 'documents') {
      if (['super_admin', 'admin', 'counsellor', 'counsellor_lead', 'onboarding_team'].includes(actor.role)) return { allowed: true };
      if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: Insufficient privileges for student documents/photos upload.' };
    }
    if (bucket === 'assignments') {
      if (['super_admin', 'admin', 'trainer'].includes(actor.role)) return { allowed: true };
      if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: You may only upload assignment submissions to your own folder.' };
    }
    if (bucket === 'doubt-attachments' || bucket === 'screenshots') {
      if (['super_admin', 'admin', 'trainer', 'support'].includes(actor.role)) return { allowed: true };
      if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: You may only upload support attachments to your own folder.' };
    }
    if (bucket === 'avatars') {
      if (['super_admin', 'admin'].includes(actor.role) || ownsPathPrefix()) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: You may only update your own avatar.' };
    }
  }

  // READ / SIGN checks
  if (bucket === 'receipts') {
    if (['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'].includes(actor.role)) {
      const matchedReceipt = (store.receipts || []).find(
        (r) => cleanPath.includes(r.receipt_number) || cleanPath.includes(r.id)
      );
      if (matchedReceipt && actor.role !== 'super_admin') {
        const stu = (store.students || []).find((s) => s.id === matchedReceipt.student_id);
        if (!canAccessInstituteRecord(actor, { tenant_id: tenantId(matchedReceipt), institute_id: (matchedReceipt as any).institute_id || stu?.institute_id })) {
          return { allowed: false, status: 403, error: 'Forbidden: Cross-institute receipt access denied.' };
        }
      }
      return { allowed: true };
    }
    if (actor.role === 'student') {
      const ownReceiptMatch = (store.receipts || []).some(
        (r) =>
          (studentRecord ? r.student_id === studentRecord.id : r.student_id === actor.id) &&
          (cleanPath.includes(r.receipt_number) || cleanPath.includes(r.id))
      );
      if (ownsPathPrefix() || ownReceiptMatch) return { allowed: true };
      return { allowed: false, status: 403, error: 'Forbidden: You may only access your own receipts.' };
    }
    return { allowed: false, status: 403, error: 'Forbidden: Receipt access restricted to authorized finance staff and receipt owner.' };
  }

  if (bucket === 'resumes') {
    if (['super_admin', 'admin', 'placement_coordinator'].includes(actor.role)) return { allowed: true };
    if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
    return { allowed: false, status: 403, error: 'Forbidden: You may only access your own resume.' };
  }

  if (bucket === 'student-photos' || bucket === 'documents') {
    if (['super_admin', 'admin', 'counsellor', 'counsellor_lead', 'accountant', 'onboarding_team', 'trainer', 'support'].includes(actor.role)) {
      return { allowed: true };
    }
    if (actor.role === 'student' && ownsPathPrefix()) return { allowed: true };
    return { allowed: false, status: 403, error: 'Forbidden: Access to student document denied.' };
  }

  if (bucket === 'assignments' || bucket === 'doubt-attachments' || bucket === 'screenshots') {
    if (['super_admin', 'admin', 'trainer', 'support'].includes(actor.role)) return { allowed: true };
    if (
      actor.role === 'student' &&
      (ownsPathPrefix() || cleanPath.startsWith('courses/') || cleanPath.startsWith('samples/') || cleanPath.startsWith('batch-'))
    ) {
      return { allowed: true };
    }
    return { allowed: false, status: 403, error: 'Forbidden: Academic storage access denied.' };
  }

  if (bucket === 'avatars') {
    return { allowed: true };
  }

  return { allowed: false, status: 403, error: 'Forbidden: Storage bucket access denied.' };
}

/**
 * Generates a clean, timestamped, collision-free path within the bucket.
 */
export function generateStoragePath(
  bucket: StorageBucket,
  originalName: string,
  entityId?: string
): string {
  const sanitizedName = originalName
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .replace(/_+/g, '_');
  const scope = entityId ? entityId.replace(/[^a-z0-9_-]/gi, '_') : 'general';
  const timestamp = Date.now();
  return `${scope}/${timestamp}-${sanitizedName}`;
}

export interface UploadOptions {
  bucket: StorageBucket;
  file: File | Blob | Buffer;
  fileName: string;
  contentType?: string;
  entityId?: string;
  path?: string;
}

export interface UploadResult {
  url: string;
  path: string;
  fileName: string;
  size: number;
  mimeType: string;
  isMock: boolean;
  signedUrl?: string;
}

/**
 * Uploads a file to Supabase Storage or handles fallback for local/offline mode.
 */
export async function uploadFile(options: UploadOptions): Promise<UploadResult> {
  const { bucket, file, fileName, contentType, entityId } = options;

  // Validate file
  const size = Buffer.isBuffer(file) ? file.length : (file as Blob | File).size;
  const mimeType = contentType || (file && 'type' in file && typeof file.type === 'string' ? file.type : 'application/octet-stream');

  const validation = validateFile({ name: fileName, size, type: mimeType }, bucket);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const storagePath = options.path || generateStoragePath(bucket, fileName, entityId);

  // Live Supabase Storage Integration (server admin client for private buckets)
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data, error } = await db.storage
        .from(bucket)
        .upload(storagePath, file, {
          contentType: mimeType,
          upsert: true,
        });

      if (error) {
        throw error;
      }

      const { data: publicUrlData } = db.storage.from(bucket).getPublicUrl(data.path);
      const signedRes = bucket === 'payment-proofs' ? { signedUrl: undefined } : await createSignedUrl(bucket, data.path, 86400);

      return {
        url: publicUrlData.publicUrl,
        signedUrl: signedRes.signedUrl,
        path: data.path,
        fileName,
        size,
        mimeType,
        isMock: false,
      };
    } catch (err: any) {
      if (isProductionEnvironment()) {
        throw new Error(`Supabase Storage upload failed for [${bucket}]: ${err?.message || err}`);
      }
      console.warn(`Supabase Storage upload to [${bucket}] failed, falling back to local simulation:`, err?.message || err);
    }
  }

  // Local / Offline Simulation
  // For images, generate a data URL if in browser or mock public asset URL
  let mockUrl = `/api/storage/${bucket}/${storagePath}`;

  if (typeof window !== 'undefined' && (file instanceof File || file instanceof Blob)) {
    try {
      // In browser, create a persistent object URL for immediate rendering
      mockUrl = URL.createObjectURL(file);
    } catch {}
  }

  const mockSignedRes = await createSignedUrl(bucket, storagePath, 86400);

  return {
    url: mockUrl,
    signedUrl: mockSignedRes.signedUrl,
    path: storagePath,
    fileName,
    size,
    mimeType,
    isMock: true,
  };
}

/**
 * Deletes a file from Supabase Storage.
 */
export async function deleteFile(bucket: StorageBucket, path: string): Promise<boolean> {
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { error } = await db.storage.from(bucket).remove([path]);
      if (error) throw error;
      return true;
    } catch (err) {
      console.warn(`Error deleting file from [${bucket}/${path}]:`, err);
      return false;
    }
  }
  return true;
}

/**
 * Gets the public URL for a stored object.
 */
export function getStoragePublicUrl(bucket: StorageBucket, path: string): string {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data } = db.storage.from(bucket).getPublicUrl(path);
    return data.publicUrl;
  }
  return `/api/storage/${bucket}/${path}`;
}

/**
 * Generates a time-limited cryptographically signed URL for secure download access.
 * Supported private/shared buckets: resumes, assignments, doubt-attachments, receipts, student-photos, documents.
 */
export async function createSignedUrl(
  bucket: StorageBucket,
  path: string,
  expiresInSeconds: number = 3600
): Promise<{ signedUrl: string; token?: string; expiresAt?: number; error?: string }> {
  if (bucket === 'payment-proofs') throw new Error('Use the authenticated payment proof endpoint.');
  const pathCheck = normalizeAndValidateStoragePath(path);
  if (!pathCheck.valid) throw new Error(pathCheck.error);
  const cleanPath = pathCheck.cleanPath;

  const ttl = Math.min(86400, Math.max(60, Math.floor(Number(expiresInSeconds) || 3600)));

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db.storage
      .from(bucket)
      .createSignedUrl(cleanPath, ttl);

    if (error || !data?.signedUrl) {
      if (isProductionEnvironment()) {
        throw new Error(`Supabase createSignedUrl failed for [${bucket}/${cleanPath}]: ${error?.message || 'Unknown error'}`);
      }
      console.warn(`Supabase createSignedUrl error for [${bucket}/${cleanPath}]:`, error?.message);
    } else {
      return {
        signedUrl: data.signedUrl,
        token: data.signedUrl.split('token=').pop() || '',
        expiresAt: Math.floor(Date.now() / 1000) + ttl,
      };
    }
  }

  // Cryptographically signed URL with HMAC-SHA256 signature and timestamp expiry (fail closed if secret absent)
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;
  const secret = getStorageSigningSecret();
  const payload = `${bucket}:${cleanPath}:${expiresAt}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  const signedUrl = `/api/storage/signed?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(cleanPath)}&expires=${expiresAt}&signature=${signature}`;
  return { signedUrl, token: signature, expiresAt };
}

/**
 * Validates a signed storage URL token signature and expiration timestamp.
 * Fails closed when parameters are invalid, expired, or STORAGE_SIGNING_SECRET is unavailable.
 */
export function verifySignedUrlToken(
  bucket: string,
  path: string,
  expires: number,
  signature: string
): boolean {
  if (!bucket || !path || !expires || !signature) return false;
  const pathCheck = normalizeAndValidateStoragePath(path);
  if (!pathCheck.valid) return false;

  const now = Math.floor(Date.now() / 1000);
  if (now > expires) return false; // Token expired

  try {
    const secret = getStorageSigningSecret();
    const payload = `${bucket}:${pathCheck.cleanPath}:${expires}`;
    const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

    const a = Buffer.from(signature, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Auto-creates the required storage buckets in Supabase if they do not yet exist.
 */
export async function ensureStorageBuckets(): Promise<void> {
  if (!isLiveSupabaseEnabled()) return;

  try {
    const db = createAdminClient();
    const { data: existingBuckets, error: listError } = await db.storage.listBuckets();
    if (listError) throw listError;

    const existingNames = (existingBuckets || []).map((b: any) => b.name);

    for (const bucketKey of Object.keys(STORAGE_BUCKETS) as StorageBucket[]) {
      if (!existingNames.includes(bucketKey)) {
        const config = STORAGE_BUCKETS[bucketKey];
        await db.storage.createBucket(bucketKey, {
          public: config.public,
          fileSizeLimit: config.maxSizeBytes,
          allowedMimeTypes: config.allowedMimes,
        });
      }
    }
  } catch (err) {
    console.warn('Auto-provisioning storage buckets failed:', err);
  }
}
