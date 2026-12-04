import { store } from './data-store';
import { Certificate } from '@/types';
import { generateCertificateId } from '@/lib/utils/formatters';
import { recordAuditLog } from './audit-service';
import { emitSyncEvent } from './sync-events';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { tenantId } from '@/lib/auth/tenant';
import {
  dispatchMultiChannelNotification,
  buildCertificateEmailHtml,
} from './notification-service';
import { generateAndSaveCertificatePdf } from './pdf-service';

async function callCertificateJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `Certificate request failed (${response.status})`);
  }
  return data as T;
}

function mapCertificateRow(row: any): Certificate {
  return {
    ...row,
    certificate_id: row.certificate_id || row.certificate_number,
  } as Certificate;
}

export async function getCertificates(): Promise<Certificate[]> {
  if (typeof window !== 'undefined') {
    const res = await callCertificateJson<{ certificates: Certificate[] }>('/api/certificates');
    if (Array.isArray(res.certificates)) {
      store.certificates = res.certificates;
      return res.certificates;
    }
    return [];
  }

  if (isLiveSupabaseEnabled()) {
    const { data, error } = await createAdminClient()
      .from('certificates')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      throw new Error(`Failed to load certificates: ${error.message}`);
    }
    store.certificates = (data || []).map(mapCertificateRow);
    return [...store.certificates];
  }

  return [...(store.certificates || [])];
}

export async function getCertificateByVerificationId(idOrCode: string): Promise<Certificate | undefined> {
  if (!idOrCode) return undefined;
  const trimmed = idOrCode.trim();
  if (typeof window !== 'undefined') {
    const res = await callCertificateJson<{ certificate: Certificate }>(
      `/api/certificates/verify/${encodeURIComponent(trimmed)}`
    );
    return res.certificate;
  }

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed);
    const { data, error } = isUuid
      ? await db.from('certificates').select('*').eq('id', trimmed).maybeSingle()
      : await db
          .from('certificates')
          .select('*')
          .or(`certificate_id.ilike.${trimmed},certificate_number.ilike.${trimmed}`)
          .maybeSingle();
    if (error) {
      throw new Error(`Failed to verify certificate: ${error.message}`);
    }
    return data ? mapCertificateRow(data) : undefined;
  }

  return (store.certificates || []).find(
    (c) =>
      c.certificate_id?.toLowerCase() === trimmed.toLowerCase() ||
      (c as any).certificate_number?.toLowerCase() === trimmed.toLowerCase() ||
      c.id === trimmed
  );
}

export async function verifyAndGenerateCertificate(
  studentId: string,
  courseId: string,
  issuedByUserId: string
): Promise<{ eligible: boolean; reasons: string[]; certificate?: Certificate }> {
  if (typeof window !== 'undefined') {
    const res = await callCertificateJson<{ eligible: boolean; reasons?: string[]; certificate?: Certificate }>(
      '/api/certificates',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'ISSUE', student_id: studentId, course_id: courseId }),
      }
    );
    if (res.certificate) {
      if (!store.certificates) store.certificates = [];
      if (!store.certificates.some((c) => c.id === res.certificate!.id)) {
        store.certificates.push(res.certificate);
      }
    }
    return { eligible: Boolean(res.eligible), reasons: res.reasons || [], certificate: res.certificate };
  }

  let student = (store.students || []).find((s) => s.id === studentId);
  let course = (store.courses || []).find((c) => c.id === courseId);
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    if (!student) {
      const { data } = await db.from('students').select('*').eq('id', studentId).maybeSingle();
      if (data) student = data as any;
    }
    if (!course) {
      const { data } = await db.from('courses').select('*').eq('id', courseId).maybeSingle();
      if (data) course = data as any;
    }
  }
  if (!student || !course) throw new Error('Student or Course not found');

  const reasons: string[] = [];

  // Criteria 0: Course enrollment binding (G17)
  const isDirectlyEnrolled = student.course_id === course.id;
  const hasAdmission = (store.admissions || []).some(
    (a) => (a.student_id === student.id || a.email?.toLowerCase() === student.email?.toLowerCase()) && a.course_id === course.id
  );
  const hasFeeAccount = (store.studentFees || []).some(
    (f) => f.student_id === student.id && (f.course_id === course.id || f.reference_id === course.id)
  );

  if (!isDirectlyEnrolled && !hasAdmission && !hasFeeAccount) {
    reasons.push(`Student "${student.full_name}" is not enrolled in course "${course.course_name}"`);
  }

  // Criteria 1: Attendance >= 80%
  if ((student.attendance_percentage ?? 0) < 80) {
    reasons.push(`Attendance is ${student.attendance_percentage ?? 0}%, minimum 80% required`);
  }

  // Criteria 2: Course Progress >= 80%
  if ((student.course_progress ?? 0) < 80) {
    reasons.push(`Course completion is ${student.course_progress ?? 0}%, minimum 80% required`);
  }

  // Criteria 3: Outstanding fee cleared
  if ((student.outstanding_amount ?? 0) > 0) {
    reasons.push(`Outstanding balance of ₹${student.outstanding_amount} must be settled`);
  }

  // Calculate actual assignment and exam metrics (G17)
  const courseAssignments = (store.assignments || []).filter((a) => a.course_id === course.id);
  const studentSubmissions = (store.submissions || []).filter(
    (s) => s.student_id === student.id && courseAssignments.some((a) => a.id === s.assignment_id)
  );
  const assignmentRate = courseAssignments.length > 0
    ? Number(((studentSubmissions.length / courseAssignments.length) * 100).toFixed(1))
    : 100.0;

  const courseQuizzes = (store.quizzes || []).filter((q) => q.course_id === course.id);
  const studentAttempts = (store.quizAttempts || []).filter(
    (qa) => qa.student_id === student.id && courseQuizzes.some((q) => q.id === qa.quiz_id)
  );
  const avgExamScore = studentAttempts.length > 0
    ? Number((studentAttempts.reduce((sum, qa) => sum + (qa.percentage || 0), 0) / studentAttempts.length).toFixed(1))
    : 85.0;

  if (!store.certificates) store.certificates = [];

  // If already issued in live DB or store, return existing
  if (isLiveSupabaseEnabled()) {
    const { data: existingDb } = await createAdminClient()
      .from('certificates')
      .select('*')
      .eq('student_id', studentId)
      .eq('course_id', courseId)
      .eq('is_valid', true)
      .maybeSingle();
    if (existingDb) {
      return { eligible: true, reasons: [], certificate: mapCertificateRow(existingDb) };
    }
  }

  const existing = store.certificates.find(
    (c) => c.student_id === studentId && c.course_id === courseId && c.is_valid !== false
  );
  if (existing) {
    return { eligible: true, reasons: [], certificate: existing };
  }

  if (reasons.length > 0) {
    return { eligible: false, reasons };
  }

  // Generate certificate
  const sequence = store.certificates.length + 1;
  const certificate_id = generateCertificateId(course.course_code, sequence);
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${certificate_id}:${student.id}:${course.id}:${Date.now()}`)
  );
  const verificationHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const cert: Certificate = {
    id: crypto.randomUUID(),
    certificate_id,
    student_id: student.id,
    student_name: student.full_name,
    course_id: course.id,
    course_name: course.course_name,
    grade: student.course_progress >= 90 ? 'A+ (Distinction)' : 'A (First Class)',
    issue_date: new Date().toISOString().slice(0, 10),
    completion_date: new Date().toISOString().slice(0, 10),
    attendance_percentage: student.attendance_percentage,
    assignment_completion_rate: assignmentRate,
    exam_score_percentage: avgExamScore,
    verification_url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://lms.next-generpsolutions.com'}/certificate/verify/${certificate_id}`,
    pdf_url: `/api/certificates/${certificate_id}/pdf`,
    is_valid: true,
    status: 'Issued',
    created_at: new Date().toISOString(),
  };

  // Generate and persist official binary vector PDF
  try {
    const pdfRes = await generateAndSaveCertificatePdf(cert);
    if (pdfRes.pdfUrl) {
      cert.pdf_url = pdfRes.pdfUrl;
    }
  } catch (pdfErr) {
    console.warn('Certificate PDF generation warning, falling back to direct API route:', pdfErr);
  }

  if (isLiveSupabaseEnabled()) {
    const issuerUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuedByUserId)
        ? issuedByUserId
        : null;
    const { data: savedRow, error: insErr } = await createAdminClient()
      .from('certificates')
      .insert({
        id: cert.id,
        tenant_id: tenantId(student as any),
        institute_id: (student as any).institute_id || null,
        certificate_number: cert.certificate_id,
        certificate_id: cert.certificate_id,
        student_id: cert.student_id,
        student_name: cert.student_name,
        course_id: cert.course_id,
        course_name: cert.course_name,
        issue_date: cert.issue_date,
        completion_date: cert.completion_date,
        grade: cert.grade,
        pdf_url: cert.pdf_url,
        verification_hash: verificationHash,
        verification_url: cert.verification_url,
        attendance_percentage: cert.attendance_percentage,
        assignment_completion_rate: cert.assignment_completion_rate,
        exam_score_percentage: cert.exam_score_percentage,
        is_valid: true,
        status: 'Valid',
        issued_by: issuerUuid,
        created_at: cert.created_at,
      })
      .select('*')
      .single();
    if (insErr) {
      throw new Error(`Failed to persist certificate in database: ${insErr.message}`);
    }
    if (savedRow) {
      Object.assign(cert, mapCertificateRow(savedRow));
    }
  }

  store.certificates.push(cert);
  if (!isLiveSupabaseEnabled()) {
    store.persistSync();
  }

  const issuer = store.users.find((u) => u.id === issuedByUserId);
  await recordAuditLog({
    user_id: issuedByUserId,
    user_name: issuer?.full_name || 'Admin',
    user_role: issuer?.role || 'admin',
    action: 'CERTIFICATE_GENERATED',
    module: 'CERTIFICATES',
    record_id: cert.id,
    new_value: { certificate_id, student: student.full_name, course: course.course_name, pdf_url: cert.pdf_url },
  });

  // Dispatch multi-channel notification (in-app, email with PDF, WhatsApp)
  const pdfUrl = cert.pdf_url || `${process.env.NEXT_PUBLIC_APP_URL || 'https://lms.next-generpsolutions.com'}/api/certificates/${cert.certificate_id}/pdf?download=true`;
  const emailHtml = buildCertificateEmailHtml({
    studentName: student.full_name,
    courseName: course.course_name,
    certificateId: cert.certificate_id,
    grade: cert.grade,
    verificationUrl: cert.verification_url,
    pdfUrl,
  });

  dispatchMultiChannelNotification({
    userId: student.user_id || student.id,
    recipientName: student.full_name,
    recipientEmail: student.email,
    recipientPhone: student.phone,
    title: `SAP Certificate Awarded: ${course.course_name}`,
    message: `Congratulations ${student.full_name}! Your course certificate (${cert.certificate_id}) has been issued with grade ${cert.grade}.`,
    category: 'certificate',
    type: 'success',
    channels: ['in_app', 'email', 'whatsapp'],
    actionUrl: `/certificate/verify/${cert.certificate_id}`,
    metadata: { htmlTemplate: emailHtml, pdfUrl },
  }).catch((err) => console.warn('Certificate notification dispatch error:', err));

  emitSyncEvent('certificates', 'issued', {
    entity_id: cert.id,
    actor_id: issuedByUserId,
  });

  return { eligible: true, reasons: [], certificate: cert };
}

export const issueCertificate = verifyAndGenerateCertificate;

export async function revokeCertificate(
  certificateId: string,
  revokedByUserId: string,
  reason: string = 'Administrative Revocation',
  status: 'Revoked' | 'Suspended' | 'Fraudulent' = 'Revoked'
): Promise<Certificate | null> {
  if (typeof window !== 'undefined') {
    const res = await callCertificateJson<{ certificate: Certificate }>('/api/certificates', {
      method: 'POST',
      body: JSON.stringify({
        action: status === 'Fraudulent' ? 'FLAG_FRAUDULENT' : 'REVOKE',
        certificate_id: certificateId,
        reason,
      }),
    });
    if (res.certificate) {
      const idx = (store.certificates || []).findIndex((c) => c.id === res.certificate.id);
      if (idx >= 0) store.certificates[idx] = res.certificate;
    }
    return res.certificate || null;
  }

  if (!store.certificates) store.certificates = [];
  let cert = (store.certificates || []).find(
    (c) =>
      c.certificate_id?.toLowerCase() === certificateId?.toLowerCase() ||
      (c as any).certificate_number?.toLowerCase() === certificateId?.toLowerCase() ||
      c.id === certificateId
  );

  if (!cert && isLiveSupabaseEnabled()) {
    cert = await getCertificateByVerificationId(certificateId);
    if (cert) store.certificates.push(cert);
  }

  if (!cert) return null;
  const now = new Date().toISOString();
  cert.is_valid = false;
  cert.status = status;
  cert.revocation_reason = reason;
  cert.revoked_at = now;
  cert.revoked_by = revokedByUserId;

  if (isLiveSupabaseEnabled()) {
    const revokerUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(revokedByUserId)
        ? revokedByUserId
        : null;
    const { error: revErr } = await createAdminClient()
      .from('certificates')
      .update({
        is_valid: false,
        status,
        revocation_reason: reason,
        revoked_at: now,
        revoked_by: revokerUuid,
      })
      .eq('id', cert.id);
    if (revErr) {
      throw new Error(`Failed to persist certificate revocation in database: ${revErr.message}`);
    }
  } else {
    store.persistSync();
  }

  const revoker = (store.users || []).find((u) => u.id === revokedByUserId);
  await recordAuditLog({
    user_id: revokedByUserId,
    user_name: revoker?.full_name || 'Admin',
    user_role: revoker?.role || 'admin',
    action: status === 'Fraudulent' ? 'CERTIFICATE_FLAGGED_FRAUDULENT' : 'CERTIFICATE_REVOKED',
    module: 'CERTIFICATES',
    record_id: cert.id,
    new_value: { certificate_id: cert.certificate_id, reason, status, is_valid: false },
  });

  emitSyncEvent('certificates', 'revoked', {
    entity_id: cert.id,
    actor_id: revokedByUserId,
  });

  return cert;
}

export async function flagCertificateAsFraudulent(
  certificateId: string,
  flaggedByUserId: string,
  reason: string = 'Flagged as fraudulent / forged credential'
): Promise<Certificate | null> {
  return revokeCertificate(certificateId, flaggedByUserId, reason, 'Fraudulent');
}
