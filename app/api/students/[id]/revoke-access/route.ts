import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  listRejoinCases,
  RevokeRejoinError,
  revokeStudentAccess,
} from '@/lib/services/student-revoke-rejoin-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VIEW_ROLES = [
  'super_admin',
  'admin',
  'counsellor_lead',
  'counsellor',
  'onboarding_team',
  'accountant',
  'consultant',
  'trainer',
  'placement_coordinator',
  'support',
] as const;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: [...VIEW_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const cases = await listRejoinCases(auth.user, {
      view: 'student',
      studentId: decodeURIComponent(id),
    });

    const activeCase =
      cases.find(
        (c) =>
          c.rejoin_case_status === 'Pending Checklist Removal' ||
          c.rejoin_case_status === 'Wants to Rejoin'
      ) || null;

    return NextResponse.json(
      { success: true, activeCase, cases },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load student revoke status.' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'counsellor_lead', 'counsellor'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const created = await revokeStudentAccess({
      studentId: decodeURIComponent(id),
      plannedRejoinDate: body?.planned_rejoin_date ?? body?.rejoin_date ?? null,
      note: body?.note ?? body?.revoke_note ?? null,
      actor: auth.user,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Student portal access revoked and Onboarding checklist removal task created.',
        caseRecord: created,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to revoke student access.' },
      { status: 500 }
    );
  }
}
