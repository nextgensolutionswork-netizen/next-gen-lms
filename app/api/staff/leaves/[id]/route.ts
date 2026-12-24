import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { LeaveError, getLeaveById } from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, { requiredPermission: 'leaves:read_own' });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot access leave records.' },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const leave = await getLeaveById(auth.user, id);
    return NextResponse.json(
      { success: true, leave },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    if (err instanceof LeaveError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
    }
    const msg = err instanceof Error ? err.message : 'Unexpected leave server error.';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
