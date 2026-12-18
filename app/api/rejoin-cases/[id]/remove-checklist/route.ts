import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  removeActiveChecklistForRevoke,
  RevokeRejoinError,
} from '@/lib/services/student-revoke-rejoin-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'onboarding_team'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const updated = await removeActiveChecklistForRevoke({
      caseId: decodeURIComponent(id),
      actor: auth.user,
    });

    return NextResponse.json({
      success: true,
      message: 'Checklist removal completed. Student moved to Sales Wants to Rejoin.',
      caseRecord: updated,
    });
  } catch (err: any) {
    if (err instanceof RevokeRejoinError) {
      return NextResponse.json({ success: false, error: err.message, code: err.code }, { status: err.statusCode });
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to remove active checklist.' },
      { status: 500 }
    );
  }
}
