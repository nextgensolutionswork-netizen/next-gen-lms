import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { DOUBT_DETAIL_COLUMNS, DOUBT_MESSAGE_COLUMNS } from '@/lib/db/projections';
import { recordAuditLog } from '@/lib/services/audit-service';
import {
  ALL_VALID_TICKET_STATUSES,
  canActorAccessTicket,
  createInAppNotification,
  getAuthorizedConsultantStudentIds,
  normalizeTicketRecord,
  resolveTicketTenantMap,
} from '@/lib/services/ticketing-service';
import type {
  DoubtMessage,
  DoubtStatus,
  DoubtStatusHistoryEntry,
  StudentDoubt,
} from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TICKETING_PORTAL_ROLES = ['super_admin', 'admin', 'consultant'] as const;

async function fetchTicketById(id: string): Promise<StudentDoubt | null> {
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const { data, error } = await db
      .from('student_doubts')
      .select(`${DOUBT_DETAIL_COLUMNS}, messages:doubt_messages(${DOUBT_MESSAGE_COLUMNS})`)
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(error.message || 'Failed to load ticket.');
    return data ? normalizeTicketRecord(data) : null;
  }

  const found = (store.doubts || []).find((d) => d.id === id);
  return found ? normalizeTicketRecord(found) : null;
}

async function resolveStudentUserId(studentId: string): Promise<string | null> {
  if (isLiveSupabaseEnabled()) {
    try {
      const db = createAdminClient();
      const { data } = await db
        .from('students')
        .select('user_id')
        .eq('id', studentId)
        .maybeSingle();
      return data?.user_id ? String(data.user_id) : null;
    } catch {
      return null;
    }
  }
  const student = (store.students || []).find((s) => s.id === studentId);
  return student?.user_id || null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...TICKETING_PORTAL_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const ticket = await fetchTicketById(id);
    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
    }

    const tenantMap = await resolveTicketTenantMap([ticket.student_id]);
    const ticketTenant =
      (ticket as any).tenant_id || tenantMap.get(String(ticket.student_id)) || null;
    const authorizedStudentIds = await getAuthorizedConsultantStudentIds(auth.user);
    if (!canActorAccessTicket(auth.user, ticket, authorizedStudentIds, ticketTenant)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You are not authorized to access this ticket.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    if (req.nextUrl.searchParams.get('mark_read') === 'true') {
      const now = new Date().toISOString();
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        await db.from('student_doubts').update({ consultant_read_at: now }).eq('id', id);
      } else {
        const idx = store.doubts.findIndex((d) => d.id === id);
        if (idx !== -1) {
          store.doubts[idx].consultant_read_at = now;
          store.persist();
        }
      }
      ticket.consultant_read_at = now;
      ticket.unread_for_consultant = false;
    }

    return NextResponse.json({ success: true, ticket }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load ticket.' },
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
      allowedRoles: [...TICKETING_PORTAL_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { id } = await params;
    const existing = await fetchTicketById(id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
    }

    const tenantMap = await resolveTicketTenantMap([existing.student_id]);
    const existingTenant =
      (existing as any).tenant_id || tenantMap.get(String(existing.student_id)) || null;
    const authorizedStudentIds = await getAuthorizedConsultantStudentIds(auth.user);
    if (!canActorAccessTicket(auth.user, existing, authorizedStudentIds, existingTenant)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You are not authorized to update this ticket.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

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
    const action = body?.action as 'reply' | 'update_status' | 'mark_read' | undefined;
    const now = new Date().toISOString();
    const actorName = auth.user.full_name || auth.user.email || 'Consultant';

    if (action === 'mark_read') {
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        await db.from('student_doubts').update({ consultant_read_at: now }).eq('id', id);
      } else {
        const idx = store.doubts.findIndex((d) => d.id === id);
        if (idx !== -1) {
          store.doubts[idx].consultant_read_at = now;
          store.persist();
        }
      }
      const updated = await fetchTicketById(id);
      return NextResponse.json({ success: true, ticket: updated });
    }

    let nextStatus: DoubtStatus = existing.status;
    let statusChanged = false;
    const requestedStatus = body?.status as DoubtStatus | undefined;

    if (requestedStatus) {
      if (!ALL_VALID_TICKET_STATUSES.includes(requestedStatus)) {
        return NextResponse.json(
          { success: false, error: 'Invalid ticket status.' },
          { status: 400 }
        );
      }
      if (requestedStatus !== existing.status) {
        nextStatus = requestedStatus;
        statusChanged = true;
      }
    }

    const resolutionRemarks =
      typeof body?.resolution_notes === 'string' ? body.resolution_notes.trim() : undefined;

    let insertedMessage: DoubtMessage | null = null;
    if (action === 'reply') {
      const messageText = typeof body?.message === 'string' ? body.message.trim() : '';
      const attachmentUrl =
        typeof body?.attachment_url === 'string' && body.attachment_url.trim()
          ? body.attachment_url.trim()
          : undefined;

      if (!messageText) {
        return NextResponse.json(
          { success: false, error: 'Reply message is required.' },
          { status: 400 }
        );
      }

      insertedMessage = {
        id: randomUUID(),
        doubt_id: id,
        sender_id: auth.user.id,
        sender_name: actorName,
        sender_role: auth.user.role,
        message: messageText,
        attachment_url: attachmentUrl,
        created_at: now,
      };

      // If no explicit status was passed on reply, move Open/Assigned/Reopened to In Progress
      if (
        !requestedStatus &&
        (existing.status === 'Open' || existing.status === 'Assigned' || existing.status === 'Reopened')
      ) {
        nextStatus = 'In Progress';
        statusChanged = true;
      }
    }

    const updatedHistory: DoubtStatusHistoryEntry[] = [...(existing.status_history || [])];
    if (statusChanged) {
      updatedHistory.push({
        id: randomUUID(),
        from_status: existing.status,
        to_status: nextStatus,
        changed_by_id: auth.user.id,
        changed_by_name: actorName,
        changed_by_role: auth.user.role,
        remarks: resolutionRemarks || (action === 'reply' ? 'Status updated with reply' : undefined),
        changed_at: now,
      });
    }

    const resolvedAt =
      nextStatus === 'Resolved'
        ? existing.resolved_at || now
        : nextStatus === 'Reopened' || nextStatus === 'Open' || nextStatus === 'In Progress'
        ? null
        : existing.resolved_at || null;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();

      if (insertedMessage) {
        const { error: msgErr } = await db.from('doubt_messages').insert({
          id: insertedMessage.id,
          doubt_id: id,
          sender_id: insertedMessage.sender_id,
          sender_name: insertedMessage.sender_name,
          sender_role: insertedMessage.sender_role,
          message: insertedMessage.message,
          attachment_url: insertedMessage.attachment_url ?? null,
          created_at: insertedMessage.created_at,
        });
        if (msgErr) throw new Error(msgErr.message || 'Failed to save reply.');
      }

      const updatePayload: Record<string, any> = {
        status: nextStatus,
        status_history: updatedHistory,
        consultant_read_at: now,
        updated_at: now,
        resolved_at: resolvedAt,
      };

      if (resolutionRemarks !== undefined) {
        updatePayload.resolution_notes = resolutionRemarks || null;
      }

      if (!existing.assigned_to_id && auth.user.role === 'consultant') {
        updatePayload.assigned_to_id = auth.user.id;
        updatePayload.assigned_to_name = actorName;
        updatePayload.assigned_to_role = 'consultant';
      }

      const { error: updErr } = await db
        .from('student_doubts')
        .update(updatePayload)
        .eq('id', id);

      if (updErr) throw new Error(updErr.message || 'Failed to update ticket.');
    } else {
      const idx = store.doubts.findIndex((d) => d.id === id);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
      }
      if (insertedMessage) {
        store.doubts[idx].messages = [...(store.doubts[idx].messages || []), insertedMessage];
      }
      store.doubts[idx].status = nextStatus;
      store.doubts[idx].status_history = updatedHistory;
      store.doubts[idx].consultant_read_at = now;
      store.doubts[idx].updated_at = now;
      if (resolvedAt) {
        store.doubts[idx].resolved_at = resolvedAt;
      } else {
        delete store.doubts[idx].resolved_at;
      }
      if (resolutionRemarks !== undefined) {
        store.doubts[idx].resolution_notes = resolutionRemarks || undefined;
      }
      if (!store.doubts[idx].assigned_to_id && auth.user.role === 'consultant') {
        store.doubts[idx].assigned_to_id = auth.user.id;
        store.doubts[idx].assigned_to_name = actorName;
        store.doubts[idx].assigned_to_role = 'consultant';
      }
      store.persist();
    }

    // Record audit log
    await recordAuditLog({
      tenant_id: auth.user.tenant_id || 'default',
      user_id: auth.user.id,
      user_name: actorName,
      user_role: auth.user.role,
      module: 'Ticketing',
      action: action === 'reply' ? 'TICKET_REPLY' : 'TICKET_STATUS_UPDATED',
      record_id: id,
      old_value: {
        status: existing.status,
        resolution_notes: existing.resolution_notes || null,
      },
      new_value: {
        status: nextStatus,
        resolution_notes: resolutionRemarks ?? existing.resolution_notes ?? null,
        replied: Boolean(insertedMessage),
      },
    });

    // Notify student on reply or status change
    const studentUserId = await resolveStudentUserId(existing.student_id);
    if (studentUserId) {
      const notifTitle =
        action === 'reply'
          ? `New reply on Ticket ${existing.ticket_number}`
          : `Ticket ${existing.ticket_number} marked ${nextStatus}`;
      const notifMsg =
        action === 'reply'
          ? `${actorName} replied to "${existing.title}"${statusChanged ? ` (Status: ${nextStatus})` : ''}.`
          : `${actorName} updated status of "${existing.title}" from ${existing.status} to ${nextStatus}.`;

      await createInAppNotification({
        userId: studentUserId,
        title: notifTitle,
        message: notifMsg,
        type: nextStatus === 'Resolved' ? 'Success' : 'Info',
        link: '/portal?tab=raise_ticket',
      });
    }

    const updatedTicket = await fetchTicketById(id);
    return NextResponse.json({ success: true, ticket: updatedTicket, message: insertedMessage });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to update ticket.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'consultant'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    if (auth.user.role !== 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Admin can permanently delete ticket records.' },
        { status: 403 }
      );
    }

    const { id } = await params;
    const existing = await fetchTicketById(id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Ticket not found.' }, { status: 404 });
    }

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { error } = await db.from('student_doubts').delete().eq('id', id);
      if (error) throw new Error(error.message || 'Failed to delete ticket.');
    } else {
      store.doubts = store.doubts.filter((d) => d.id !== id);
      store.persist();
    }

    await recordAuditLog({
      tenant_id: auth.user.tenant_id || 'default',
      user_id: auth.user.id,
      user_name: auth.user.full_name || auth.user.email || 'Super Admin',
      user_role: auth.user.role,
      module: 'Ticketing',
      action: 'TICKET_DELETED',
      record_id: id,
      old_value: {
        ticket_number: existing.ticket_number,
        student_id: existing.student_id,
        title: existing.title,
      },
      new_value: undefined,
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to delete ticket.' },
      { status: 500 }
    );
  }
}
