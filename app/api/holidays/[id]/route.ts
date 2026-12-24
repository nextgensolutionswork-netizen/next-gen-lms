import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  HolidayError,
  checkHolidayLeaveImpact,
  deleteHoliday,
  updateHoliday,
} from '@/lib/services/holiday-service';
import { tenantId } from '@/lib/auth/tenant';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function handleHolidayError(err: unknown) {
  if (err instanceof HolidayError) {
    return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
  }
  const msg = err instanceof Error ? err.message : 'Unexpected holiday calendar error.';
  return NextResponse.json({ success: false, error: msg }, { status: 500 });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin'],
      requiredPermission: 'holidays:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    }

    const holiday = await updateHoliday(auth.user, id, {
      name: body.name,
      holiday_date: body.holiday_date,
      category: body.category,
      description: body.description,
      institute_id: body.institute_id,
    });
    const impact = checkHolidayLeaveImpact(
      tenantId(auth.user),
      holiday.holiday_date,
      holiday.institute_id
    );

    return NextResponse.json({ success: true, holiday, impact });
  } catch (err) {
    return handleHolidayError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin'],
      requiredPermission: 'holidays:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await context.params;
    const removed = await deleteHoliday(auth.user, id);
    const impact = checkHolidayLeaveImpact(
      tenantId(auth.user),
      removed.holiday_date,
      removed.institute_id
    );
    return NextResponse.json({ success: true, holiday: removed, impact });
  } catch (err) {
    return handleHolidayError(err);
  }
}
