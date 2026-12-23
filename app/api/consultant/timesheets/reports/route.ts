import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { TimesheetError, getTimesheetReports } from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = req.nextUrl;
    const reports = await getTimesheetReports(auth.user, {
      date: searchParams.get('date') || undefined,
      from: searchParams.get('from') || undefined,
      to: searchParams.get('to') || undefined,
      consultantUserId: searchParams.get('consultant_id') || undefined,
    });

    return NextResponse.json(
      { success: true, ...reports },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof TimesheetError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Failed to load timesheet reports.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
