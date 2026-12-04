import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { updateModuleMockInterview } from '@/lib/services/mock-interview-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const WRITE_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
] as const;

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...WRITE_ROLES],
      requiredPermission: 'mock_interviews:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const body = await req.json();
    const interview = await updateModuleMockInterview(id, body, auth.user);

    return NextResponse.json({ success: true, interview });
  } catch (err: any) {
    const message = err?.message || 'Failed to update mock interview.';
    const status =
      message.includes('not found') ? 404 : message.includes('Invalid') || message.includes('Score') ? 400 : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

