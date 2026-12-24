import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, listTeamLeaves } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const APPROVER_ROLES = ['admin', 'super_admin'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...APPROVER_ROLES],
      requiredPermission: 'leaves:read_team',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const sp = req.nextUrl.searchParams;
    const result = await listTeamLeaves(auth.user, {
      status: sp.get('status') || undefined,
      leave_type: sp.get('leave_type') || undefined,
      employee_id: sp.get('employee_id') || undefined,
      institute_id: sp.get('institute_id') || undefined,
      from_date: sp.get('from_date') || undefined,
      to_date: sp.get('to_date') || undefined,
      page: Number(sp.get('page') || 1),
      pageSize: Number(sp.get('page_size') || 25),
    });

    return NextResponse.json(
      { success: true, ...result },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected team leaves error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
