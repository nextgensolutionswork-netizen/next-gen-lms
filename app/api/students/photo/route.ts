import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import os from 'os';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import {
  canAccessAdmission,
  resolveAdmissionScope,
  resolveCounsellorTeamMembers,
} from '@/lib/auth/admission-access';
import { authorizeStudentSubResource } from '@/lib/auth/student-record-access';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { validateFile } from '@/lib/services/storage-service';
import type { Admission, Student, UserProfile } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_PATH_RE = /^[a-f0-9]{64}\/[a-f0-9-]{36}\.(png|jpe?g|webp)$/i;
const UPLOAD_ROLES = ['counsellor', 'admin', 'super_admin', 'student', 'onboarding_team'] as const;
const VIEW_ROLES = [
  'counsellor',
  'accountant',
  'admin',
  'super_admin',
  'student',
  'onboarding_team',
  'trainer',
] as const;

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const root =
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join(os.tmpdir(), 'data', 'student-photos')
    : path.resolve(process.cwd(), 'data', 'student-photos');

const mime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

function errorResponse(message: string, status: number): NextResponse {
  return NextResponse.json(
    { success: false, error: message },
    { status, headers: NO_STORE_HEADERS }
  );
}

function fail(error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : 'Photo operation failed.';
  if (message.startsWith('Unauthorized')) {
    return errorResponse('Unauthorized: Valid authentication session is required.', 401);
  }
  if (/Forbidden/.test(message)) {
    return errorResponse(message, 403);
  }
  return errorResponse('Photo operation failed.', 400);
}

function referencesPhotoPath(url: unknown, objectPath: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  if (url.includes(objectPath)) return true;
  if (url.includes(encodeURIComponent(objectPath))) return true;
  try {
    return decodeURIComponent(url).includes(objectPath);
  } catch {
    return false;
  }
}

interface PhotoUploadMeta {
  user_id?: string | null;
  tenant_id?: string | null;
  student_id?: string | null;
}

async function resolvePhotoOwnership(
  actorTenant: string,
  objectPath: string
): Promise<{
  linkedStudent?: Student;
  linkedAdmission?: Admission;
  uploadMeta?: PhotoUploadMeta;
}> {
  let linkedStudent = (store.students || []).find(
    (s) =>
      s &&
      tenantId(s) === actorTenant &&
      (referencesPhotoPath(s.photo_url, objectPath) ||
        referencesPhotoPath((s as any).profile_photo, objectPath))
  );

  let linkedAdmission = (store.admissions || []).find(
    (a) =>
      a &&
      tenantId(a) === actorTenant &&
      referencesPhotoPath(a.photo_url, objectPath)
  );

  let uploadMeta: PhotoUploadMeta | undefined;
  const localMetaLog = (store.auditLogs || []).find(
    (a: any) => a && a.module === 'STUDENT_PHOTO_UPLOAD' && a.record_id === objectPath
  );
  if (localMetaLog) {
    uploadMeta = {
      user_id: localMetaLog.user_id || localMetaLog.new_value?.user_id || null,
      tenant_id: localMetaLog.new_value?.tenant_id || null,
      student_id: localMetaLog.new_value?.student_id || null,
    };
  }

  if (isLiveSupabaseEnabled()) {
    const admin = createAdminClient();
    const encodedPath = encodeURIComponent(objectPath);
    const exactUrl = `/api/students/photo?path=${encodedPath}`;

    if (!linkedStudent) {
      const { data: stuRows, error: stuErr } = await admin
        .from('students')
        .select(
          'id, tenant_id, user_id, email, counsellor_id, course_id, admission_id, institute_id, photo_url, profile_photo'
        )
        .eq('tenant_id', actorTenant)
        .or(`photo_url.eq.${exactUrl},profile_photo.eq.${exactUrl}`)
        .limit(2);
      if (stuErr) {
        throw new Error('Failed to verify student photo ownership.');
      }
      if (Array.isArray(stuRows) && stuRows.length === 1) {
        linkedStudent = stuRows[0] as Student;
      }
    }

    if (!linkedStudent && !linkedAdmission) {
      const { data: admRows, error: admErr } = await admin
        .from('admissions')
        .select('id, tenant_id, counsellor_id, course_id, institute_id, photo_url')
        .eq('tenant_id', actorTenant)
        .eq('photo_url', exactUrl)
        .limit(2);
      if (admErr) {
        throw new Error('Failed to verify admission photo ownership.');
      }
      if (Array.isArray(admRows) && admRows.length === 1) {
        linkedAdmission = admRows[0] as Admission;
      }
    }

    if (!uploadMeta) {
      const { data: metaRow, error: metaErr } = await admin
        .from('audit_logs')
        .select('user_id, payload')
        .eq('module', 'STUDENT_PHOTO_UPLOAD')
        .eq('record_id', objectPath)
        .limit(1)
        .maybeSingle();
      if (metaErr) {
        throw new Error('Failed to verify photo upload ownership.');
      }
      if (metaRow) {
        uploadMeta = {
          user_id: metaRow.user_id || metaRow.payload?.user_id || null,
          tenant_id: metaRow.payload?.tenant_id || null,
          student_id: metaRow.payload?.student_id || null,
        };
      }
    }
  }

  return { linkedStudent, linkedAdmission, uploadMeta };
}

async function isAuthorizedForPhotoRead(
  actor: UserProfile,
  actorTenant: string,
  objectPath: string
): Promise<boolean> {
  const { linkedStudent, linkedAdmission, uploadMeta } = await resolvePhotoOwnership(
    actorTenant,
    objectPath
  );

  // Reject if upload metadata explicitly binds this object to another tenant
  if (uploadMeta?.tenant_id && uploadMeta.tenant_id !== actorTenant) {
    return false;
  }

  // Case A: Photo is linked to a student record -> enforce full student ownership & staff scope
  if (linkedStudent) {
    const access = await authorizeStudentSubResource(
      actor,
      linkedStudent.id,
      'view this student photograph'
    );
    return access.ok;
  }

  // Case B: Photo is linked to an admission record -> enforce admission scope
  if (linkedAdmission) {
    if (actor.role === 'super_admin' || actor.role === 'admin') {
      return tenantId(linkedAdmission) === actorTenant;
    }
    if (
      actor.role === 'counsellor' ||
      actor.role === 'counsellor_lead' ||
      actor.role === 'onboarding_team'
    ) {
      const teamMembers =
        actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
      const scope = await resolveAdmissionScope(actor, teamMembers);
      return canAccessAdmission(scope, linkedAdmission);
    }
    return false;
  }

  // Case C: Photo upload metadata explicitly targets a student ID
  if (uploadMeta?.student_id) {
    const access = await authorizeStudentSubResource(
      actor,
      uploadMeta.student_id,
      'view this student photograph'
    );
    return access.ok;
  }

  // Case D: Unlinked draft photo (e.g. during new admission modal before save)
  // Allow only same-tenant admin/super_admin or the exact original uploader.
  if (actor.role === 'super_admin' || actor.role === 'admin') {
    return true;
  }
  if (uploadMeta?.user_id && uploadMeta.user_id === actor.id) {
    return true;
  }

  return false;
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!UPLOAD_ROLES.includes(actor.role as (typeof UPLOAD_ROLES)[number])) {
      return errorResponse(
        'Forbidden: Authorized access required to upload student photo.',
        403
      );
    }

    const form = await request.formData();
    const file = form.get('file') as File | null;
    if (!file || typeof file.arrayBuffer !== 'function') {
      return errorResponse('Please select a student photograph to upload.', 400);
    }

    // Optional target student ownership check before persisting any file
    const rawStudentId = form.get('student_id') ?? form.get('entityId');
    let targetStudentId: string | null = null;
    if (typeof rawStudentId === 'string' && rawStudentId.trim()) {
      const candidate = rawStudentId.trim();
      const access = await authorizeStudentSubResource(
        actor,
        candidate,
        'upload a photograph for this student'
      );
      if (!access.ok) return access.errorResponse;
      targetStudentId = access.studentId;
    }

    // Server-side file validation (size <= 2MB, allowed formats: JPG, JPEG, PNG, WEBP)
    const validation = validateFile(
      { name: file.name, size: file.size, type: file.type },
      'student-photos'
    );
    if (!validation.valid) {
      return errorResponse(
        validation.error || 'Invalid photo file. Please upload a JPG, PNG, or WEBP under 2 MB.',
        400
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.byteLength <= 0 || buffer.byteLength > MAX_PHOTO_BYTES) {
      return errorResponse('Invalid photo file size. Must be between 1 byte and 2 MB.', 400);
    }

    const actorTenant = tenantId(actor);
    const extension = file.name.split('.').pop()!.toLowerCase();
    const objectPath = `${hash(actorTenant)}/${randomUUID()}.${extension}`;
    const now = new Date().toISOString();
    const auditId = randomUUID();
    const uploadRecord = {
      path: objectPath,
      tenant_id: actorTenant,
      user_id: actor.id,
      student_id: targetStudentId,
      size_bytes: buffer.byteLength,
      created_at: now,
    };

    if (isLiveSupabaseEnabled()) {
      const admin = createAdminClient();
      const { error } = await admin.storage
        .from('student-photos')
        .upload(objectPath, buffer, {
          contentType: mime[extension] || 'image/jpeg',
          upsert: false,
        });
      if (error) {
        return errorResponse('Failed to upload student photograph.', 502);
      }

      const { error: metaError } = await admin.from('audit_logs').insert({
        id: auditId,
        user_id: actor.id,
        user_email: actor.email || actor.full_name || 'user@next-generpsolutions.com',
        module: 'STUDENT_PHOTO_UPLOAD',
        action: 'PHOTO_UPLOADED',
        record_id: objectPath,
        payload: uploadRecord,
        created_at: now,
      });
      if (metaError) {
        // Fail closed: remove orphaned object if ownership metadata fails to persist
        await admin.storage.from('student-photos').remove([objectPath]).catch(() => {});
        return errorResponse('Failed to record student photograph ownership.', 502);
      }
    } else {
      const target = path.join(root, objectPath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer, { flag: 'wx' });

      store.auditLogs = [
        {
          id: auditId,
          user_id: actor.id,
          user_name: actor.full_name || actor.email || 'User',
          user_role: actor.role,
          action: 'PHOTO_UPLOADED',
          module: 'STUDENT_PHOTO_UPLOAD',
          record_id: objectPath,
          new_value: uploadRecord,
          created_at: now,
        } as any,
        ...(store.auditLogs || []),
      ];
      store.persistSync();
    }

    return NextResponse.json(
      {
        success: true,
        bucket: 'student-photos',
        path: objectPath,
        url: `/api/students/photo?path=${encodeURIComponent(objectPath)}`,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return fail(error);
  }
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!VIEW_ROLES.includes(actor.role as (typeof VIEW_ROLES)[number])) {
      return errorResponse(
        'Forbidden: Authorized access required to view student photographs.',
        403
      );
    }

    const objectPath = request.nextUrl.searchParams.get('path') || '';
    if (!PHOTO_PATH_RE.test(objectPath)) {
      return errorResponse('Invalid student photo path.', 400);
    }

    const actorTenant = tenantId(actor);
    const [tenantHash] = objectPath.split('/');
    if (tenantHash !== hash(actorTenant)) {
      return errorResponse('Forbidden: Photo belongs to another institute tenant.', 403);
    }

    const allowed = await isAuthorizedForPhotoRead(actor, actorTenant, objectPath);
    if (!allowed) {
      return errorResponse(
        'Forbidden: You are not authorized to view this student photograph.',
        403
      );
    }

    if (isLiveSupabaseEnabled()) {
      const { data, error } = await createAdminClient()
        .storage.from('student-photos')
        .createSignedUrl(objectPath, 300);
      if (error || !data) {
        return errorResponse('Student photo not found.', 404);
      }
      return NextResponse.redirect(data.signedUrl, {
        headers: NO_STORE_HEADERS,
      });
    }

    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(root, objectPath));
    } catch {
      return errorResponse('Student photo not found.', 404);
    }

    const ext = objectPath.split('.').pop()!.toLowerCase();
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': mime[ext] || 'image/jpeg',
        ...NO_STORE_HEADERS,
      },
    });
  } catch (error) {
    return fail(error);
  }
}
