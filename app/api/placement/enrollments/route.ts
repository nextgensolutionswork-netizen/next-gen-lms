import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';
import {
  getPlacementEnrollments,
  createPlacementEnrollment,
  overridePlacementEligibility,
  updatePlacementEnrollmentStatus,
  assignPlacementOfficer,
} from '@/lib/services/placement-service';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student', 'consultant'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const { searchParams } = new URL(request.url);
    const status = (searchParams.get('status') || 'all') as any;
    const search = searchParams.get('search') || undefined;
    const moduleFilter = searchParams.get('module') || undefined;
    let studentId = searchParams.get('student_id') || undefined;

    // Students can strictly view only their own placement enrollment (OBS-AUTH-002)
    if (auth.user.role === 'student') {
      const student = resolveOwnStudent(store.students, auth.user);
      studentId = student?.id || auth.user.id;
    }

    let supabase: Awaited<ReturnType<typeof createServerSupabaseClient>> | undefined;
    if (isLiveSupabaseEnabled()) {
      try {
        supabase = await createServerSupabaseClient();
      } catch {
        // Ignore missing Next.js cookies() scope outside active HTTP request (e.g. unit tests)
      }
    }
    const enrollments = await getPlacementEnrollments(
      {
        status,
        search,
        module: moduleFilter,
      },
      supabase
    );

    let filtered = studentId
      ? enrollments.filter((e) => e.student_id === studentId)
      : enrollments;

    // Consultants can strictly view placement enrollments for their assigned students (read-only)
    if (auth.user.role === 'consultant') {
      const assignedIds = await resolveConsultantStudentIds(auth.user);
      filtered = filtered.filter((e) => assignedIds.has(e.student_id));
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
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator', 'student'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const rawBody = await request.json();
    const body = rawBody && typeof rawBody === 'object' ? { ...rawBody } : {};

    // MST-006: Never allow callers to spoof server-owned review/tenant/identity fields on POST
    const PRIVILEGED_FIELDS = [
      'id',
      'tenant_id',
      'institute_id',
      'institute_name',
      'enrollment_status',
      'is_placement_eligible',
      'eligibility_reasons',
      'reviewed_at',
      'reviewed_by',
      'reviewed_by_name',
      'assigned_placement_officer_id',
      'assigned_placement_officer_name',
      'internal_notes',
      'resume_status',
    ] as const;
    for (const field of PRIVILEGED_FIELDS) {
      delete body[field];
    }

    if (auth.user.role === 'student') {
      const student = resolveOwnStudent(store.students, auth.user);
      body.student_id = student?.id || auth.user.id;
      // Students may never set eligibility override fields
      delete body.eligibility_overridden;
      delete body.override_reason;
      delete body.overridden_by;
      delete body.overridden_at;
    } else if (body.eligibility_overridden === true) {
      if (typeof body.override_reason !== 'string' || !body.override_reason.trim()) {
        return NextResponse.json(
          { success: false, error: 'Mandatory justification reason is required for administrative eligibility override.' },
          { status: 400 }
        );
      }
      body.override_reason = body.override_reason.trim();
      body.overridden_by = auth.user.id;
    } else {
      delete body.eligibility_overridden;
      delete body.override_reason;
      delete body.overridden_by;
      delete body.overridden_at;
    }

    const enrollment = await createPlacementEnrollment(body, auth.user.id, auth.user.role);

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
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'placement_coordinator'],
    });

    if (auth.errorResponse) {
      return auth.errorResponse;
    }

    const body = await request.json().catch(() => ({}));
    const { action, enrollment_id, reason, status, officer_id, officer_name, notes } = body;

    if (!enrollment_id) {
      return NextResponse.json(
        { success: false, error: 'enrollment_id is required' },
        { status: 400 }
      );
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
