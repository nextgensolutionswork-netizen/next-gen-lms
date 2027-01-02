import { NextRequest, NextResponse } from 'next/server';
import { getCachedCourseRead } from '@/lib/services/course-read-cache';
import { randomUUID } from 'crypto';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { authorizeStudentSubResource } from '@/lib/auth/student-record-access';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { DOUBT_DETAIL_COLUMNS, DOUBT_MESSAGE_COLUMNS } from '@/lib/db/projections';
import { store } from '@/lib/services/data-store';
import {
  createInAppNotification,
  getAuthorizedConsultantStudentIds,
} from '@/lib/services/ticketing-service';
import type {
  DoubtCategory,
  DoubtMessage,
  DoubtPriority,
  DoubtStatus,
  DoubtStatusHistoryEntry,
  StudentDoubt,
} from '@/types';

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

function normalizePriorityInput(raw: unknown): DoubtPriority {
  if (typeof raw !== 'string') return 'Medium';
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === 'P1' || trimmed === 'P1 HIGH' || trimmed === 'HIGH') return 'High';
  if (trimmed === 'URGENT') return 'Urgent';
  if (trimmed === 'P2' || trimmed === 'P2 MEDIUM' || trimmed === 'MEDIUM') return 'Medium';
  if (trimmed === 'P3' || trimmed === 'P3 LOW' || trimmed === 'LOW') return 'Low';
  if (VALID_PRIORITIES.includes(raw as DoubtPriority)) return raw as DoubtPriority;
  return 'Medium';
}

function getNextAscendingTicketNumber(existingNumbers: Array<string | null | undefined>): string {
  let maxNum = 999;
  for (const num of existingNumbers) {
    if (!num) continue;
    const match = String(num).match(/(\d+)$/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed >= 1000 && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `TIC-${maxNum + 1}`;
}

async function authorizeStudentTicketEndpoint(
  actor: any,
  rawId: string,
  actionLabel: string
): Promise<{ ok: true; studentId: string } | { ok: false; errorResponse: NextResponse }> {
  // Consultants have an additional ticketing-specific assignment path via
  // student_dashboard_profiles.consultant_id (independent of onboarding completion).
  if (actor.role === 'consultant') {
    const trimmed = String(rawId || '').trim();
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(trimmed)) {
      return {
        ok: false,
        errorResponse: NextResponse.json(
          { success: false, error: 'Invalid student identifier.' },
          { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }

    const actorTenant = tenantId(actor);
    let targetStudent = (store.students || []).find((s) => s && s.id === trimmed);
    if (!targetStudent && isLiveSupabaseEnabled()) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
        return {
          ok: false,
          errorResponse: NextResponse.json(
            { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
            { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
          ),
        };
      }
      const db = createAdminClient();
      const { data, error } = await db
        .from('students')
        .select('id, tenant_id')
        .eq('id', trimmed)
        .maybeSingle();
      if (error) {
        return {
          ok: false,
          errorResponse: NextResponse.json(
            { success: false, error: 'Failed to verify student scope.' },
            { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
          ),
        };
      }
      if (data) targetStudent = data as any;
    }

    if (!targetStudent || tenantId(targetStudent) !== actorTenant) {
      return {
        ok: false,
        errorResponse: NextResponse.json(
          { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
          { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }

    const allowedIds = await getAuthorizedConsultantStudentIds(actor);
    if (!allowedIds.has(targetStudent.id)) {
      return {
        ok: false,
        errorResponse: NextResponse.json(
          { success: false, error: `Forbidden: You are not authorized to ${actionLabel}.` },
          { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
        ),
      };
    }
    return { ok: true, studentId: targetStudent.id };
  }

  // All other roles (student, admin, super_admin, counsellor, counsellor_lead,
  // trainer, placement_coordinator, onboarding_team, support, accountant) use
  // the shared MST-026 hardened helper with strict tenant + ownership + assignment scope.
  const access = await authorizeStudentSubResource(actor, rawId, actionLabel);
  if (!access.ok) {
    return { ok: false, errorResponse: access.errorResponse };
  }
  return { ok: true, studentId: access.studentId };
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

    const { id: rawId } = await params;
    const access = await authorizeStudentTicketEndpoint(
      auth.user,
      rawId,
      'view these tickets'
    );
    if (!access.ok) return access.errorResponse;
    const id = access.studentId;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('student_doubts')
        .select(`${DOUBT_DETAIL_COLUMNS}, messages:doubt_messages(${DOUBT_MESSAGE_COLUMNS})`)
        .eq('student_id', id)
        .order('updated_at', { ascending: false });

      if (error) {
        throw new Error(error.message || 'Failed to load tickets.');
      }

      const { data: stuRow } = await db
        .from('students')
        .select('id, full_name, contact_id')
        .eq('id', id)
        .maybeSingle();
      let liveStudentName = stuRow?.full_name || 'Student';
      if (stuRow?.contact_id) {
        const { data: contactRow } = await db
          .from('contacts')
          .select('full_name')
          .eq('id', stuRow.contact_id)
          .maybeSingle();
        if (contactRow?.full_name) liveStudentName = contactRow.full_name;
      }

      const tickets = ((data || []) as StudentDoubt[]).map((t) => ({
        ...t,
        student_name: liveStudentName,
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

    const { id: rawId } = await params;
    const access = await authorizeStudentTicketEndpoint(
      auth.user,
      rawId,
      'act on tickets for this student'
    );
    if (!access.ok) return access.errorResponse;
    const id = access.studentId;

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Request body must be a JSON object.' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    const action =
      body?.action === 'reply'
        ? 'reply'
        : body?.action === 'close'
        ? 'close'
        : 'create';
    const now = new Date().toISOString();

    if (action === 'close') {
      const doubtId = typeof body?.doubt_id === 'string' ? body.doubt_id.trim() : '';
      if (!doubtId) {
        return NextResponse.json(
          { success: false, error: 'Ticket ID is required.' },
          { status: 400 }
        );
      }
      const actorName = auth.user.full_name || auth.user.email || 'Student';

      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const { data: existing, error: fetchErr } = await db
          .from('student_doubts')
          .select('id, student_id, ticket_number, title, status, assigned_to_id, status_history')
          .eq('id', doubtId)
          .eq('student_id', id)
          .maybeSingle();

        if (fetchErr || !existing) {
          return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
        }

        const existingHistory: DoubtStatusHistoryEntry[] = Array.isArray(existing.status_history)
          ? existing.status_history
          : [];
        const updatedHistory =
          existing.status !== 'Closed'
            ? [
                ...existingHistory,
                {
                  id: randomUUID(),
                  from_status: existing.status as DoubtStatus,
                  to_status: 'Closed' as DoubtStatus,
                  changed_by_id: auth.user.id,
                  changed_by_name: actorName,
                  changed_by_role: auth.user.role,
                  remarks: 'Closed by student',
                  changed_at: now,
                },
              ]
            : existingHistory;

        const { error: updErr } = await db
          .from('student_doubts')
          .update({
            status: 'Closed',
            status_history: updatedHistory,
            updated_at: now,
          })
          .eq('id', doubtId);

        if (updErr) throw new Error(updErr.message || 'Failed to close ticket.');

        if (existing.assigned_to_id) {
          await createInAppNotification({
            userId: existing.assigned_to_id,
            title: `Ticket ${existing.ticket_number || ''} closed`,
            message: `${actorName} closed "${existing.title || 'support ticket'}".`,
            type: 'Info',
            link: `/ticketing?ticket=${doubtId}`,
          });
        }

        return NextResponse.json({ success: true, status: 'Closed', status_history: updatedHistory });
      }

      const idx = store.doubts.findIndex((d) => d.id === doubtId && d.student_id === id);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
      }
      const prevStatus = store.doubts[idx].status;
      if (prevStatus !== 'Closed') {
        store.doubts[idx].status = 'Closed';
        store.doubts[idx].updated_at = now;
        store.doubts[idx].status_history = [
          ...(store.doubts[idx].status_history || []),
          {
            id: randomUUID(),
            from_status: prevStatus,
            to_status: 'Closed',
            changed_by_id: auth.user.id,
            changed_by_name: actorName,
            changed_by_role: auth.user.role,
            remarks: 'Closed by student',
            changed_at: now,
          },
        ];
        store.persist();
      }
      return NextResponse.json({
        success: true,
        status: 'Closed',
        status_history: store.doubts[idx].status_history || [],
      });
    }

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
          .select('id, student_id, ticket_number, title, status, assigned_to_id, status_history')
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

        let nextStatus: DoubtStatus = existing.status as DoubtStatus;
        if (existing.status === 'Open' || existing.status === 'Waiting for Student') {
          nextStatus = 'In Progress';
        } else if (
          (existing.status === 'Resolved' || existing.status === 'Closed') &&
          auth.user.role === 'student'
        ) {
          nextStatus = 'Reopened';
        }

        const existingHistory: DoubtStatusHistoryEntry[] = Array.isArray(existing.status_history)
          ? existing.status_history
          : [];
        const updatedHistory =
          nextStatus !== existing.status
            ? [
                ...existingHistory,
                {
                  id: randomUUID(),
                  from_status: existing.status as DoubtStatus,
                  to_status: nextStatus,
                  changed_by_id: auth.user.id,
                  changed_by_name: senderName,
                  changed_by_role: auth.user.role,
                  remarks: 'Updated on reply',
                  changed_at: now,
                },
              ]
            : existingHistory;

        await db
          .from('student_doubts')
          .update({
            updated_at: now,
            status: nextStatus,
            status_history: updatedHistory,
          })
          .eq('id', doubtId);

        if (auth.user.role === 'student' && existing.assigned_to_id) {
          await createInAppNotification({
            userId: existing.assigned_to_id,
            title: `Student reply on ${existing.ticket_number || 'Ticket'}`,
            message: `${senderName} replied to "${existing.title || 'support ticket'}".`,
            type: nextStatus === 'Reopened' ? 'Warning' : 'Info',
            link: `/ticketing?ticket=${doubtId}`,
          });
        }

        return NextResponse.json({ success: true, message: newMessage, status: nextStatus }, { status: 201 });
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
      const prevStatus = store.doubts[idx].status;
      if (prevStatus === 'Open' || prevStatus === 'Waiting for Student') {
        store.doubts[idx].status = 'In Progress';
      } else if ((prevStatus === 'Resolved' || prevStatus === 'Closed') && auth.user.role === 'student') {
        store.doubts[idx].status = 'Reopened';
      }
      if (store.doubts[idx].status !== prevStatus) {
        store.doubts[idx].status_history = [
          ...(store.doubts[idx].status_history || []),
          {
            id: randomUUID(),
            from_status: prevStatus,
            to_status: store.doubts[idx].status,
            changed_by_id: auth.user.id,
            changed_by_name: senderName,
            changed_by_role: auth.user.role,
            remarks: 'Updated on reply',
            changed_at: now,
          },
        ];
      }
      store.persist();

      if (auth.user.role === 'student' && store.doubts[idx].assigned_to_id) {
        await createInAppNotification({
          userId: store.doubts[idx].assigned_to_id,
          title: `Student reply on ${store.doubts[idx].ticket_number}`,
          message: `${senderName} replied to "${store.doubts[idx].title}".`,
          type: store.doubts[idx].status === 'Reopened' ? 'Warning' : 'Info',
          link: `/ticketing?ticket=${doubtId}`,
        });
      }

      return NextResponse.json({ success: true, message: newMessage, status: store.doubts[idx].status }, { status: 201 });
    }

    // Create new ticket
    const title = typeof body?.title === 'string' ? body.title.trim() : '';
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    const category: DoubtCategory = VALID_CATEGORIES.includes(body?.category)
      ? body.category
      : 'General Query';
    const priority: DoubtPriority = normalizePriorityInput(body?.priority);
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
        .select('id, full_name, admission_number, course_id, batch_id')
        .eq('id', id)
        .maybeSingle();

      if (studentErr) {
        throw new Error(studentErr.message || 'Failed to look up student profile.');
      }

      if (!studentRow) {
        return NextResponse.json(
          { success: false, error: 'Student profile not found.' },
          { status: 404 }
        );
      }

      let batchName: string | null = null;
      if (studentRow.batch_id) {
        const { data: batchRow } = await db
          .from('batches')
          .select('batch_name')
          .eq('id', studentRow.batch_id)
          .maybeSingle();
        if (batchRow?.batch_name) batchName = batchRow.batch_name;
      }

      let courseName = 'SAP Professional Program';
      if (studentRow.course_id) {
        const { data: courseRow } = await getCachedCourseRead(`course-name:${studentRow.course_id}`, () =>
          db.from('courses').select('course_name').eq('id', studentRow.course_id).maybeSingle()
        );
        if (courseRow?.course_name) courseName = courseRow.course_name;
      }

      const { data: dashProfile } = await db
        .from('student_dashboard_profiles')
        .select('consultant_id, consultant_name')
        .eq('student_id', studentRow.id)
        .maybeSingle();

      const { data: supportProfile } = dashProfile?.consultant_id
        ? { data: null }
        : await db
            .from('profiles')
            .select('id, full_name')
            .eq('role', 'support')
            .limit(1)
            .maybeSingle();

      const assignedToId = dashProfile?.consultant_id || supportProfile?.id || null;
      const assignedToName = dashProfile?.consultant_name || supportProfile?.full_name || null;
      const assignedToRole = dashProfile?.consultant_id
        ? ('consultant' as const)
        : supportProfile
        ? ('support' as const)
        : null;

      const { data: existingTicketRows } = await db
        .from('student_doubts')
        .select('ticket_number');

      const ticketNumber = getNextAscendingTicketNumber(
        (existingTicketRows || []).map((r: any) => r.ticket_number)
      );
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

      const initialHistory: DoubtStatusHistoryEntry[] = [
        {
          id: randomUUID(),
          from_status: null,
          to_status: 'Open',
          changed_by_id: auth.user.id,
          changed_by_name: studentRow.full_name,
          changed_by_role: auth.user.role,
          remarks: 'Ticket raised by student',
          changed_at: now,
        },
      ];

      const newTicketPayload = {
        id: doubtId,
        ticket_number: ticketNumber,
        student_id: studentRow.id,
        admission_number: studentRow.admission_number || 'N/A',
        course_id: studentRow.course_id || null,
        course_name: courseName,
        batch_id: studentRow.batch_id || null,
        batch_name: batchName,
        assigned_to_id: assignedToId,
        assigned_to_name: assignedToName,
        assigned_to_role: assignedToRole,
        title,
        description,
        category,
        priority,
        status: 'Open',
        sap_tcode: sapTcode || null,
        module_name: moduleName || null,
        status_history: initialHistory,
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

      if (assignedToId) {
        await createInAppNotification({
          userId: assignedToId,
          title: `New Ticket: ${ticketNumber}`,
          message: `${studentRow.full_name} raised "${title}" (${priority}).`,
          type: priority === 'Urgent' ? 'Urgent' : 'Info',
          link: `/ticketing?ticket=${doubtId}`,
        });
      }

      const ticket: StudentDoubt = {
        ...newTicketPayload,
        student_name: studentRow.full_name,
        course_id: newTicketPayload.course_id || '',
        batch_id: newTicketPayload.batch_id || undefined,
        batch_name: newTicketPayload.batch_name || undefined,
        assigned_to_id: newTicketPayload.assigned_to_id || undefined,
        assigned_to_name: newTicketPayload.assigned_to_name || undefined,
        assigned_to_role: assignedToRole || undefined,
        sap_tcode: sapTcode,
        module_name: moduleName,
        status: 'Open',
        status_history: initialHistory,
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
    const dashProfile = (store.studentDashboardProfiles || []).find((p) => p.student_id === student.id);
    const supportUser = dashProfile?.consultant_id
      ? null
      : store.users.find((u) => u.role === 'support');
    const assignedToId = dashProfile?.consultant_id || supportUser?.id;
    const assignedToName = dashProfile?.consultant_name || supportUser?.full_name;
    const assignedToRole = dashProfile?.consultant_id
      ? ('consultant' as const)
      : supportUser
      ? ('support' as const)
      : undefined;
    const ticketNumber = getNextAscendingTicketNumber(
      (store.doubts || []).map((d) => d.ticket_number)
    );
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

    const initialHistory: DoubtStatusHistoryEntry[] = [
      {
        id: randomUUID(),
        from_status: null,
        to_status: 'Open',
        changed_by_id: auth.user.id,
        changed_by_name: student.full_name,
        changed_by_role: auth.user.role,
        remarks: 'Ticket raised by student',
        changed_at: now,
      },
    ];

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
      assigned_to_id: assignedToId,
      assigned_to_name: assignedToName,
      assigned_to_role: assignedToRole,
      title,
      description,
      category,
      priority,
      status: 'Open',
      sap_tcode: sapTcode,
      module_name: moduleName,
      status_history: initialHistory,
      messages: [initialMessage],
      created_at: now,
      updated_at: now,
    };

    store.doubts.unshift(ticket);
    store.persist();

    if (assignedToId) {
      await createInAppNotification({
        userId: assignedToId,
        title: `New Ticket: ${ticketNumber}`,
        message: `${student.full_name} raised "${title}" (${priority}).`,
        type: priority === 'Urgent' ? 'Urgent' : 'Info',
        link: `/ticketing?ticket=${doubtId}`,
      });
    }

    return NextResponse.json({ success: true, ticket }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to create ticket.' },
      { status: 500 }
    );
  }
}
