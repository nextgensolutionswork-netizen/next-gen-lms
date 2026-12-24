import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, cancelOwnLeave } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, { requiredPermission: 'leaves:cancel_own' });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot cancel staff leave.' },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const leave = await cancelOwnLeave(auth.user, id, body?.cancellation_reason);

    return NextResponse.json({ success: true, leave });
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected leave cancellation error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
