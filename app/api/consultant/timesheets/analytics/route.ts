import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { TimesheetError, getManagementTimesheetAnalytics } from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MANAGEMENT_ROLES = ['admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...MANAGEMENT_ROLES],
      requiredPermission: 'timesheet:read_team',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = req.nextUrl;
    const analytics = await getManagementTimesheetAnalytics(auth.user, {
      preset: searchParams.get('preset') || 'this_month',
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      consultantUserId: searchParams.get('consultant_id') || undefined,
      activityType: searchParams.get('activity_type') || undefined,
      studentId: searchParams.get('student_id') || undefined,
      courseId: searchParams.get('course_id') || undefined,
      instituteId: searchParams.get('institute_id') || undefined,
      status: searchParams.get('status') || undefined,
    });

    return NextResponse.json(
      { success: true, ...analytics },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Failed to load management analytics.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
