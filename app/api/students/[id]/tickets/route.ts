import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import type { DoubtCategory, DoubtMessage, DoubtPriority, StudentDoubt } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TICKET_ROLES = [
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

const VALID_CATEGORIES: DoubtCategory[] = [
  'Academic Concept',
  'SAP Configuration',
  'Lab / Server Error',
  'Assignment Doubt',
  'General Query',
];

const VALID_PRIORITIES: DoubtPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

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
      allowedRoles: [...TICKET_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only view your own tickets.' },
          { status: 403 }
        );
      }
    }

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('student_doubts')
        .select('*, messages:doubt_messages(*)')
        .eq('student_id', id)
        .order('updated_at', { ascending: false });

      if (error) {
        throw new Error(error.message || 'Failed to load tickets.');
      }

      const tickets = ((data || []) as StudentDoubt[]).map((t) => ({
        ...t,
        messages: [...(t.messages || [])].sort(
          (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
        ),
      }));

      return NextResponse.json({ success: true, tickets });
    }

    const tickets = (store.doubts || [])
      .filter((d) => d.student_id === id)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

    return NextResponse.json({ success: true, tickets });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load tickets.' },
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
      allowedRoles: [...TICKET_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    if (auth.user.role === 'student') {
      const ownId = await resolveOwnStudentId(auth.user);
      if (!ownId || ownId !== id) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only raise tickets for your own profile.' },
          { status: 403 }
        );
      }
    }

    const body = await req.json();
    const action = body?.action === 'reply' ? 'reply' : 'create';
    const now = new Date().toISOString();

    if (action === 'reply') {
      const doubtId = typeof body?.doubt_id === 'string' ? body.doubt_id.trim() : '';
      const messageText = typeof body?.message === 'string' ? body.message.trim() : '';
      const attachmentUrl = typeof body?.attachment_url === 'string' && body.attachment_url.trim()
        ? body.attachment_url.trim()
        : undefined;

      if (!doubtId || !messageText) {
        return NextResponse.json(
          { success: false, error: 'Ticket ID and reply message are required.' },
          { status: 400 }
        );
      }

      const senderName =
        auth.user.full_name || auth.user.email || 'User';

      const newMessage: DoubtMessage = {
        id: randomUUID(),
        doubt_id: doubtId,
        sender_id: auth.user.id,
        sender_name: senderName,
        sender_role: auth.user.role,
        message: messageText,
        attachment_url: attachmentUrl,
        created_at: now,
      };

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: existing, error: fetchErr } = await db
          .from('student_doubts')
          .select('id, student_id, status')
          .eq('id', doubtId)
          .eq('student_id', id)
          .maybeSingle();

        if (fetchErr || !existing) {
          return NextResponse.json(
            { success: false, error: 'Ticket not found.' },
            { status: 404 }
          );
        }

        const { error: msgErr } = await db.from('doubt_messages').insert({
          id: newMessage.id,
          doubt_id: doubtId,
          sender_id: newMessage.sender_id,
          sender_name: newMessage.sender_name,
          sender_role: newMessage.sender_role,
          message: newMessage.message,
          attachment_url: newMessage.attachment_url ?? null,
          created_at: newMessage.created_at,
        });

        if (msgErr) {
          throw new Error(msgErr.message || 'Failed to send reply.');
        }

        await db
          .from('student_doubts')
          .update({
            updated_at: now,
            status: existing.status === 'Open' ? 'In Progress' : existing.status,
          })
          .eq('id', doubtId);

        return NextResponse.json({ success: true, message: newMessage }, { status: 201 });
      }

      const idx = store.doubts.findIndex((d) => d.id === doubtId && d.student_id === id);
      if (idx === -1) {
        return NextResponse.json(
          { success: false, error: 'Ticket not found.' },
          { status: 404 }
        );
      }
      store.doubts[idx].messages = [...(store.doubts[idx].messages || []), newMessage];
      store.doubts[idx].updated_at = now;
      if (store.doubts[idx].status === 'Open') {
        store.doubts[idx].status = 'In Progress';
      }
      store.persist();

      return NextResponse.json({ success: true, message: newMessage }, { status: 201 });
    }

    // Create new ticket
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    const category: DoubtCategory = VALID_CATEGORIES.includes(body?.category)
      ? body.category
      : 'General Query';
    const priority: DoubtPriority = VALID_PRIORITIES.includes(body?.priority)
      ? body.priority
      : 'Medium';
    const moduleName =
      typeof body?.module_name === 'string' && body.module_name.trim()
        ? body.module_name.trim()
        : undefined;
    const rawSapTcode =
      typeof body?.sap_tcode === 'string' && body.sap_tcode.trim()
        ? body.sap_tcode.trim().toUpperCase()
        : undefined;
    const sapTcode =
      moduleName && rawSapTcode
        ? `${moduleName} (${rawSapTcode})`
        : moduleName || rawSapTcode;
    const attachmentUrl =
      typeof body?.attachment_url === 'string' && body.attachment_url.trim()
        ? body.attachment_url.trim()
        : undefined;

    if (!title || !description) {
      return NextResponse.json(
        { success: false, error: 'Ticket subject and description are required.' },
        { status: 400 }
      );
    }

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data: studentRow, error: studentErr } = await db
        .from('students')
        .select('id, full_name, admission_number, course_id, batch_id, batch_name')
        .eq('id', id)
        .maybeSingle();

      if (studentErr || !studentRow) {
        return NextResponse.json(
          { success: false, error: 'Student profile not found.' },
          { status: 404 }
        );
      }

      let courseName = 'SAP Professional Program';
      if (studentRow.course_id) {
        const { data: courseRow } = await db
          .from('courses')
          .select('course_name')
          .eq('id', studentRow.course_id)
          .maybeSingle();
        if (courseRow?.course_name) courseName = courseRow.course_name;
      }

      const { data: supportProfile } = await db
        .from('profiles')
        .select('id, full_name')
        .eq('role', 'support')
        .limit(1)
        .maybeSingle();

      const { count } = await db
        .from('student_doubts')
        .select('id', { count: 'exact', head: true });

      const seq = (count ?? 0) + 1;
      const ticketNumber = `DBT-${new Date().getFullYear()}-${String(seq).padStart(3, '0')}-${Math.floor(100 + Math.random() * 900)}`;
      const doubtId = randomUUID();
      const msgId = randomUUID();

      const initialMessage: DoubtMessage = {
        id: msgId,
        doubt_id: doubtId,
        sender_id: auth.user.id,
        sender_name: studentRow.full_name,
        sender_role: auth.user.role,
        message: description,
        attachment_url: attachmentUrl,
        created_at: now,
      };

      const newTicketPayload = {
        id: doubtId,
        ticket_number: ticketNumber,
        student_id: studentRow.id,
        student_name: studentRow.full_name,
        admission_number: studentRow.admission_number || 'N/A',
        course_id: studentRow.course_id || null,
        course_name: courseName,
        batch_id: studentRow.batch_id || null,
        batch_name: studentRow.batch_name || null,
        assigned_to_id: supportProfile?.id || null,
        assigned_to_name: supportProfile?.full_name || null,
        assigned_to_role: supportProfile ? 'support' : null,
        title,
        description,
        category,
        priority,
        status: supportProfile ? 'Assigned' : 'Open',
        sap_tcode: sapTcode || null,
        created_at: now,
        updated_at: now,
      };

      const { error: insertErr } = await db.from('student_doubts').insert(newTicketPayload);
      if (insertErr) {
        throw new Error(insertErr.message || 'Failed to create ticket.');
      }

      await db.from('doubt_messages').insert({
        id: initialMessage.id,
        doubt_id: doubtId,
        sender_id: initialMessage.sender_id,
        sender_name: initialMessage.sender_name,
        sender_role: initialMessage.sender_role,
        message: initialMessage.message,
        attachment_url: initialMessage.attachment_url ?? null,
        created_at: initialMessage.created_at,
      });

      const ticket: StudentDoubt = {
        ...newTicketPayload,
        course_id: newTicketPayload.course_id || '',
        batch_id: newTicketPayload.batch_id || undefined,
        batch_name: newTicketPayload.batch_name || undefined,
        assigned_to_id: newTicketPayload.assigned_to_id || undefined,
        assigned_to_name: newTicketPayload.assigned_to_name || undefined,
        assigned_to_role: supportProfile ? 'support' : undefined,
        sap_tcode: sapTcode,
        status: supportProfile ? 'Assigned' : 'Open',
        messages: [initialMessage],
      };

      return NextResponse.json({ success: true, ticket }, { status: 201 });
    }

    // Local store fallback
    const student = store.students.find((s) => s.id === id);
    if (!student) {
      return NextResponse.json(
        { success: false, error: 'Student profile not found.' },
        { status: 404 }
      );
    }

    const course = store.courses.find((c) => c.id === student.course_id);
    const supportUser = store.users.find((u) => u.role === 'support');
    const count = (store.doubts?.length || 0) + 1;
    const ticketNumber = `DBT-${new Date().getFullYear()}-${String(count).padStart(3, '0')}`;
    const doubtId = randomUUID();

    const initialMessage: DoubtMessage = {
      id: randomUUID(),
      doubt_id: doubtId,
      sender_id: auth.user.id,
      sender_name: student.full_name,
      sender_role: auth.user.role,
      message: description,
      attachment_url: attachmentUrl,
      created_at: now,
    };

    const ticket: StudentDoubt = {
      id: doubtId,
      ticket_number: ticketNumber,
      student_id: student.id,
      student_name: student.full_name,
      admission_number: student.admission_number || 'N/A',
      course_id: student.course_id,
      course_name: course?.course_name || 'SAP Professional Program',
      batch_id: student.batch_id,
      batch_name: student.batch_name,
      assigned_to_id: supportUser?.id,
      assigned_to_name: supportUser?.full_name,
      assigned_to_role: supportUser ? 'support' : undefined,
      title,
      description,
      category,
      priority,
      status: supportUser ? 'Assigned' : 'Open',
      sap_tcode: sapTcode,
      messages: [initialMessage],
      created_at: now,
      updated_at: now,
    };

    store.doubts.unshift(ticket);
    store.persist();

    return NextResponse.json({ success: true, ticket }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to create ticket.' },
      { status: 500 }
    );
  }
}
