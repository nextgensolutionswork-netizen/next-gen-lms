import crypto from 'crypto';
import { getDb, isLiveSupabaseEnabled } from '@/lib/supabase/db';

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
 * Returns true when a bucket stores sensitive or non-public documents that require authenticated access.
 */
export function isSensitiveBucket(bucket: StorageBucket): boolean {
  const config = STORAGE_BUCKETS[bucket];
  return config ? !config.public : true;
}

const EXTENSION_MIME_MAP: Record<string, string[]> = {
  '.png': ['image/png'],
  '.jpg': ['image/jpeg', 'image/jpg'],
  '.jpeg': ['image/jpeg', 'image/jpg'],
  '.webp': ['image/webp'],
  '.gif': ['image/gif'],
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
  '.rar': ['application/x-rar-compressed', 'application/vnd.rar'],
};

/**
 * Validates a file against the target bucket policy (size limit, extension, MIME type,
 * and extension-to-MIME consistency).
 * MST-016: Enforces BOTH valid extension AND valid MIME type (when provided),
 * rejecting spoofed MIME/extension pairs, extensionless files, and null bytes.
 */
export function validateFile(
  file: { name: string; size: number; type?: string },
  bucket: StorageBucket
): { valid: boolean; error?: string } {
  const config = STORAGE_BUCKETS[bucket];
  if (!config) {
    return { valid: false, error: `Invalid storage bucket: ${bucket}` };
  }

  // 1. Validate filename
  if (typeof file.name !== 'string' || !file.name.trim() || file.name.includes('\0')) {
    return { valid: false, error: 'Invalid file name.' };
  }
  const cleanName = file.name.trim();

  // 2. Validate file size
  if (!Number.isFinite(file.size) || file.size < 0) {
    return { valid: false, error: 'Invalid file size.' };
  }
  if (file.size > config.maxSizeBytes) {
    const maxMb = Math.round(config.maxSizeBytes / (1024 * 1024));
    return {
      valid: false,
      error: `File size exceeds the ${maxMb}MB limit for ${bucket}.`,
    };
  }

  // 3. Strictly validate file extension (must have a real dot and allowed extension)
  const lastDot = cleanName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === cleanName.length - 1) {
    return {
      valid: false,
      error: `Invalid file format. Allowed types: ${config.allowedExtensions.join(', ')}`,
    };
  }
  const ext = cleanName.slice(lastDot).toLowerCase();
  if (!config.allowedExtensions.includes(ext)) {
    return {
      valid: false,
      error: `Invalid file format "${ext}". Allowed types: ${config.allowedExtensions.join(', ')}`,
    };
  }

  // 4. Strictly validate MIME type (if provided) and verify extension/MIME consistency
  if (typeof file.type === 'string' && file.type.trim().length > 0) {
    const normalizedMime = file.type.split(';')[0].trim().toLowerCase();
    const allowedMimes = config.allowedMimes.map((m) => m.toLowerCase());
    if (!allowedMimes.includes(normalizedMime)) {
      return {
        valid: false,
        error: `Invalid MIME type "${normalizedMime}". Allowed types: ${config.allowedExtensions.join(', ')}`,
      };
    }
    const expectedMimes = EXTENSION_MIME_MAP[ext];
    if (expectedMimes && !expectedMimes.includes(normalizedMime)) {
      return {
        valid: false,
        error: `File extension "${ext}" does not match MIME type "${normalizedMime}".`,
      };
    }
  }

  return { valid: true };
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

  // Live Supabase Storage Integration (MST-015: fail closed — never fall back to mock success)
  if (isLiveSupabaseEnabled()) {
    const db = getDb();
    const { data, error } = await db.storage
      .from(bucket)
      .upload(storagePath, file, {
        contentType: mimeType,
        upsert: true,
      });

    if (error) {
      throw new Error(`Storage upload failed for [${bucket}]: ${error.message || 'unknown error'}`);
    }
    if (!data?.path) {
      throw new Error(`Storage upload failed for [${bucket}]: no object path returned.`);
    }

    const signedRes = await createSignedUrl(bucket, data.path, 86400);
    const bucketIsPublic = STORAGE_BUCKETS[bucket].public;
    const resolvedUrl = bucketIsPublic
      ? db.storage.from(bucket).getPublicUrl(data.path).data.publicUrl
      : signedRes.signedUrl || `/api/storage/${bucket}/${data.path}`;

    return {
      url: resolvedUrl,
      signedUrl: signedRes.signedUrl,
      path: data.path,
      fileName,
      size,
      mimeType,
      isMock: false,
    };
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
      const db = getDb();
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
 * Gets the public URL for a public bucket object, or the authenticated proxy path for private buckets.
 */
export function getStoragePublicUrl(bucket: StorageBucket, path: string): string {
  const config = STORAGE_BUCKETS[bucket];
  if (isLiveSupabaseEnabled() && config?.public) {
    const db = getDb();
    const { data } = db.storage.from(bucket).getPublicUrl(path);
    return data.publicUrl;
  }
  return `/api/storage/${bucket}/${path}`;
}

const MIN_SIGNING_SECRET_LENGTH = 32;
const DISALLOWED_SIGNING_SECRETS = new Set([
  'erp_lms_secure_storage_token_2026',
  'changeme',
  'change-me',
  'placeholder',
  'your-secret-here',
  'replace-me',
  'secret',
  'default',
  'test',
  'dev',
]);

/**
 * Resolves the explicitly configured custom storage signing secret.
 * MST-014: Fails closed when missing, blank, weak (< 32 chars), or a known placeholder.
 * Never falls back to hardcoded strings, unrelated credentials, or runtime-generated secrets.
 */
export function getStorageSigningSecret(): string {
  const raw = process.env.STORAGE_SIGNING_SECRET;
  if (typeof raw !== 'string') {
    throw new Error('Storage signing is not securely configured.');
  }
  const secret = raw.trim();
  if (!secret || secret.length < MIN_SIGNING_SECRET_LENGTH || DISALLOWED_SIGNING_SECRETS.has(secret.toLowerCase())) {
    throw new Error('Storage signing is not securely configured.');
  }
  return secret;
}

/**
 * Returns true when a valid STORAGE_SIGNING_SECRET is configured without exposing its value.
 */
export function isStorageSigningConfigured(): boolean {
  try {
    getStorageSigningSecret();
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a time-limited cryptographically signed URL for secure download access.
 * Supported for buckets: resumes, assignments, doubt-attachments, receipts, documents, screenshots, avatars.
 */
export async function createSignedUrl(
  bucket: StorageBucket,
  path: string,
  expiresInSeconds: number = 3600
): Promise<{ signedUrl: string; token?: string; expiresAt?: number; error?: string }> {
  if (bucket === 'payment-proofs') throw new Error('Use the authenticated payment proof endpoint.');
  if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new Error('Invalid signed URL expiration duration.');
  }

  if (isLiveSupabaseEnabled()) {
    try {
      const db = getDb();
      const { data, error } = await db.storage
        .from(bucket)
        .createSignedUrl(path, expiresInSeconds);

      if (error) throw error;
      if (data?.signedUrl) {
        return {
          signedUrl: data.signedUrl,
          token: data.signedUrl.split('token=').pop() || '',
          expiresAt: Math.floor(Date.now() / 1000) + expiresInSeconds,
        };
      }
    } catch (err: any) {
      console.warn(`Supabase createSignedUrl error for [${bucket}/${path}]:`, err?.message || err);
    }
  }

  // MST-014: Require explicitly configured strong secret (fail closed; no hardcoded fallback)
  const secret = getStorageSigningSecret();
  const expiresAt = Math.floor(Date.now() / 1000) + Math.floor(expiresInSeconds);
  const cleanPath = path.replace(/^\/+/, '');
  const payload = `${bucket}:${cleanPath}:${expiresAt}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  const signedUrl = `/api/storage/signed?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(cleanPath)}&expires=${expiresAt}&signature=${signature}`;
  return { signedUrl, token: signature, expiresAt };
}

/**
 * Validates a signed storage URL token signature and expiration timestamp.
 * MST-014: Fails closed if STORAGE_SIGNING_SECRET is missing, weak, or disallowed.
 */
export function verifySignedUrlToken(
  bucket: string,
  path: string,
  expires: number,
  signature: string
): boolean {
  if (!bucket || !path || !Number.isSafeInteger(expires) || expires <= 0 || typeof signature !== 'string') {
    return false;
  }
  if (!/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }
  const now = Math.floor(Date.now() / 1000);
  if (now > expires) return false; // Token expired

  let secret: string;
  try {
    secret = getStorageSigningSecret();
  } catch {
    return false; // Fail closed when signing secret is unconfigured or invalid
  }

  const cleanPath = path.replace(/^\/+/, '');
  const payload = `${bucket}:${cleanPath}:${expires}`;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  try {
    const a = Buffer.from(signature.toLowerCase(), 'hex');
    const b = Buffer.from(expectedSig, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Auto-creates required storage buckets and reconciles privacy settings for existing buckets in Supabase.
 */
export async function ensureStorageBuckets(): Promise<void> {
  if (!isLiveSupabaseEnabled()) return;

  try {
    const db = getDb();
    const { data: existingBuckets, error: listError } = await db.storage.listBuckets();
    if (listError) throw listError;

    const existingByName = new Map<string, any>(
      (existingBuckets || []).map((b: any) => [b.name, b])
    );

    for (const bucketKey of Object.keys(STORAGE_BUCKETS) as StorageBucket[]) {
      const config = STORAGE_BUCKETS[bucketKey];
      const existing = existingByName.get(bucketKey);
      if (!existing) {
        await db.storage.createBucket(bucketKey, {
          public: config.public,
          fileSizeLimit: config.maxSizeBytes,
          allowedMimeTypes: config.allowedMimes,
        });
      } else if (existing.public !== config.public) {
        await db.storage.updateBucket(bucketKey, {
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
