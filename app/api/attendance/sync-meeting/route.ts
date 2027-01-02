import { NextRequest, NextResponse } from 'next/server';
import {
  syncMeetingAttendance,
  getMeetingLogs,
} from '@/lib/services/meeting-attendance-service';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { canAccessCourse } from '@/lib/auth/rbac';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import type { UserRole } from '@/types';

const SYNC_ALLOWED_ROLES: UserRole[] = ['super_admin', 'admin', 'trainer'];

export async function POST(req: NextRequest) {
  try {
    // 1. Server-side authentication & RBAC (MST-022 / API-005)
    const auth = await authenticateApiRequest(req, {
      allowedRoles: SYNC_ALLOWED_ROLES,
    });
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const actor = auth.user;
    const actorTenant = tenantId(actor);
    const isSuperAdmin = actor.role === 'super_admin';

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Request body must be a valid JSON object' },
        { status: 400 }
      );
    }

    const { meetingId, provider, sessionId, totalDurationMinutes, participants } = body as {
      meetingId?: unknown;
      provider?: unknown;
      sessionId?: unknown;
      totalDurationMinutes?: unknown;
      participants?: unknown;
    };

    if (typeof meetingId !== 'string' || !meetingId.trim() || meetingId.trim().length > 128) {
      return NextResponse.json(
        { error: 'Missing required fields: meetingId and provider are mandatory' },
        { status: 400 }
      );
    }

    if (provider !== 'Zoom' && provider !== 'Google Meet') {
      return NextResponse.json(
        { error: 'Invalid provider. Must be "Zoom" or "Google Meet"' },
        { status: 400 }
      );
    }

    if (sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.trim().length > 128)) {
      return NextResponse.json(
        { error: 'Invalid sessionId format' },
        { status: 400 }
      );
    }

    if (
      totalDurationMinutes !== undefined &&
      (typeof totalDurationMinutes !== 'number' || !Number.isFinite(totalDurationMinutes) || totalDurationMinutes <= 0)
    ) {
      return NextResponse.json(
        { error: 'totalDurationMinutes must be a positive finite number' },
        { status: 400 }
      );
    }

    if (participants !== undefined && !Array.isArray(participants)) {
      return NextResponse.json(
        { error: 'participants must be an array' },
        { status: 400 }
      );
    }

    const cleanMeetingId = meetingId.trim();
    const cleanSessionId = typeof sessionId === 'string' ? sessionId.trim() : undefined;

    // 2. Enforce tenant & trainer course authorization on target class session / meeting
    const targetSession = cleanSessionId
      ? (store.classSessions || []).find((s) => s.id === cleanSessionId)
      : (store.classSessions || []).find((s) => s.meeting_id === cleanMeetingId);

    if (targetSession) {
      const sessionTenant = tenantId(targetSession as { tenant_id?: string });
      if (!isSuperAdmin && sessionTenant !== actorTenant) {
        return NextResponse.json(
          { error: 'Forbidden: Target class session belongs to another tenant.' },
          { status: 403 }
        );
      }
      if (actor.role === 'trainer' && targetSession.course_id && !canAccessCourse(actor, targetSession.course_id)) {
        return NextResponse.json(
          { error: 'Forbidden: You are not assigned to this session course.' },
          { status: 403 }
        );
      }
    }

    const result = await syncMeetingAttendance({
      meetingId: cleanMeetingId,
      provider,
      sessionId: cleanSessionId,
      totalDurationMinutes: totalDurationMinutes as number | undefined,
      participants: participants as any[] | undefined,
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('Meeting attendance sync error:', error);
    return NextResponse.json(
      { error: 'Failed to sync meeting attendance' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    // 1. Server-side authentication & RBAC (MST-022 / API-005)
    const auth = await authenticateApiRequest(req, {
      allowedRoles: SYNC_ALLOWED_ROLES,
    });
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const actor = auth.user;
    const actorTenant = tenantId(actor);
    const isSuperAdmin = actor.role === 'super_admin';

    const { searchParams } = new URL(req.url);
    const rawMeetingId = searchParams.get('meetingId');
    const meetingId = rawMeetingId ? rawMeetingId.trim() : undefined;
    if (meetingId && meetingId.length > 128) {
      return NextResponse.json(
        { error: 'Invalid meetingId parameter' },
        { status: 400 }
      );
    }

    const allLogs = await getMeetingLogs(meetingId);

    // 2. Scope logs by tenant and trainer course assignment
    const logs = allLogs.filter((log: any) => {
      if (isSuperAdmin) return true;
      const session =
        (log.session_id
          ? (store.classSessions || []).find((s) => s.id === log.session_id)
          : undefined) ||
        (log.meeting_id
          ? (store.classSessions || []).find((s) => s.meeting_id === log.meeting_id)
          : undefined);
      const logTenant = session
        ? tenantId(session as { tenant_id?: string })
        : tenantId({ tenant_id: log.tenant_id });
      if (logTenant !== actorTenant) return false;
      if (actor.role === 'trainer' && session?.course_id && !canAccessCourse(actor, session.course_id)) {
        return false;
      }
      return true;
    });

    return NextResponse.json({
      success: true,
      count: logs.length,
      logs,
    });
  } catch (error: any) {
    console.error('Meeting logs retrieval error:', error);
    return NextResponse.json(
      { error: 'Failed to retrieve meeting logs' },
      { status: 500 }
    );
  }
}
