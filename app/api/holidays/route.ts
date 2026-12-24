import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  HolidayError,
  checkHolidayLeaveImpact,
  createHoliday,
  listHolidays,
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

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      requiredPermission: 'holidays:read',
    });
    if (auth.errorResponse) return auth.errorResponse;
    if (auth.user.role === 'student') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Students cannot access the Holiday Calendar.' },
        { status: 403 }
      );
    }

    const { searchParams } = req.nextUrl;
    if (searchParams.get('check_impact') === 'true') {
      if (auth.user.role !== 'super_admin') {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
      const dateParam = searchParams.get('holiday_date') || '';
      const instParam = searchParams.get('institute_id');
      const impact = checkHolidayLeaveImpact(
        tenantId(auth.user),
        dateParam,
        instParam && instParam !== 'ALL' ? instParam : null
      );
      return NextResponse.json({ success: true, impact });
    }

    const yearParam = searchParams.get('year');
    const monthParam = searchParams.get('month');
    const instituteId = searchParams.get('institute_id') || undefined;

    const holidays = await listHolidays(auth.user, {
      year: yearParam ? Number(yearParam) : undefined,
      month: monthParam ? Number(monthParam) : undefined,
      institute_id: instituteId,
    });

    return NextResponse.json(
      { success: true, holidays },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    return handleHolidayError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin'],
      requiredPermission: 'holidays:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });
    }

    const holiday = await createHoliday(auth.user, {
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

    return NextResponse.json({ success: true, holiday, impact }, { status: 201 });
  } catch (err) {
    return handleHolidayError(err);
  }
}
