import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { TimesheetError, reviewTimesheetSubmission } from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MANAGEMENT_ROLES = ['admin', 'super_admin'] as const;

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...MANAGEMENT_ROLES],
      requiredPermission: 'timesheet:approve',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const action = String(body.action || '').toUpperCase();
    if (action !== 'APPROVE' && action !== 'RETURN') {
      return NextResponse.json(
        { success: false, error: 'Invalid review action. Use APPROVE or RETURN.' },
        { status: 400 }
      );
    }

    const submission = await reviewTimesheetSubmission(auth.user, {
      submission_id: body.submission_id,
      action,
      return_reason: body.return_reason,
    });

    return NextResponse.json({ success: true, submission });
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Failed to review timesheet.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
