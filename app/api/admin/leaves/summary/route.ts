import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, getLeaveReports, getLeaveSummary } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const APPROVER_ROLES = ['admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...APPROVER_ROLES],
      requiredPermission: 'leaves:reports',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const sp = req.nextUrl.searchParams;
    if (sp.get('reports') === 'true') {
      const report = await getLeaveReports(auth.user, {
        institute_id: sp.get('institute_id') || undefined,
        employee_id: sp.get('employee_id') || undefined,
        role: sp.get('role') || undefined,
        leave_type: sp.get('leave_type') || undefined,
        status: sp.get('status') || undefined,
        from_date: sp.get('from_date') || undefined,
        to_date: sp.get('to_date') || undefined,
        month: sp.get('month') ? Number(sp.get('month')) : undefined,
        year: sp.get('year') ? Number(sp.get('year')) : undefined,
        reviewed_by: sp.get('reviewed_by') || undefined,
      });
      return NextResponse.json(
        { success: true, ...report },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const summary = await getLeaveSummary(auth.user);
    return NextResponse.json(
      { success: true, summary },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected leave summary error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
