import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { confirmStudentRejoin, RevokeRejoinError } from '@/lib/services/student-revoke-rejoin-service';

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
    const updated = await confirmStudentRejoin({
      caseId: decodeURIComponent(id),
      actualRejoinDate: body?.actual_rejoin_date ?? body?.rejoin_date ?? null,
      note: body?.note ?? body?.rejoin_note ?? null,
      actor: auth.user,
    });

    return NextResponse.json({
      success: true,
      message: 'Student rejoining confirmed and portal access restored.',
      caseRecord: updated,
    });
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to confirm student rejoining.' },
      { status: 500 }
    );
  }
}
