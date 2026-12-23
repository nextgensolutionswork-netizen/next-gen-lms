import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  TimesheetError,
  getActiveTimer,
  pauseTimer,
  resumeTimer,
  startTimer,
  stopTimer,
} from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;
    const timer = await getActiveTimer(auth.user);
    return NextResponse.json(
      { success: true, timer, serverNow: new Date().toISOString() },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ success: false, error: 'Failed to load active timer.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const action = String(body.action || '').toUpperCase();

    if (action === 'START') {
      const timer = await startTimer(auth.user, {
        activity_type: body.activity_type || null,
        sub_activity: body.sub_activity || null,
        student_id: body.student_id || null,
        course_id: body.course_id || null,
        ticket_id: body.ticket_id || null,
        mock_interview_id: body.mock_interview_id || null,
        onboarding_case_id: body.onboarding_case_id || null,
        description: body.description || null,
      });
      return NextResponse.json({ success: true, timer }, { status: 201 });
    }

    if (action === 'PAUSE') {
      const timer = await pauseTimer(auth.user);
      return NextResponse.json({ success: true, timer });
    }

    if (action === 'RESUME') {
      const timer = await resumeTimer(auth.user);
      return NextResponse.json({ success: true, timer });
    }

    if (action === 'STOP') {
      const stopped = await stopTimer(auth.user);
      return NextResponse.json({ success: true, ...stopped });
    }

    return NextResponse.json(
      { success: false, error: 'Invalid timer action. Use START, PAUSE, RESUME, or STOP.' },
      { status: 400 }
    );
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    return NextResponse.json({ success: false, error: 'Timer operation failed.' }, { status: 500 });
  }
}
