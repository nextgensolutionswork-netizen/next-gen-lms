import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import type { StudentFollowUpNote } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const FOLLOW_UP_ROLES = [
  'super_admin',
  'admin',
  'consultant',
  'trainer',
  'placement_coordinator',
  'onboarding_team',
  'counsellor',
  'counsellor_lead',
  'support',
  'accountant',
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
      allowedRoles: [...FOLLOW_UP_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only view your own follow-up notes.' },
          { status: 403 }
        );
      }
    }

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('audit_logs')
        .select('id, user_id, user_email, record_id, payload, created_at')
        .eq('module', 'STUDENT_FOLLOW_UP')
        .eq('record_id', id)
        .order('created_at', { ascending: false });

      if (error) {
        throw new Error(error.message || 'Failed to load follow-up notes.');
      }

      const notes: StudentFollowUpNote[] = (data || []).map((row: any) => {
        const p = row.payload || {};
        return {
          id: p.id || row.id,
          student_id: id,
          author_id: p.author_id || row.user_id || null,
          author_name: p.author_name || row.user_email || 'Staff Member',
          author_role: p.author_role || undefined,
          channel: p.channel || 'Call',
          note: p.note || '',
          next_follow_up_date: p.next_follow_up_date || null,
          created_at: p.created_at || row.created_at,
        };
      });

      return NextResponse.json({ success: true, notes });
    }

    const notes: StudentFollowUpNote[] = (store.auditLogs || [])
      .filter((a: any) => a.module === 'STUDENT_FOLLOW_UP' && a.record_id === id)
      .map((a: any) => ({
        id: a.new_value?.id || a.id,
        student_id: id,
        author_id: a.user_id || null,
        author_name: a.user_name || 'Staff Member',
        author_role: a.user_role || undefined,
        channel: a.new_value?.channel || 'Call',
        note: a.new_value?.note || '',
        next_follow_up_date: a.new_value?.next_follow_up_date || null,
        created_at: a.created_at,
      }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return NextResponse.json({ success: true, notes });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load follow-up notes.' },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...FOLLOW_UP_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only post follow-up notes on your own profile.' },
          { status: 403 }
        );
      }
    }
    const body = await req.json();
    const noteText = typeof body?.note === 'string' ? body.note.trim() : '';
    if (!noteText) {
      return NextResponse.json(
        { success: false, error: 'Follow-up note cannot be empty.' },
        { status: 400 }
      );
    }

    const validChannels = new Set(['Call', 'WhatsApp', 'Email', 'In-Person', 'Other']);
    const channel = validChannels.has(body?.channel) ? body.channel : 'Call';
    const nextFollowUpDate =
      typeof body?.next_follow_up_date === 'string' && body.next_follow_up_date.trim()
        ? body.next_follow_up_date.trim()
        : null;

    const now = new Date().toISOString();
    const noteId = crypto.randomUUID();
    const noteRecord: StudentFollowUpNote = {
      id: noteId,
      student_id: id,
      author_id: auth.user.id,
      author_name: auth.user.full_name || auth.user.email || 'Staff Member',
      author_role: auth.user.role,
      channel,
      note: noteText,
      next_follow_up_date: nextFollowUpDate,
      created_at: now,
    };

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { error } = await db.from('audit_logs').insert({
        id: noteId,
        user_id: auth.user.id,
        user_email: auth.user.email || auth.user.full_name || 'staff@next-generpsolutions.com',
        module: 'STUDENT_FOLLOW_UP',
        action: 'FOLLOW_UP_NOTE_ADDED',
        record_id: id,
        payload: noteRecord,
        created_at: now,
      });

      if (error) {
        throw new Error(error.message || 'Failed to save follow-up note.');
      }
    } else {
      store.auditLogs = [
        {
          id: noteId,
          user_id: auth.user.id,
          user_name: noteRecord.author_name,
          user_role: auth.user.role,
          action: 'FOLLOW_UP_NOTE_ADDED',
          module: 'STUDENT_FOLLOW_UP',
          record_id: id,
          new_value: noteRecord,
          created_at: now,
        } as any,
        ...(store.auditLogs || []),
      ];
      store.persistSync();
    }

    return NextResponse.json({ success: true, note: noteRecord });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to record follow-up note.' },
      { status: 500 }
    );
  }
}
