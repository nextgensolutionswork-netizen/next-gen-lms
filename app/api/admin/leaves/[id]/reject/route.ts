import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, rejectLeave } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const APPROVER_ROLES = ['admin', 'super_admin'] as const;

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...APPROVER_ROLES],
      requiredPermission: 'leaves:reject',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const leave = await rejectLeave(auth.user, id, body?.remarks || '');

    return NextResponse.json({ success: true, leave });
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected leave rejection error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
