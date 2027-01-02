import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { canActorAccessInstitute } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { recordAuditLog } from '@/lib/services/audit-service';
import { upsertStudentDashboardProfile } from '@/lib/services/student-dashboard-service';
import { evaluateFinalMockPlacementEligibility } from '@/lib/utils/placement-eligibility';
import type {
  CourseModule,
  ModuleMockInterview,
  PlacementEnrollment,
  PlacementProfile,
  Student,
  UserProfile,
} from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = [
  'consultant',
  'admin',
  'super_admin',
  'placement_coordinator',
] as const;

// In-process concurrency guard to prevent duplicate simultaneous transfers for the same student
const inFlightTransfers = new Set<string>();

async function loadStudentTransferContext(studentId: string, actor: UserProfile) {
  const actorTenant = tenantId(actor) || 'default';

  let student: Student | null = null;
  let modules: CourseModule[] = [];
  let interviews: ModuleMockInterview[] = [];
  let existingEnrollment: PlacementEnrollment | null = null;
  let existingProfile: PlacementProfile | null = null;
  let consultantStudentStatus: string | null = null;
  let courseName = '';

  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data: stuData, error: stuErr } = await db
      .from('students')
      .select('id, full_name, student_code, admission_number, email, phone, course_id, batch_id, institute_id, institute_name, placement_status, tenant_id')
      .eq('id', studentId)
      .eq('tenant_id', actorTenant)
      .maybeSingle();

    if (stuErr) throw new Error(stuErr.message || 'Unable to load student.');
    student = (stuData as Student) || null;
    if (!student) return null;

    const [courseRes, modRes, intRes, enrRes, ppRes, dashRes] = await Promise.all([
      student.course_id
        ? db.from('courses').select('id, course_name').eq('id', student.course_id).maybeSingle()
        : Promise.resolve({ data: null }),
      db.from('course_modules').select('id, course_id, title').eq('course_id', student.course_id),
      db
        .from('module_mock_interviews')
        .select('id, module_id, status, score, total_score, remarks, interview_date, attempt_number, evaluated_by, evaluated_by_name, created_at')
        .eq('tenant_id', actorTenant)
        .eq('student_id', studentId),
      db
        .from('placement_enrollments')
        .select('id, student_id, enrollment_status, is_placement_eligible, created_at')
        .eq('student_id', studentId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('placement_profiles')
        .select('id, student_id, placement_status')
        .eq('student_id', studentId)
        .maybeSingle(),
      db
        .from('student_dashboard_profiles')
        .select('consultant_student_status')
        .eq('student_id', studentId)
        .maybeSingle(),
    ]);

    courseName = typeof courseRes.data?.course_name === 'string' ? courseRes.data.course_name : '';
    modules = (modRes.data || []) as CourseModule[];
    interviews = (intRes.data || []) as ModuleMockInterview[];
    existingEnrollment = (enrRes.data as PlacementEnrollment) || null;
    existingProfile = (ppRes.data as PlacementProfile) || null;
    consultantStudentStatus = dashRes.data?.consultant_student_status || null;
  } else {
    student =
      (store.students || []).find(
        (s) => s.id === studentId && (s.tenant_id || 'default') === actorTenant
      ) || null;
    if (!student) return null;

    const course = (store.courses || []).find((c) => c.id === student!.course_id);
    courseName = course?.course_name || student.course_name || '';
    modules = (store.modules || []).filter((m) => m.course_id === student!.course_id);
    interviews = (store.moduleMockInterviews || []).filter(
      (i) => (i.tenant_id || 'default') === actorTenant && i.student_id === studentId
    );
    existingEnrollment =
      (store.placementEnrollments || []).find((e) => e.student_id === studentId) || null;
    existingProfile =
      (store.placementProfiles || []).find((p) => p.student_id === studentId) || null;
    const dash = (store.studentDashboardProfiles || []).find(
      (p) => p.student_id === studentId
    );
    consultantStudentStatus = dash?.consultant_student_status || null;
  }

  return {
    student,
    courseName,
    modules,
    interviews,
    existingEnrollment,
    existingProfile,
    consultantStudentStatus,
  };
}

async function authorizeStudentActor(student: Student, actor: UserProfile): Promise<boolean> {
  if (actor.role !== 'super_admin' && !canActorAccessInstitute(actor, student.institute_id)) {
    return false;
  }
  if (actor.role === 'consultant') {
    const assignedIds = await resolveConsultantStudentIds(actor);
    return assignedIds.has(student.id);
  }
  return true;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id: studentId } = await params;
    const ctx = await loadStudentTransferContext(studentId, auth.user);
    if (!ctx) {
      return NextResponse.json(
        { success: false, error: 'Student record not found.' },
        { status: 404 }
      );
    }

    const authorized = await authorizeStudentActor(ctx.student, auth.user);
    if (!authorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You are not authorized to access this student.' },
        { status: 403 }
      );
    }

    const eligibility = evaluateFinalMockPlacementEligibility({
      modules: ctx.modules,
      interviews: ctx.interviews,
      existingEnrollment: ctx.existingEnrollment,
      consultantStudentStatus: ctx.consultantStudentStatus,
    });

    return NextResponse.json(
      {
        success: true,
        eligibility,
        enrollment: ctx.existingEnrollment
          ? {
              id: ctx.existingEnrollment.id,
              enrollment_status: ctx.existingEnrollment.enrollment_status,
              created_at: ctx.existingEnrollment.created_at,
            }
          : null,
        placementStatus:
          ctx.existingProfile?.placement_status || ctx.student.placement_status || 'Not Started',
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to check placement eligibility.' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: studentId } = await params;

  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    if (inFlightTransfers.has(studentId)) {
      return NextResponse.json(
        { success: false, error: 'A placement transfer is already in progress for this student.' },
        { status: 409 }
      );
    }

    inFlightTransfers.add(studentId);
    try {
      const ctx = await loadStudentTransferContext(studentId, auth.user);
      if (!ctx) {
        return NextResponse.json(
          { success: false, error: 'Student record not found.' },
          { status: 404 }
        );
      }

      const authorized = await authorizeStudentActor(ctx.student, auth.user);
      if (!authorized) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You are not authorized to transfer this student.' },
          { status: 403 }
        );
      }

      // Server-side revalidation of Final Mock completion & duplicate enrollment
      const eligibility = evaluateFinalMockPlacementEligibility({
        modules: ctx.modules,
        interviews: ctx.interviews,
        existingEnrollment: ctx.existingEnrollment,
        consultantStudentStatus: ctx.consultantStudentStatus,
      });

      if (eligibility.alreadyTransferred) {
        return NextResponse.json(
          { success: false, error: eligibility.reason, eligibility },
          { status: 409 }
        );
      }

      if (!eligibility.eligible) {
        return NextResponse.json(
          { success: false, error: eligibility.reason, eligibility },
          { status: 400 }
        );
      }

      const actor = auth.user;
      const actorTenant = tenantId(actor) || 'default';
      const now = new Date().toISOString();

      const enrollmentRecord: Partial<PlacementEnrollment> = {
        id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tenant_id: actorTenant,
        institute_id: ctx.student.institute_id || null,
        institute_name: ctx.student.institute_name || null,
        student_id: ctx.student.id,
        student_name: ctx.student.full_name,
        admission_number: ctx.student.admission_number || '',
        student_code: ctx.student.student_code || '',
        email: ctx.student.email,
        mobile_number: ctx.student.phone || '',
        whatsapp_number: ctx.student.phone || '',
        course_id: ctx.student.course_id,
        course_name: ctx.courseName,
        sap_module: ctx.courseName || 'SAP',
        batch_id: ctx.student.batch_id || undefined,
        enrollment_status: 'Under Review',
        is_placement_eligible: true,
        eligibility_reasons: [
          `Final Mock completed (${eligibility.finalMockStatus}) on ${eligibility.finalMockDate || now.slice(0, 10)}`,
          `Transferred by ${actor.full_name} (${actor.role}) at ${now}`,
        ],
        created_at: now,
        updated_at: now,
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        // Double-check duplicate right before insert
        const { data: dupCheck } = await db
          .from('placement_enrollments')
          .select('id')
          .eq('student_id', ctx.student.id)
          .limit(1)
          .maybeSingle();

        if (dupCheck?.id) {
          return NextResponse.json(
            {
              success: false,
              error: 'Student has already been transferred to Placement.',
            },
            { status: 409 }
          );
        }

        const { data: insertedEnr, error: insErr } = await db
          .from('placement_enrollments')
          .insert({
            id: enrollmentRecord.id,
            student_id: enrollmentRecord.student_id,
            student_name: enrollmentRecord.student_name,
            admission_number: enrollmentRecord.admission_number,
            student_code: enrollmentRecord.student_code,
            email: enrollmentRecord.email,
            mobile_number: enrollmentRecord.mobile_number,
            whatsapp_number: enrollmentRecord.whatsapp_number,
            course_id: enrollmentRecord.course_id,
            course_name: enrollmentRecord.course_name,
            sap_module: enrollmentRecord.sap_module,
            enrollment_status: enrollmentRecord.enrollment_status,
            is_placement_eligible: true,
            eligibility_reasons: enrollmentRecord.eligibility_reasons,
            tenant_id: actorTenant,
            institute_id: enrollmentRecord.institute_id,
            institute_name: enrollmentRecord.institute_name,
            created_at: now,
            updated_at: now,
          })
          .select('id, student_id, enrollment_status, is_placement_eligible, created_at')
          .single();

        if (insErr) {
          throw new Error(insErr.message || 'Failed to create placement enrollment.');
        }

        if (!ctx.existingProfile) {
          await db.from('placement_profiles').insert({
            id: `pp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            student_id: ctx.student.id,
            student_name: ctx.student.full_name,
            resume_status: 'Not Uploaded',
            mock_interview_status: 'Completed',
            placement_status: 'Not Started',
            created_at: now,
            updated_at: now,
          });
        }

        await upsertStudentDashboardProfile(
          ctx.student.id,
          { consultant_student_status: 'Moved to Placements' },
          actor
        );

        await recordAuditLog({
          user_id: actor.id,
          user_name: actor.full_name,
          user_role: actor.role,
          action: 'MOVE_STUDENT_TO_PLACEMENT',
          module: 'Placement',
          record_id: insertedEnr.id,
          new_value: {
            student_id: ctx.student.id,
            student_name: ctx.student.full_name,
            final_mock_status: eligibility.finalMockStatus,
            final_mock_date: eligibility.finalMockDate,
            final_mock_evaluator: eligibility.evaluatedByName,
            transferred_by: actor.id,
            transferred_by_name: actor.full_name,
            transferred_at: now,
          },
        });

        return NextResponse.json(
          {
            success: true,
            enrollment: insertedEnr,
            message: 'Student successfully transferred to Placement.',
          },
          { status: 201 }
        );
      }

      // Local / test store path
      const dupLocal = (store.placementEnrollments || []).find(
        (e) => e.student_id === ctx.student.id
      );
      if (dupLocal) {
        return NextResponse.json(
          { success: false, error: 'Student has already been transferred to Placement.' },
          { status: 409 }
        );
      }

      if (!store.placementEnrollments) store.placementEnrollments = [];
      store.placementEnrollments.unshift(enrollmentRecord as PlacementEnrollment);

      if (!ctx.existingProfile) {
        if (!store.placementProfiles) store.placementProfiles = [];
        store.placementProfiles.push({
          id: `pp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          student_id: ctx.student.id,
          student_name: ctx.student.full_name,
          resume_status: 'Not Uploaded',
          mock_interview_status: 'Completed',
          skills: [],
          experience_years: 0,
          preferred_location: '',
          expected_salary_lpa: 0,
          placement_status: 'Not Started',
          created_at: now,
          updated_at: now,
        });
      }

      // Update consultant_student_status in dashboard profile (do NOT mark student as Placed or remove from students)
      const dashIdx = (store.studentDashboardProfiles || []).findIndex(
        (p) => p.student_id === ctx.student.id
      );
      if (dashIdx >= 0) {
        store.studentDashboardProfiles[dashIdx] = {
          ...store.studentDashboardProfiles[dashIdx],
          consultant_student_status: 'Moved to Placements',
          updated_at: now,
        };
      }
      store.persist();

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        action: 'MOVE_STUDENT_TO_PLACEMENT',
        module: 'Placement',
        record_id: enrollmentRecord.id!,
        new_value: {
          student_id: ctx.student.id,
          student_name: ctx.student.full_name,
          final_mock_status: eligibility.finalMockStatus,
          final_mock_date: eligibility.finalMockDate,
          final_mock_evaluator: eligibility.evaluatedByName,
          transferred_by: actor.id,
          transferred_by_name: actor.full_name,
          transferred_at: now,
        },
      });

      return NextResponse.json(
        {
          success: true,
          enrollment: enrollmentRecord,
          message: 'Student successfully transferred to Placement.',
        },
        { status: 201 }
      );
    } finally {
      inFlightTransfers.delete(studentId);
    }
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to move student to Placement.' },
      { status: 500 }
    );
  }
}
