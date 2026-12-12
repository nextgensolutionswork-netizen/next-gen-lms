import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  createMockInterviewSlot,
  listMockInterviewSlots,
} from '@/lib/services/mock-interview-slot-service';
import type { MockInterviewSlotStatus } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const READ_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
  'student',
] as const;

const WRITE_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
] as const;

async function resolveOwnStudentId(actor: any): Promise<string | null> {
  const normalizedEmail = actor.email?.trim().toLowerCase();
  const local = (store.students || []).find(
    (s) =>
      s.user_id === actor.id ||
      s.id === actor.student_id ||
      (normalizedEmail && s.email?.trim().toLowerCase() === normalizedEmail)
  );
  if (local?.id) return local.id;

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

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...READ_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = new URL(req.url);
    const course_id = searchParams.get('course_id') || undefined;
    let consultant_id = searchParams.get('consultant_id') || undefined;
    const status = (searchParams.get('status') as MockInterviewSlotStatus) || undefined;

    let student_id = searchParams.get('student_id') || undefined;
    if (auth.user.role === 'student') {
      student_id = (await resolveOwnStudentId(auth.user)) || undefined;
      if (student_id && !consultant_id) {
        const localProfile = (store.studentDashboardProfiles || []).find(
          (p) => p.student_id === student_id
        );
        if (localProfile?.consultant_id) {
          consultant_id = localProfile.consultant_id;
        } else if (isLiveSupabaseEnabled()) {
          try {
            const admin = createAdminClient();
            const { data: prof } = await admin
              .from('student_dashboard_profiles')
              .select('consultant_id')
              .eq('student_id', student_id)
              .maybeSingle();
            if (prof?.consultant_id) {
              consultant_id = prof.consultant_id;
            }
          } catch {}
        }
      }
    } else if (auth.user.role === 'consultant') {
      consultant_id = auth.user.id;
    }

    const slots = await listMockInterviewSlots(
      { student_id, course_id, consultant_id, status },
      auth.user
    );

    return NextResponse.json({ success: true, slots });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load mock interview slots.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...WRITE_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    const slot = await createMockInterviewSlot(
      {
        slot_date: body.slot_date,
        slot_time: body.slot_time,
        mock_topic: body.mock_topic,
        course_id: body.course_id || null,
        module_id: body.module_id || null,
        notes: body.notes || null,
      },
      auth.user
    );

    return NextResponse.json({ success: true, slot }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create mock interview slot.' },
      { status: 400 }
    );
  }
}

