import { NextRequest, NextResponse } from 'next/server';
import { publishRealtimeEvent } from '@/lib/services/realtime-service';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const SAFE_TOPIC_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const ADMIN_ONLY_PREFIXES = ['system:', 'audit:'];
const FINANCE_PREFIXES = ['finance:', 'expenses:', 'bulk_import'];

export async function POST(request: NextRequest) {
  try {
    // 1. Session authentication: Restrict arbitrary broadcasting to authorized staff
    const auth = await authenticateApiRequest(request, {
      allowedRoles: [
        'super_admin',
        'admin',
        'trainer',
        'counsellor',
        'accountant',
        'placement_coordinator',
        'support',
        'onboarding_team',
      ],
    });
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const actor = auth.user;
    const isAdmin = ['super_admin', 'admin'].includes(actor.role);
    const isSuperAdmin = actor.role === 'super_admin';
    const actorTenant = tenantId(actor);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Request body must be a valid JSON object' },
        { status: 400 }
      );
    }

    const { topic, event, payload } = body as {
      topic?: unknown;
      event?: unknown;
      payload?: unknown;
    };

    if (typeof topic !== 'string' || !topic.trim() || typeof event !== 'string' || !event.trim()) {
      return NextResponse.json(
        { success: false, error: 'topic and event are required parameters' },
        { status: 400 }
      );
    }

    const cleanTopic = topic.trim();
    const cleanEvent = event.trim();
    const topicLower = cleanTopic.toLowerCase();

    if (cleanTopic === '*' && !isSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Wildcard broadcasts require super_admin privileges.' },
        { status: 403 }
      );
    }
    if (cleanTopic !== '*' && !SAFE_TOPIC_RE.test(cleanTopic)) {
      return NextResponse.json(
        { success: false, error: 'Invalid topic format' },
        { status: 400 }
      );
    }
    if (cleanEvent.length > 100) {
      return NextResponse.json(
        { success: false, error: 'Invalid event name length' },
        { status: 400 }
      );
    }

    if (payload !== undefined && (payload === null || typeof payload !== 'object' || Array.isArray(payload))) {
      return NextResponse.json(
        { success: false, error: 'payload must be a JSON object' },
        { status: 400 }
      );
    }

    // Disallow broadcasting to sensitive system/audit channels unless admin
    if (ADMIN_ONLY_PREFIXES.some((p) => topicLower === p || topicLower.startsWith(p)) && !isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Administrative privileges required for system channel broadcasts.' },
        { status: 403 }
      );
    }

    // Disallow broadcasting to finance/bulk_import channels unless admin or accountant
    if (
      FINANCE_PREFIXES.some((p) => topicLower === p || topicLower.startsWith(p)) &&
      !isAdmin &&
      actor.role !== 'accountant'
    ) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Insufficient privileges for restricted channel broadcasts.' },
        { status: 403 }
      );
    }

    // Enforce tenant prefix scoping for non-super_admin
    if (topicLower.startsWith('tenant:') && !isSuperAdmin) {
      const targetTenant = cleanTopic.slice('tenant:'.length).trim();
      if (!targetTenant || targetTenant.toLowerCase() !== actorTenant.toLowerCase()) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Cannot broadcast to another tenant channel.' },
          { status: 403 }
        );
      }
    }

    // Enforce authoritative tenant/institute metadata on published payload
    const rawPayload = (payload || {}) as Record<string, unknown>;
    const requestedTenant =
      typeof rawPayload.tenant_id === 'string' && rawPayload.tenant_id.trim()
        ? rawPayload.tenant_id.trim()
        : null;
    if (!isSuperAdmin && requestedTenant && requestedTenant !== actorTenant) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cannot broadcast events for another tenant.' },
        { status: 403 }
      );
    }

    const sanitizedPayload: Record<string, unknown> = {
      ...rawPayload,
      tenant_id: isSuperAdmin && requestedTenant ? requestedTenant : actorTenant,
      ...(actor.institute_id && !isSuperAdmin ? { institute_id: actor.institute_id } : {}),
      published_by: actor.id,
    };

    const messageEvent = publishRealtimeEvent(cleanTopic, cleanEvent, sanitizedPayload);

    return NextResponse.json({
      success: true,
      event: messageEvent,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to broadcast event' },
      { status: 500 }
    );
  }
}
