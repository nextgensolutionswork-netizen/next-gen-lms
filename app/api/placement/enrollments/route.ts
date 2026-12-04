import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import {
  getPlacementEnrollments,
  getPlacementEnrollmentHistory,
  createPlacementEnrollment,
  overridePlacementEligibility,
  updatePlacementEnrollmentStatus,
  assignPlacementOfficer,
  addInternalNoteToEnrollment,
  verifyEnrollmentDocument,
  requestReEnrollment,
  evaluatePlacementEligibility,
} from '@/lib/services/placement-service';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const { searchParams } = new URL(request.url);
    const enrollmentIdParam = searchParams.get('enrollment_id') || undefined;
    if (enrollmentIdParam && searchParams.get('include_history') === 'true') {
      const history = await getPlacementEnrollmentHistory(enrollmentIdParam);
      return NextResponse.json({ success: true, history }, { headers: { 'Cache-Control': 'no-store, private' } });
    }
    const status = (searchParams.get('status') || 'all') as any;
    const search = searchParams.get('search') || undefined;
    const moduleFilter = searchParams.get('module') || undefined;
    let studentId = searchParams.get('student_id') || undefined;

    // Students can strictly view only their own placement enrollment
    if (auth.user.role === 'student') {
      const student = (store.students || []).find(
        (s) => s.user_id === auth.user.id || s.id === auth.user.id || (s.email && s.email.toLowerCase() === auth.user.email?.toLowerCase())
      );
      studentId = student?.id || auth.user.id;
    }

    const enrollments = await getPlacementEnrollments({
      status,
      search,
      module: moduleFilter,
    });

    const actorTenant = tenantId(auth.user);
    let filtered = enrollments.filter((e: any) => {
      if (auth.user.role !== 'super_admin' && e.tenant_id && tenantId(e) !== actorTenant) {
        return false;
      }
      if (auth.user.role !== 'super_admin' && auth.user.role !== 'student') {
        const stu = (store.students || []).find((s) => s.id === e.student_id);
        if (!canAccessInstituteRecord(auth.user, { tenant_id: tenantId(e), institute_id: e.institute_id || stu?.institute_id || null })) {
          return false;
        }
      }
      return true;
    });
    if (studentId) {
      filtered = filtered.filter((e) => e.student_id === studentId);
    }

    return NextResponse.json(
      {
        success: true,
        enrollments: filtered,
        total: filtered.length,
        isLiveDatabase: isLiveSupabaseEnabled(),
      },
      {
        headers: {
          'Cache-Control': 'no-store, private',
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Failed to retrieve placement enrollments',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const body = await request.json();
    let studentIdToUse = body.student_id;

    if (auth.user.role === 'student') {
      const student = (store.students || []).find(
        (s) => s.id === auth.user.id || (s.email && s.email.toLowerCase() === auth.user.email?.toLowerCase())
      );
      studentIdToUse = student?.id || auth.user.id;
      body.student_id = studentIdToUse;
    }

    const enrollment = await createPlacementEnrollment(body, auth.user.id);

    return NextResponse.json(
      {
        success: true,
        enrollment,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Failed to create placement enrollment',
      },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const body = await request.json().catch(() => ({}));
    const { action, enrollment_id, student_id, reason, status, officer_id, officer_name, notes, document_id, is_verified } = body;

    if (action === 'RE_ENROLL') {
      const targetStudentId =
        auth.user.role === 'student'
          ? ((store.students || []).find((s) => s.user_id === auth.user.id || s.id === auth.user.id)?.id || auth.user.id)
          : student_id;
      if (!targetStudentId || !reason?.trim()) {
        return NextResponse.json({ success: false, error: 'student_id and reason are required for re-enrollment.' }, { status: 400 });
      }
      const enrollment = await requestReEnrollment(targetStudentId, reason.trim());
      return NextResponse.json({ success: true, enrollment });
    }

    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot modify coordinator enrollment actions.' },
        { status: 403 }
      );
    }

    if (!enrollment_id) {
      return NextResponse.json(
        { success: false, error: 'enrollment_id is required' },
        { status: 400 }
      );
    }

    const enrollmentsList = await getPlacementEnrollments();
    const targetRecord = enrollmentsList.find((e) => e.id === enrollment_id);
    if (targetRecord && auth.user.role !== 'super_admin') {
      if (tenantId(targetRecord) !== tenantId(auth.user) || !canAccessInstituteRecord(auth.user, { tenant_id: tenantId(targetRecord), institute_id: targetRecord.institute_id || null })) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant or cross-institute placement update denied.' }, { status: 403 });
      }
    }

    if (action === 'OVERRIDE_ELIGIBILITY' || action === 'override') {
      if (!reason || !reason.trim()) {
        return NextResponse.json(
          { success: false, error: 'Mandatory justification reason is required for administrative eligibility override.' },
          { status: 400 }
        );
      }

      const updated = await overridePlacementEligibility(
        enrollment_id,
        auth.user.id,
        reason.trim(),
        auth.user.role,
        (auth.user as any).full_name || auth.user.email
      );

      return NextResponse.json({
        success: true,
        enrollment: updated,
        message: 'Placement eligibility override successfully granted.',
      });
    }

    if (action === 'UPDATE_STATUS') {
      if (!status) {
        return NextResponse.json({ success: false, error: 'status is required' }, { status: 400 });
      }
      const updated = await updatePlacementEnrollmentStatus(
        enrollment_id,
        status,
        auth.user.id,
        reason,
        notes
      );
      return NextResponse.json({ success: true, enrollment: updated });
    }

    if (action === 'ASSIGN_OFFICER') {
      if (!officer_id || !officer_name) {
        return NextResponse.json({ success: false, error: 'officer_id and officer_name are required' }, { status: 400 });
      }
      const updated = await assignPlacementOfficer(enrollment_id, officer_id, officer_name, auth.user.id);
      return NextResponse.json({ success: true, enrollment: updated });
    }

    if (action === 'ADD_NOTE') {
      if (!notes?.trim()) {
        return NextResponse.json({ success: false, error: 'note text is required' }, { status: 400 });
      }
      const updated = await addInternalNoteToEnrollment(enrollment_id, notes.trim(), auth.user.id);
      return NextResponse.json({ success: true, enrollment: updated });
    }

    if (action === 'VERIFY_DOCUMENT') {
      if (!document_id || typeof is_verified !== 'boolean') {
        return NextResponse.json({ success: false, error: 'document_id and boolean is_verified are required' }, { status: 400 });
      }
      const updated = await verifyEnrollmentDocument(enrollment_id, document_id, is_verified, notes, auth.user.id);
      return NextResponse.json({ success: true, enrollment: updated });
    }

    if (action === 'EVALUATE_ELIGIBILITY') {
      if (!targetRecord) {
        return NextResponse.json({ success: false, error: 'Placement enrollment not found' }, { status: 404 });
      }
      const evaluation = await evaluatePlacementEligibility(targetRecord.student_id);
      return NextResponse.json({ success: true, evaluation });
    }

    return NextResponse.json(
      { success: false, error: `Unsupported action: ${action}` },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update placement enrollment' },
      { status: err.message?.includes('Unauthorized') ? 403 : 400 }
    );
  }
}
