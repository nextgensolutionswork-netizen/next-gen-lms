import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CONVERSATION_ROLES = [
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

export interface StudentConversationMessage {
  id: string;
  student_id: string;
  sender_id?: string | null;
  sender_name: string;
  sender_role?: string;
  message: string;
  created_at: string;
}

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
      allowedRoles: [...CONVERSATION_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only view your own conversation.' },
          { status: 403 }
        );
      }
    }

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('audit_logs')
        .select('id, user_id, user_email, record_id, payload, created_at')
        .eq('module', 'STUDENT_CONVERSATION')
        .eq('record_id', id)
        .order('created_at', { ascending: true });

      if (error) {
        throw new Error(error.message || 'Failed to load conversation.');
      }

      const messages: StudentConversationMessage[] = (data || []).map((row: any) => {
        const p = row.payload || {};
        return {
          id: p.id || row.id,
          student_id: id,
          sender_id: p.sender_id || row.user_id || null,
          sender_name: p.sender_name || row.user_email || 'User',
          sender_role: p.sender_role || undefined,
          message: p.message || '',
          created_at: p.created_at || row.created_at,
        };
      });

      return NextResponse.json({ success: true, messages });
    }

    const messages: StudentConversationMessage[] = (store.auditLogs || [])
      .filter((a: any) => a.module === 'STUDENT_CONVERSATION' && a.record_id === id)
      .map((a: any) => ({
        id: a.new_value?.id || a.id,
        student_id: id,
        sender_id: a.user_id || null,
        sender_name: a.user_name || 'User',
        sender_role: a.user_role || undefined,
        message: a.new_value?.message || '',
        created_at: a.created_at,
      }))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return NextResponse.json({ success: true, messages });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load conversation.' },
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
      allowedRoles: [...CONVERSATION_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only post in your own conversation.' },
          { status: 403 }
        );
      }
    }

    const body = await req.json();
    const messageText = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!messageText) {
      return NextResponse.json(
        { success: false, error: 'Message cannot be empty.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    const record: StudentConversationMessage = {
      id: msgId,
      student_id: id,
      sender_id: auth.user.id,
      sender_name: auth.user.full_name || auth.user.email || 'User',
      sender_role: auth.user.role,
      message: messageText,
      created_at: now,
    };

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { error } = await db.from('audit_logs').insert({
        id: msgId,
        user_id: auth.user.id,
        user_email: auth.user.email || auth.user.full_name || 'user@next-generpsolutions.com',
        module: 'STUDENT_CONVERSATION',
        action: 'CONVERSATION_MESSAGE_ADDED',
        record_id: id,
        payload: record,
        created_at: now,
      });

      if (error) {
        throw new Error(error.message || 'Failed to send message.');
      }
    } else {
      store.auditLogs = [
        {
          id: msgId,
          user_id: auth.user.id,
          user_name: record.sender_name,
          user_role: auth.user.role,
          action: 'CONVERSATION_MESSAGE_ADDED',
          module: 'STUDENT_CONVERSATION',
          record_id: id,
          new_value: record,
          created_at: now,
        } as any,
        ...(store.auditLogs || []),
      ];
      store.persistSync();
    }

    return NextResponse.json({ success: true, message: record });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to send message.' },
      { status: 500 }
    );
  }
}
