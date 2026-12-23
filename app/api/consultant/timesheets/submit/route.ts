import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { TimesheetError, submitDailyTimesheet } from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json().catch(() => ({}));
    const result = await submitDailyTimesheet(auth.user, {
      reporting_date: body.reporting_date,
      idempotency_key: body.idempotency_key,
    });

    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Failed to submit daily timesheet.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
