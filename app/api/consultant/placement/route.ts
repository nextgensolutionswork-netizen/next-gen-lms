import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { canActorAccessInstitute } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { STUDENT_LIST_COLUMNS } from '@/lib/db/projections';
import { evaluateFinalMockPlacementEligibility } from '@/lib/utils/placement-eligibility';
import type {
  CourseModule,
  JobApplication,
  ModuleMockInterview,
  PlacementEnrollment,
  PlacementProfile,
  Student,
} from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor) || 'default';
    const isConsultant = actor.role === 'consultant';
    const { searchParams } = req.nextUrl;

    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const courseFilter = (searchParams.get('course_id') || 'All').trim();
    const trainingModeFilter = (searchParams.get('training_mode') || 'All').trim();
    const placementStatusFilter = (searchParams.get('placement_status') || 'All').trim();

    const assignedIdsSet = isConsultant
      ? await resolveConsultantStudentIds(actor)
      : null;

    let students: Student[] = [];
    let dashboardProfiles: Array<{
      student_id: string;
      consultant_student_status?: string | null;
      consultant_name?: string | null;
      current_topic?: string | null;
      planned_end_date?: string | null;
      actual_end_date?: string | null;
    }> = [];
    let placementProfiles: PlacementProfile[] = [];
    let placementEnrollments: PlacementEnrollment[] = [];
    let mockInterviews: ModuleMockInterview[] = [];
    let jobApplications: JobApplication[] = [];
    let courseModules: CourseModule[] = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const assignedIds = assignedIdsSet ? Array.from(assignedIdsSet) : null;

      if (isConsultant && (!assignedIds || assignedIds.length === 0)) {
        return NextResponse.json(
          {
            success: true,
            summary: {
              totalStudents: 0,
              inPlacement: 0,
              placed: 0,
              mocksCleared: 0,
              applicationsTotal: 0,
              readyForPlacement: 0,
            },
            filters: { courses: [] },
            students: [],
          },
          { headers: { 'Cache-Control': 'private, no-store' } }
        );
      }

      let stuQuery = db
        .from('students')
        .select(STUDENT_LIST_COLUMNS)
        .eq('tenant_id', actorTenant);
      if (assignedIds) stuQuery = stuQuery.in('id', assignedIds);

      const dashQuery = assignedIds
        ? db
            .from('student_dashboard_profiles')
            .select('student_id, consultant_student_status, consultant_name, current_topic, planned_end_date, actual_end_date')
            .in('student_id', assignedIds)
        : db
            .from('student_dashboard_profiles')
            .select('student_id, consultant_student_status, consultant_name, current_topic, planned_end_date, actual_end_date')
            .eq('tenant_id', actorTenant);

      let ppQuery = db
        .from('placement_profiles')
        .select('student_id, placement_status, resume_status, mock_interview_status, technical_interview_score, hr_interview_score, placed_company, placed_package_lpa, placed_date');
      if (assignedIds) ppQuery = ppQuery.in('student_id', assignedIds);

      let enrQuery = db
        .from('placement_enrollments')
        .select('id, student_id, enrollment_status, is_placement_eligible, created_at');
      if (assignedIds) enrQuery = enrQuery.in('student_id', assignedIds);

      let mockQuery = db
        .from('module_mock_interviews')
        .select('id, student_id, status, score, total_score, interview_date, module_id, attempt_number, remarks, evaluated_by, evaluated_by_name')
        .eq('tenant_id', actorTenant);
      if (assignedIds) mockQuery = mockQuery.in('student_id', assignedIds);

      let appQuery = db
        .from('job_applications')
        .select('id, job_id, job_title, company_name, student_id, status, applied_at, tenant_id');
      if (assignedIds) appQuery = appQuery.in('student_id', assignedIds);

      const modQuery = db.from('course_modules').select('id, course_id, title');

      const [stuRes, dashRes, ppRes, enrRes, mockRes, appRes, modRes] = await Promise.all([
        stuQuery,
        dashQuery,
        ppQuery,
        enrQuery,
        mockQuery,
        appQuery,
        modQuery,
      ]);

      students = ((stuRes.data || []) as Student[]).filter((s) =>
        actor.role === 'super_admin' || canActorAccessInstitute(actor, s.institute_id)
      );
      dashboardProfiles = (dashRes.data || []) as any[];
      placementProfiles = (ppRes.data || []) as PlacementProfile[];
      placementEnrollments = (enrRes.data || []) as PlacementEnrollment[];
      mockInterviews = (mockRes.data || []) as ModuleMockInterview[];
      jobApplications = (appRes.data || []) as JobApplication[];
      courseModules = (modRes.data || []) as CourseModule[];
    } else {
      students = (store.students || []).filter((s) => {
        if ((s.tenant_id || 'default') !== actorTenant) return false;
        if (actor.role !== 'super_admin' && !canActorAccessInstitute(actor, s.institute_id)) {
          return false;
        }
        if (assignedIdsSet) return assignedIdsSet.has(s.id);
        return true;
      });
      const stuSet = new Set(students.map((s) => s.id));
      dashboardProfiles = (store.studentDashboardProfiles || []).filter(
        (p) => p.student_id && stuSet.has(p.student_id)
      ) as any[];
      placementProfiles = (store.placementProfiles || []).filter((p) =>
        stuSet.has(p.student_id)
      );
      placementEnrollments = (store.placementEnrollments || []).filter((e) =>
        stuSet.has(e.student_id)
      );
      mockInterviews = (store.moduleMockInterviews || []).filter(
        (m) =>
          (m.tenant_id || 'default') === actorTenant &&
          Boolean(m.student_id && stuSet.has(m.student_id))
      );
      jobApplications = (store.jobApplications || []).filter(
        (a) =>
          (a.tenant_id || 'default') === actorTenant &&
          Boolean(a.student_id && stuSet.has(a.student_id))
      );
      courseModules = (store.modules || []) as CourseModule[];
    }

    // Deduplicate students by stable ID
    const uniqueStudentMap = new Map<string, Student>();
    for (const s of students) {
      if (s?.id && !uniqueStudentMap.has(s.id)) {
        uniqueStudentMap.set(s.id, s);
      }
    }
    const uniqueStudents = Array.from(uniqueStudentMap.values());

    const dashByStu = new Map(dashboardProfiles.map((p) => [p.student_id, p]));
    const ppByStu = new Map(placementProfiles.map((p) => [p.student_id, p]));

    const enrByStu = new Map<string, PlacementEnrollment>();
    for (const e of placementEnrollments) {
      const prev = enrByStu.get(e.student_id);
      if (!prev || String(e.created_at || '') >= String(prev.created_at || '')) {
        enrByStu.set(e.student_id, e);
      }
    }

    const mocksByStu = new Map<string, ModuleMockInterview[]>();
    for (const m of mockInterviews) {
      if (!m.student_id) continue;
      const list = mocksByStu.get(m.student_id) || [];
      list.push(m);
      mocksByStu.set(m.student_id, list);
    }

    const appsByStu = new Map<string, JobApplication[]>();
    for (const a of jobApplications) {
      if (!a.student_id) continue;
      const list = appsByStu.get(a.student_id) || [];
      list.push(a);
      appsByStu.set(a.student_id, list);
    }

    // Build dynamic course options strictly from authorized students
    const courseOptionMap = new Map<string, string>();
    for (const s of uniqueStudents) {
      if (s.course_id && s.course_name) {
        courseOptionMap.set(s.course_id, s.course_name);
      }
    }

    const rows = uniqueStudents.map((s) => {
      const dash = dashByStu.get(s.id);
      const pp = ppByStu.get(s.id);
      const enr = enrByStu.get(s.id);
      const sMocks = [...(mocksByStu.get(s.id) || [])].sort((a, b) =>
        String(b.interview_date || '').localeCompare(String(a.interview_date || ''))
      );
      const sApps = [...(appsByStu.get(s.id) || [])].sort((a, b) =>
        String(b.applied_at || '').localeCompare(String(a.applied_at || ''))
      );

      const clearedMocks = sMocks.filter((m) => m.status === 'Cleared').length;
      const pendingMocks = sMocks.filter((m) => m.status === 'Pending').length;
      const reattemptMocks = sMocks.filter((m) => m.status === 'Reattempt').length;
      const notClearedMocks = sMocks.filter((m) => m.status === 'Not Cleared').length;
      const latestMock = sMocks[0] || null;
      const latestApp = sApps[0] || null;

      const effectivePlacementStatus =
        pp?.placement_status || s.placement_status || 'Not Started';

      let readiness: 'Ready' | 'In Progress' | 'Not Ready' = 'Not Ready';
      if (
        enr?.is_placement_eligible === true ||
        (pp?.resume_status === 'Reviewed & Approved' &&
          (pp?.mock_interview_status === 'Completed' || clearedMocks > 0))
      ) {
        readiness = 'Ready';
      } else if (
        (typeof s.course_progress === 'number' && s.course_progress >= 50) ||
        clearedMocks > 0 ||
        pp?.resume_status === 'Pending Review' ||
        enr?.enrollment_status
      ) {
        readiness = 'In Progress';
      }

      const finalMockEligibility = evaluateFinalMockPlacementEligibility({
        modules: courseModules.filter((m) => !m.course_id || m.course_id === s.course_id),
        interviews: sMocks,
        existingEnrollment: enr || null,
        consultantStudentStatus: dash?.consultant_student_status || null,
      });

      return {
        id: s.id,
        student_unique_id: s.student_unique_id || s.student_code || '—',
        full_name: s.full_name,
        email: s.email,
        phone: s.phone || null,
        photo_url: s.photo_url || s.profile_photo || null,
        course_id: s.course_id || null,
        course_name: s.course_name || '—',
        training_mode: (s as any).training_mode || null,
        assigned_consultant: dash?.consultant_name || s.consultant_name || null,
        course_progress: typeof s.course_progress === 'number' ? s.course_progress : 0,
        training_status: dash?.consultant_student_status || s.status || 'Active',
        placement_status: effectivePlacementStatus,
        enrollment_status: enr?.enrollment_status || null,
        is_placement_eligible: enr?.is_placement_eligible ?? finalMockEligibility.eligible,
        final_mock_status: finalMockEligibility.finalMockStatus,
        final_mock_date: finalMockEligibility.finalMockDate,
        final_mock_score: finalMockEligibility.finalMockScore,
        final_mock_evaluator_name: finalMockEligibility.evaluatedByName,
        transfer_status: finalMockEligibility.transferStatus,
        transfer_reason: finalMockEligibility.reason,
        resume_status: pp?.resume_status || null,
        mock_interview_status: pp?.mock_interview_status || null,
        technical_interview_score: pp?.technical_interview_score ?? null,
        hr_interview_score: pp?.hr_interview_score ?? null,
        placed_company: pp?.placed_company || null,
        placed_package_lpa: pp?.placed_package_lpa ?? null,
        placed_date: pp?.placed_date || null,
        readiness,
        mock_summary: {
          total: sMocks.length,
          cleared: clearedMocks,
          pending: pendingMocks,
          reattempt: reattemptMocks,
          not_cleared: notClearedMocks,
          latest_date: latestMock?.interview_date || null,
          latest_status: latestMock?.status || null,
          latest_score: latestMock?.total_score ?? latestMock?.score ?? null,
        },
        applications_count: sApps.length,
        latest_application: latestApp
          ? {
              company_name: latestApp.company_name || null,
              job_title: latestApp.job_title || null,
              status: latestApp.status,
              applied_at: latestApp.applied_at,
            }
          : null,
      };
    });

    const filteredRows = rows.filter((r) => {
      if (courseFilter !== 'All' && r.course_id !== courseFilter) return false;
      if (trainingModeFilter !== 'All' && (r.training_mode || '') !== trainingModeFilter) {
        return false;
      }
      if (placementStatusFilter !== 'All' && r.placement_status !== placementStatusFilter) {
        return false;
      }
      if (search) {
        const hay = [
          r.full_name,
          r.student_unique_id,
          r.email,
          r.phone,
          r.course_name,
          r.placement_status,
          r.placed_company,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const summary = {
      totalStudents: filteredRows.length,
      inPlacement: filteredRows.filter(
        (r) =>
          r.placement_status !== 'Not Started' ||
          Boolean(r.enrollment_status) ||
          r.training_status === 'Placements' ||
          r.training_status === 'Moved to Placements'
      ).length,
      placed: filteredRows.filter(
        (r) => r.placement_status === 'Placed' || r.training_status === 'Placed'
      ).length,
      readyForPlacement: filteredRows.filter((r) => r.readiness === 'Ready').length,
      mocksCleared: filteredRows.reduce((sum, r) => sum + r.mock_summary.cleared, 0),
      applicationsTotal: filteredRows.reduce((sum, r) => sum + r.applications_count, 0),
    };

    return NextResponse.json(
      {
        success: true,
        summary,
        filters: {
          courses: Array.from(courseOptionMap.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        },
        students: filteredRows,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    console.error('[API /consultant/placement] GET error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load placement records.' },
      { status: 500 }
    );
  }
}
