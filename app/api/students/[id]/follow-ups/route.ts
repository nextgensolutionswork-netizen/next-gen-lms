import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { authorizeStudentSubResource } from '@/lib/auth/student-record-access';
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

const MAX_NOTE_LENGTH = 5000;
const MAX_DATE_LENGTH = 64;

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
    const access = await authorizeStudentSubResource(
      auth.user,
      id,
      'view these follow-up notes'
    );
    if (!access.ok) return access.errorResponse;

    const { studentId, tenant } = access;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('audit_logs')
        .select('id, user_id, user_email, record_id, payload, created_at')
        .eq('module', 'STUDENT_FOLLOW_UP')
        .eq('record_id', studentId)
        .order('created_at', { ascending: false });

      if (error) {
        return NextResponse.json(
          { success: false, error: 'Failed to load follow-up notes.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const notes: StudentFollowUpNote[] = (data || [])
        .filter((row: any) => {
          const entryTenant = row?.payload?.tenant_id;
          return !entryTenant || entryTenant === tenant;
        })
        .map((row: any) => {
          const p = row.payload || {};
          return {
            id: p.id || row.id,
            student_id: studentId,
            author_id: p.author_id || row.user_id || null,
            author_name: p.author_name || row.user_email || 'Staff Member',
            author_role: p.author_role || undefined,
            channel: p.channel || 'Call',
            note: p.note || '',
            next_follow_up_date: p.next_follow_up_date || null,
            created_at: p.created_at || row.created_at,
          };
        });

      return NextResponse.json(
        { success: true, notes },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const notes: StudentFollowUpNote[] = (store.auditLogs || [])
      .filter((a: any) => {
        if (a.module !== 'STUDENT_FOLLOW_UP' || a.record_id !== studentId) return false;
        const entryTenant = a.new_value?.tenant_id;
        return !entryTenant || entryTenant === tenant;
      })
      .map((a: any) => ({
        id: a.new_value?.id || a.id,
        student_id: studentId,
        author_id: a.user_id || null,
        author_name: a.user_name || 'Staff Member',
        author_role: a.user_role || undefined,
        channel: a.new_value?.channel || 'Call',
        note: a.new_value?.note || '',
        next_follow_up_date: a.new_value?.next_follow_up_date || null,
        created_at: a.created_at,
      }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    return NextResponse.json(
      { success: true, notes },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to load follow-up notes.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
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
    const access = await authorizeStudentSubResource(
      auth.user,
      id,
      'post follow-up notes on this profile'
    );
    if (!access.ok) return access.errorResponse;

    const { studentId, tenant } = access;

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Request body must be a JSON object.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const noteText = typeof body.note === 'string' ? body.note.trim() : '';
    if (!noteText) {
      return NextResponse.json(
        { success: false, error: 'Follow-up note cannot be empty.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (noteText.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { success: false, error: `Follow-up note must not exceed ${MAX_NOTE_LENGTH} characters.` },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const validChannels = new Set(['Call', 'WhatsApp', 'Email', 'In-Person', 'Other']);
    const channel = validChannels.has(body.channel) ? body.channel : 'Call';
    const nextFollowUpDate =
      typeof body.next_follow_up_date === 'string' && body.next_follow_up_date.trim()
        ? body.next_follow_up_date.trim().slice(0, MAX_DATE_LENGTH)
        : null;

    const now = new Date().toISOString();
    const noteId = crypto.randomUUID();
    const noteRecord: StudentFollowUpNote = {
      id: noteId,
      student_id: studentId,
      author_id: auth.user.id,
      author_name: auth.user.full_name || auth.user.email || 'Staff Member',
      author_role: auth.user.role,
      channel,
      note: noteText,
      next_follow_up_date: nextFollowUpDate,
      created_at: now,
    };

    const storedPayload = { ...noteRecord, tenant_id: tenant };

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { error } = await db.from('audit_logs').insert({
        id: noteId,
        user_id: auth.user.id,
        user_email: auth.user.email || auth.user.full_name || 'staff@next-generpsolutions.com',
        module: 'STUDENT_FOLLOW_UP',
        action: 'FOLLOW_UP_NOTE_ADDED',
        record_id: studentId,
        payload: storedPayload,
        created_at: now,
      });

      if (error) {
        return NextResponse.json(
          { success: false, error: 'Failed to save follow-up note.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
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
          record_id: studentId,
          new_value: storedPayload,
          created_at: now,
        } as any,
        ...(store.auditLogs || []),
      ];
      store.persistSync();
    }

    return NextResponse.json(
      { success: true, note: noteRecord },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to record follow-up note.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
