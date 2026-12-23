import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { resolveConsultantStudentIds } from '@/lib/auth/admission-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const actorTenant = tenantId(actor);
    const { searchParams } = req.nextUrl;
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const studentId = searchParams.get('student_id') || '';

    const isConsultant = actor.role === 'consultant';
    const assignedStudentIds = isConsultant ? await resolveConsultantStudentIds(actor) : null;

    if (isConsultant && isLiveSupabaseEnabled() && assignedStudentIds) {
      try {
        const db = createAdminClient();
        const { data } = await db
          .from('student_dashboard_profiles')
          .select('student_id')
          .eq('consultant_id', actor.id);
        for (const row of data || []) {
          if (row?.student_id) assignedStudentIds.add(String(row.student_id));
        }
      } catch {}
    }

    let students: Array<{ id: string; full_name: string; student_code?: string; course_id?: string | null; course_name?: string | null }> = [];
    let courses: Array<{ id: string; course_name: string }> = [];
    let tickets: Array<{ id: string; ticket_number: string; title: string; status: string; student_id?: string | null }> = [];
    let mockInterviews: Array<{ id: string; student_id: string; module_id: string; status: string; interview_date: string }> = [];
    let onboardingCases: Array<{ id: string; case_number: string; student_id: string; status: string }> = [];
    let consultants: Array<{ id: string; full_name: string }> = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();

      // Courses
      const { data: cData } = await db.from('courses').select('id, course_name').order('course_name');
      courses = (cData || []) as any[];
      const courseMap = new Map(courses.map((c) => [c.id, c.course_name]));

      // Students (server-side limited search)
      if (!isConsultant || (assignedStudentIds && assignedStudentIds.size > 0)) {
        let sq = db
          .from('students')
          .select('id, full_name, student_code, course_id, tenant_id')
          .eq('tenant_id', actorTenant)
          .order('full_name')
          .limit(50);

        if (isConsultant && assignedStudentIds) {
          sq = sq.in('id', Array.from(assignedStudentIds));
        }
        if (search) {
          sq = sq.ilike('full_name', `%${search}%`);
        }

        const { data: sData } = await sq;
        students = (sData || []).map((s: any) => ({
          id: s.id,
          full_name: s.full_name,
          student_code: s.student_code,
          course_id: s.course_id,
          course_name: s.course_id ? courseMap.get(s.course_id) || null : null,
        }));
      }

      // If a specific student is selected, fetch their multi-course enrollments, tickets, mock interviews, onboarding cases
      if (studentId) {
        const [{ data: admData }, { data: tData }, { data: mData }, { data: oData }] = await Promise.all([
          db
            .from('admissions')
            .select('id, course_id')
            .eq('student_id', studentId)
            .eq('tenant_id', actorTenant),
          db
            .from('student_doubts')
            .select('id, ticket_number, title, status, student_id')
            .eq('student_id', studentId)
            .order('updated_at', { ascending: false })
            .limit(30),
          db
            .from('module_mock_interviews')
            .select('id, student_id, module_id, status, interview_date')
            .eq('student_id', studentId)
            .order('interview_date', { ascending: false })
            .limit(30),
          db
            .from('onboarding_cases')
            .select('id, case_number, student_id, status')
            .eq('student_id', studentId)
            .limit(10),
        ]);

        const enrolledCourseIds = new Set<string>();
        for (const a of admData || []) {
          if (a.course_id) enrolledCourseIds.add(String(a.course_id));
        }
        if (enrolledCourseIds.size > 0) {
          courses = courses.filter((c) => enrolledCourseIds.has(c.id));
        }
        tickets = (tData || []) as any[];
        mockInterviews = (mData || []) as any[];
        onboardingCases = (oData || []) as any[];
      }

      if (!isConsultant) {
        const { data: uData } = await db
          .from('profiles')
          .select('id, full_name')
          .eq('role', 'consultant')
          .eq('is_active', true)
          .order('full_name');
        consultants = (uData || []) as any[];
      }
    } else {
      courses = (store.courses || []).map((c) => ({ id: c.id, course_name: c.course_name }));
      const courseMap = new Map(courses.map((c) => [c.id, c.course_name]));

      students = (store.students || [])
        .filter((s) => {
          if (tenantId(s) !== actorTenant) return false;
          if (isConsultant && assignedStudentIds && !assignedStudentIds.has(s.id)) return false;
          if (search && !`${s.full_name} ${s.student_code || ''}`.toLowerCase().includes(search)) return false;
          return true;
        })
        .slice(0, 50)
        .map((s) => ({
          id: s.id,
          full_name: s.full_name,
          student_code: s.student_code,
          course_id: s.course_id,
          course_name: s.course_id ? courseMap.get(s.course_id) || null : null,
        }));

      if (studentId) {
        tickets = (store.doubts || [])
          .filter((d) => d.student_id === studentId)
          .map((d) => ({
            id: d.id,
            ticket_number: d.ticket_number || d.id,
            title: d.title,
            status: d.status,
            student_id: d.student_id,
          }));
        mockInterviews = (store.moduleMockInterviews || [])
          .filter((m) => m.student_id === studentId)
          .map((m) => ({
            id: m.id,
            student_id: m.student_id,
            module_id: m.module_id,
            status: m.status,
            interview_date: m.interview_date,
          }));
        onboardingCases = (store.onboardingCases || [])
          .filter((o) => o.student_id === studentId)
          .map((o) => ({
            id: o.id,
            case_number: o.case_number,
            student_id: o.student_id,
            status: o.status,
          }));
      }

      if (!isConsultant) {
        consultants = (store.users || [])
          .filter((u) => u.role === 'consultant' && u.is_active !== false && tenantId(u) === actorTenant)
          .map((u) => ({ id: u.id, full_name: u.full_name }));
      }
    }

    return NextResponse.json(
      {
        success: true,
        students,
        courses,
        tickets,
        mockInterviews,
        onboardingCases,
        consultants,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load lookups.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
