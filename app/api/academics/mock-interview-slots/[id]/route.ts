import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { store } from '@/lib/services/data-store';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  bookMockInterviewSlot,
  deleteMockInterviewSlot,
  listMockInterviewSlots,
  updateMockInterviewSlot,
} from '@/lib/services/mock-interview-slot-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PATCH_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
  'student',
] as const;

const STAFF_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
] as const;

async function resolveOwnStudent(actor: any): Promise<{ id: string; full_name: string } | null> {
  const normalizedEmail = actor.email?.trim().toLowerCase();
  const local = (store.students || []).find(
    (s) =>
      s.user_id === actor.id ||
      s.id === actor.student_id ||
      (normalizedEmail && s.email?.trim().toLowerCase() === normalizedEmail)
  );
  if (local) return { id: local.id, full_name: local.full_name };

  if (isLiveSupabaseEnabled()) {
    try {
      const admin = createAdminClient();
      const { data: byUserId } = await admin
        .from('students')
        .select('id, full_name')
        .eq('user_id', actor.id)
        .maybeSingle();
      if (byUserId?.id) return byUserId;

      if (normalizedEmail) {
        const { data: byEmail } = await admin
          .from('students')
          .select('id, full_name')
          .ilike('email', normalizedEmail)
          .maybeSingle();
        if (byEmail?.id) return byEmail;
      }
    } catch {}
  }

  return null;
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...PATCH_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const body = await req.json();

    if (auth.user.role === 'student') {
      const student = await resolveOwnStudent(auth.user);
      if (!student) {
        return NextResponse.json(
          { success: false, error: 'Student profile not found.' },
          { status: 404 }
        );
      }

      if (body.action === 'cancel_booking') {
        const all = await listMockInterviewSlots({ student_id: student.id }, auth.user);
        const target = all.find((s) => s.id === id);
        if (!target || target.booked_student_id !== student.id) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You can only cancel your own booking.' },
            { status: 403 }
          );
        }
        const slot = await updateMockInterviewSlot(
          id,
          {
            status: 'Available',
            booked_student_id: null,
            booked_student_name: null,
            booked_at: null,
          },
          auth.user
        );
        return NextResponse.json({ success: true, slot });
      }

      const slot = await bookMockInterviewSlot(
        id,
        student,
        {
          mock_topic: body.mock_topic,
          module_id: body.module_id,
        },
        auth.user
      );
      return NextResponse.json({ success: true, slot });
    }

    const slot = await updateMockInterviewSlot(id, body, auth.user);
    return NextResponse.json({ success: true, slot });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update mock interview slot.' },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...STAFF_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    await deleteMockInterviewSlot(id, auth.user);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete mock interview slot.' },
      { status: 400 }
    );
  }
}

