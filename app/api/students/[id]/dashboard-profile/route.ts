import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getStudentDashboardProfile,
  upsertStudentDashboardProfile,
} from '@/lib/services/student-dashboard-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const READ_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
  'onboarding_team',
  'counsellor',
  'counsellor_lead',
  'support',
  'student',
] as const;

const WRITE_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'counsellor',
  'counsellor_lead',
  'trainer',
  'placement_coordinator',
  'student',
] as const;

async function resolveOwnStudentId(actor: any): Promise<string | null> {
  const normalizedEmail = actor.email?.trim().toLowerCase();
  const found = (store.students || []).find(
    (s) =>
      s.user_id === actor.id ||
      s.id === actor.student_id ||
      (normalizedEmail && s.email?.trim().toLowerCase() === normalizedEmail)
  );
  if (found?.id) return found.id;

  if (isLiveSupabaseEnabled()) {
    try {
      const admin = createAdminClient();
      const { data: byUserId } = await admin
        .from('students')
        .select('id')
        .eq('user_id', actor.id)
        .maybeSingle();
      if (byUserId?.id) return byUserId.id;

      if (normalizedEmail) {
        const { data: byEmail } = await admin
          .from('students')
          .select('id')
          .ilike('email', normalizedEmail)
          .maybeSingle();
        if (byEmail?.id) return byEmail.id;
      }
    } catch {}
  }

  return null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...READ_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only view your own dashboard profile.' },
          { status: 403 }
        );
      }
    }

    const profile = await getStudentDashboardProfile(id, tenantId(auth.user));
    return NextResponse.json({ success: true, profile });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load student dashboard profile.' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...WRITE_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only update your own profile.' },
          { status: 403 }
        );
      }
    }

    const body = await req.json();
    const profile = await upsertStudentDashboardProfile(id, body, auth.user);
    return NextResponse.json({ success: true, profile });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update student dashboard profile.' },
      { status: 500 }
    );
  }
}

