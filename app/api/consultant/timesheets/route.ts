import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  TimesheetError,
  createTimesheetEntry,
  getConsultantDashboardSummary,
  listTimesheetEntries,
} from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

function handleTimesheetError(err: unknown) {
  if (err instanceof TimesheetError) {
    return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
  }
  const message = err instanceof Error ? err.message : 'Unexpected timesheet server error.';
  return NextResponse.json({ success: false, error: message }, { status: 500 });
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = req.nextUrl;
    if (searchParams.get('summary') === 'true') {
      const date = searchParams.get('date') || undefined;
      const summary = await getConsultantDashboardSummary(auth.user, date);
      return NextResponse.json(
        { success: true, ...summary },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const result = await listTimesheetEntries(auth.user, {
      consultantUserId: searchParams.get('consultant_id') || undefined,
      date: searchParams.get('date') || undefined,
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      activityType: searchParams.get('activity_type') || undefined,
      studentId: searchParams.get('student_id') || undefined,
      courseId: searchParams.get('course_id') || undefined,
      ticketId: searchParams.get('ticket_id') || undefined,
      status: searchParams.get('status') || undefined,
      search: searchParams.get('search') || undefined,
      page: Number(searchParams.get('page') || 1),
      pageSize: Number(searchParams.get('page_size') || 25),
    });

    return NextResponse.json(
      { success: true, ...result },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return handleTimesheetError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const entry = await createTimesheetEntry(auth.user, {
      intent: body.intent === 'DRAFT' ? 'DRAFT' : 'SAVED',
      activity_date: body.activity_date,
      activity_type: body.activity_type,
      sub_activity: body.sub_activity,
      student_id: body.student_id || null,
      course_id: body.course_id || null,
      enrollment_id: body.enrollment_id || null,
      ticket_id: body.ticket_id || null,
      is_ticket_linked: Boolean(body.is_ticket_linked || body.ticket_id),
      mock_interview_id: body.mock_interview_id || null,
      onboarding_case_id: body.onboarding_case_id || null,
      entry_method: body.entry_method === 'TIMER' ? 'TIMER' : 'MANUAL',
      start_time: body.start_time || null,
      end_time: body.end_time || null,
      crosses_midnight: Boolean(body.crosses_midnight),
      started_at: body.started_at || null,
      ended_at: body.ended_at || null,
      description: body.description ?? '',
      work_status: body.work_status || null,
      remarks: body.remarks || null,
      retroactive_reason: body.retroactive_reason || null,
    });

    return NextResponse.json({ success: true, entry }, { status: 201 });
  } catch (err) {
    return handleTimesheetError(err);
  }
}
