import { NextRequest, NextResponse } from 'next/server';
import { getCertificateByVerificationId } from '@/lib/services/certificate-service';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public credential verification endpoint.
 * Intentionally projects non-PII credential fields only (never returns student email, phone, or internal user IDs).
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const rawId = decodeURIComponent(String((await params)?.id || '')).trim();
    if (!rawId) {
      return NextResponse.json({ success: false, error: 'Certificate ID is required.' }, { status: 400 });
    }

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const cert = await getCertificateByVerificationId(rawId);
    if (!cert) {
      return NextResponse.json({ success: false, error: 'Certificate not found.' }, { status: 404 });
    }

    return NextResponse.json(
      {
        success: true,
        certificate: {
          certificate_id: cert.certificate_id,
          student_name: cert.student_name,
          course_name: cert.course_name,
          grade: cert.grade,
          issue_date: cert.issue_date,
          completion_date: cert.completion_date,
          attendance_percentage: cert.attendance_percentage,
          assignment_completion_rate: cert.assignment_completion_rate,
          exam_score_percentage: cert.exam_score_percentage,
          is_valid: cert.is_valid,
          status: cert.status || (cert.is_valid ? 'Valid' : 'Revoked'),
          revocation_reason: cert.revocation_reason || null,
          revoked_at: cert.revoked_at || null,
          pdf_url: cert.is_valid ? `/api/certificates/${cert.certificate_id}/pdf` : null,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Certificate verification lookup failed' },
      { status: 500 }
    );
  }
}
