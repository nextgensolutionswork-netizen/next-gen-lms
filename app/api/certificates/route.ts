import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import {
  getCertificates,
  verifyAndGenerateCertificate,
  revokeCertificate,
} from '@/lib/services/certificate-service';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: [
        'super_admin',
        'admin',
        'trainer',
        'counsellor_lead',
        'placement_coordinator',
        'student',
      ],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;
    const actorTenant = tenantId(actor);

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const all = await getCertificates();
    let certificates = all.filter(
      (c: any) => actor.role === 'super_admin' || !c.tenant_id || tenantId(c) === actorTenant
    );

    if (actor.role === 'student') {
      let ownStudentId: string | undefined;
      if (isLiveSupabaseEnabled()) {
        const { data: stu } = await createAdminClient()
          .from('students')
          .select('id')
          .eq('tenant_id', actorTenant)
          .or(`user_id.eq.${actor.id},email.ilike.${actor.email}`)
          .limit(1)
          .maybeSingle();
        ownStudentId = stu?.id;
      } else {
        ownStudentId = (store.students || []).find(
          (s) => s.user_id === actor.id || s.id === actor.id || s.email?.toLowerCase() === actor.email?.toLowerCase()
        )?.id;
      }
      certificates = ownStudentId ? certificates.filter((c) => c.student_id === ownStudentId) : [];
    } else if (actor.role !== 'super_admin') {
      certificates = certificates.filter(
        (c: any) => !c.institute_id || canAccessInstituteRecord(actor, { tenant_id: actorTenant, institute_id: c.institute_id })
      );
    }

    return NextResponse.json(
      { success: true, certificates },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load certificates' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-origin certificate action rejected by CSRF guard.' },
        { status: 403 }
      );
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'trainer', 'counsellor_lead'],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const body = await request.json().catch(() => ({}));
    const action = body?.action || 'ISSUE';

    if (action === 'REVOKE' || action === 'FLAG_FRAUDULENT') {
      if (!['super_admin', 'admin'].includes(actor.role)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Only administrators may revoke or flag certificates.' },
          { status: 403 }
        );
      }
      const status = action === 'FLAG_FRAUDULENT' ? 'Fraudulent' : 'Revoked';
      const cert = await revokeCertificate(
        body.certificate_id,
        actor.id,
        body.reason || 'Administrative Revocation',
        status
      );
      if (!cert) {
        return NextResponse.json({ success: false, error: 'Certificate not found' }, { status: 404 });
      }
      return NextResponse.json({ success: true, certificate: cert });
    }

    const { student_id, course_id } = body;
    if (!student_id || !course_id) {
      return NextResponse.json(
        { success: false, error: 'student_id and course_id are required to issue certificate.' },
        { status: 400 }
      );
    }

    const result = await verifyAndGenerateCertificate(student_id, course_id, actor.id);
    if (!result.eligible) {
      return NextResponse.json(
        { success: false, eligible: false, reasons: result.reasons, error: result.reasons.join('; ') },
        { status: 422 }
      );
    }

    return NextResponse.json({ success: true, eligible: true, certificate: result.certificate }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Certificate operation failed' },
      { status: 400 }
    );
  }
}
