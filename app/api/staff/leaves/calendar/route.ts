import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, getApprovedLeaveCalendar } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { requiredPermission: 'leaves:read_own' });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot access leave calendar.' },
        { status: 403 }
      );
    }

    const sp = req.nextUrl.searchParams;
    const entries = await getApprovedLeaveCalendar(auth.user, {
      from_date: sp.get('from_date') || undefined,
      to_date: sp.get('to_date') || undefined,
      institute_id: sp.get('institute_id') || undefined,
      employee_id: sp.get('employee_id') || undefined,
      role: sp.get('role') || undefined,
    });

    return NextResponse.json(
      { success: true, entries },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected leave calendar error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
