import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { listRejoinCases, RevokeRejoinError } from '@/lib/services/student-revoke-rejoin-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'counsellor_lead', 'counsellor', 'onboarding_team'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const sp = request.nextUrl.searchParams;
    const viewParam = sp.get('view') || 'wants_to_rejoin';
    const validViews = ['pending_checklist_removal', 'wants_to_rejoin', 'history', 'all', 'student'] as const;
    const view = validViews.includes(viewParam as any) ? (viewParam as any) : 'wants_to_rejoin';

    const cases = await listRejoinCases(auth.user, {
      view,
      studentId: sp.get('student_id') || undefined,
      search: sp.get('search') || undefined,
      instituteId: sp.get('institute_id') || undefined,
      courseId: sp.get('course_id') || undefined,
      salesPersonId: sp.get('sales_person_id') || undefined,
      followupStatus: sp.get('followup_status') || undefined,
      rejoinCaseStatus: sp.get('rejoin_case_status') || undefined,
      plannedRejoinDate: sp.get('planned_rejoin_date') || undefined,
    });

    return NextResponse.json(
      { success: true, count: cases.length, cases },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load rejoin cases.' },
      { status: 500 }
    );
  }
}
