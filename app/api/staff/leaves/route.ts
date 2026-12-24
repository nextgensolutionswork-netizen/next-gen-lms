import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  LeaveError,
  applyForLeave,
  listOwnLeaves,
} from '@/lib/services/leave-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function handleLeaveError(err: unknown) {
  if (err instanceof LeaveError) {
    return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
  }
  const msg = err instanceof Error ? err.message : 'Unexpected leave server error.';
  return NextResponse.json({ success: false, error: msg }, { status: 500 });
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { requiredPermission: 'leaves:read_own' });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot access leave records.' },
        { status: 403 }
      );
    }

    const sp = req.nextUrl.searchParams;
    const result = await listOwnLeaves(auth.user, {
      status: sp.get('status') || undefined,
      page: Number(sp.get('page') || 1),
      pageSize: Number(sp.get('page_size') || 25),
    });

    return NextResponse.json(
      { success: true, ...result },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return handleLeaveError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, { requiredPermission: 'leaves:apply' });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot apply for staff leave.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    }

    const leave = await applyForLeave(auth.user, {
      leave_type: body.leave_type,
      from_date: body.from_date,
      to_date: body.to_date,
      is_half_day: Boolean(body.is_half_day),
      half_day_session: body.half_day_session || null,
      reason: body.reason,
      non_working_weekdays: Array.isArray(body.non_working_weekdays)
        ? body.non_working_weekdays
        : undefined,
    });

    return NextResponse.json({ success: true, leave }, { status: 201 });
  } catch (err) {
    return handleLeaveError(err);
  }
}
