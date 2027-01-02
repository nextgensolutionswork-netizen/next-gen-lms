import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { authorizeStudentSubResource } from '@/lib/auth/student-record-access';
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

const MAX_MESSAGE_LENGTH = 5000;

export interface StudentConversationMessage {
  id: string;
  student_id: string;
  tenant_id?: string;
  sender_id?: string | null;
  sender_name: string;
  sender_role?: string;
  message: string;
  created_at: string;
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
    const access = await authorizeStudentSubResource(
      auth.user,
      id,
      'view this conversation'
    );
    if (!access.ok) return access.errorResponse;

    const { studentId, tenant } = access;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('audit_logs')
        .select('id, user_id, user_email, record_id, payload, created_at')
        .eq('module', 'STUDENT_CONVERSATION')
        .eq('record_id', studentId)
        .order('created_at', { ascending: true });

      if (error) {
        return NextResponse.json(
          { success: false, error: 'Failed to load conversation.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const messages: StudentConversationMessage[] = (data || [])
        .filter((row: any) => {
          const entryTenant = row?.payload?.tenant_id;
          return !entryTenant || entryTenant === tenant;
        })
        .map((row: any) => {
          const p = row.payload || {};
          return {
            id: p.id || row.id,
            student_id: studentId,
            tenant_id: p.tenant_id || tenant,
            sender_id: p.sender_id || row.user_id || null,
            sender_name: p.sender_name || row.user_email || 'User',
            sender_role: p.sender_role || undefined,
            message: p.message || '',
            created_at: p.created_at || row.created_at,
          };
        });

      return NextResponse.json(
        { success: true, messages },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const messages: StudentConversationMessage[] = (store.auditLogs || [])
      .filter((a: any) => {
        if (a.module !== 'STUDENT_CONVERSATION' || a.record_id !== studentId) return false;
        const entryTenant = a.new_value?.tenant_id;
        return !entryTenant || entryTenant === tenant;
      })
      .map((a: any) => ({
        id: a.new_value?.id || a.id,
        student_id: studentId,
        tenant_id: a.new_value?.tenant_id || tenant,
        sender_id: a.user_id || null,
        sender_name: a.user_name || 'User',
        sender_role: a.user_role || undefined,
        message: a.new_value?.message || '',
        created_at: a.created_at,
      }))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return NextResponse.json(
      { success: true, messages },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to load conversation.' },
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
      allowedRoles: [...CONVERSATION_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const access = await authorizeStudentSubResource(
      auth.user,
      id,
      'post in this conversation'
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

    const messageText = typeof body.message === 'string' ? body.message.trim() : '';
    if (!messageText) {
      return NextResponse.json(
        { success: false, error: 'Message cannot be empty.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (messageText.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json(
        { success: false, error: `Message must not exceed ${MAX_MESSAGE_LENGTH} characters.` },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const now = new Date().toISOString();
    const msgId = crypto.randomUUID();
    const record: StudentConversationMessage = {
      id: msgId,
      student_id: studentId,
      tenant_id: tenant,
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
        record_id: studentId,
        payload: record,
        created_at: now,
      });

      if (error) {
        return NextResponse.json(
          { success: false, error: 'Failed to send message.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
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
          record_id: studentId,
          new_value: record,
          created_at: now,
        } as any,
        ...(store.auditLogs || []),
      ];
      store.persistSync();
    }

    return NextResponse.json(
      { success: true, message: record },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to send message.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
