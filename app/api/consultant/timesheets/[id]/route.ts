import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  TimesheetError,
  deleteDraftTimesheetEntry,
  getTimesheetEntryById,
  updateTimesheetEntry,
} from '@/lib/services/timesheet-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_ROLES = ['consultant', 'admin', 'super_admin'] as const;

function handleError(err: unknown) {
  if (err instanceof TimesheetError) {
    return NextResponse.json({ success: false, error: err.message }, { status: err.statusCode });
  }
  const message = err instanceof Error ? err.message : 'Unexpected error.';
  return NextResponse.json({ success: false, error: message }, { status: 500 });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;
    const { id } = await context.params;
    const entry = await getTimesheetEntryById(auth.user, id);
    return NextResponse.json({ success: true, entry }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;
    const { id } = await context.params;
    const body = await req.json();
    const entry = await updateTimesheetEntry(auth.user, id, body);
    return NextResponse.json({ success: true, entry });
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, { allowedRoles: [...ALLOWED_ROLES] });
    if (auth.errorResponse) return auth.errorResponse;
    const { id } = await context.params;
    const res = await deleteDraftTimesheetEntry(auth.user, id);
    return NextResponse.json({ success: true, ...res });
  } catch (err) {
    return handleError(err);
  }
}
