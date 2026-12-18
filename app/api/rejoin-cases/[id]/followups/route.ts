import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { addRejoinFollowup, RevokeRejoinError } from '@/lib/services/student-revoke-rejoin-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
    const result = await addRejoinFollowup({
      caseId: decodeURIComponent(id),
      followupStatus: body?.followup_status ?? null,
      notes: body?.notes ?? null,
      nextFollowupDate: body?.next_followup_date ?? null,
      plannedRejoinDate: body?.planned_rejoin_date,
      idempotencyKey: body?.idempotency_key ?? null,
      actor: auth.user,
    });

    return NextResponse.json(
      {
        success: true,
        message: 'Rejoin follow-up saved.',
        caseRecord: result.caseRecord,
        followup: result.followup,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save rejoin follow-up.' },
      { status: 500 }
    );
  }
}
