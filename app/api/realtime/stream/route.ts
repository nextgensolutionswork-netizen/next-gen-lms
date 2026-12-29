import { NextRequest, NextResponse } from 'next/server';
import { canDeliverRealtimeEvent, subscribeRealtimeTopic } from '@/lib/services/realtime-service';
import { RealtimeMessageEvent } from '@/types';
import { authenticateApiRequest } from '@/lib/auth/server-session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  // 1. Session authentication
  const auth = await authenticateApiRequest(request);
  if (auth.errorResponse) {
    return auth.errorResponse;
  }
  const user = auth.user;

  const { searchParams } = new URL(request.url);
  const rawTopics = searchParams.get('topics') || searchParams.get('topic') || '*';
  const requestedTopics = rawTopics
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  // 2. Topic Scoping & Isolation Enforcement
  const isAdmin = ['super_admin', 'admin'].includes(user.role);
  const isStudent = user.role === 'student';
  const userTenant = user.tenant_id || 'default';
  const userInstitute = user.institute_id || null;

  if (!isAdmin) {
    if (requestedTopics.includes('*')) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Wildcard realtime topic subscriptions are restricted to administrators.',
        },
        { status: 403 }
      );
    }

    const sensitivePrefixes = ['audit:', 'system:', 'finance:', 'expenses:', 'bulk_import'];
    const hasSensitive = requestedTopics.some((t) => sensitivePrefixes.some((p) => t === p || t.startsWith(p)));
    if (hasSensitive && user.role !== 'accountant') {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Insufficient privileges to subscribe to restricted realtime topics.',
        },
        { status: 403 }
      );
    }

    for (const topic of requestedTopics) {
      if (isStudent && ['doubts', 'tickets', 'notifications'].includes(topic)) {
        return NextResponse.json(
          {
            success: false,
            error: `Forbidden: Topic "${topic}" is restricted to authorized staff.`,
          },
          { status: 403 }
        );
      }
      if (
        (topic.startsWith('user:') || topic.startsWith('notifications:')) &&
        topic.slice(topic.indexOf(':') + 1) !== user.id
      ) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: You cannot subscribe to another user’s notification topic.',
          },
          { status: 403 }
        );
      }
      if (isStudent && topic.startsWith('student:')) {
        const targetStudentId = topic.slice('student:'.length);
        if (targetStudentId !== user.id) {
          return NextResponse.json(
            {
              success: false,
              error: 'Forbidden: You cannot subscribe to another student’s topic.',
            },
            { status: 403 }
          );
        }
      }
      if (isStudent && (topic.startsWith('doubt:') || topic.startsWith('ticket:'))) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Direct doubt/ticket stream subscriptions require staff access.',
          },
          { status: 403 }
        );
      }
    }
  }

  const topics = requestedTopics;
  const encoder = new TextEncoder();

  let unsubs: Array<() => void> = [];
  let heartbeatTimer: NodeJS.Timeout | null = null;

  const stream = new ReadableStream({
    start(controller) {
      // 1. Initial connection handshake
      const handshakePayload = JSON.stringify({
        connected: true,
        topics,
        user_id: user.id,
        timestamp: new Date().toISOString(),
      });
      controller.enqueue(encoder.encode(`event: connected\ndata: ${handshakePayload}\n\n`));

      // 2. Subscribe to each requested topic with fail-closed tenant/institute/ownership filtering
      topics.forEach((topic) => {
        const unsub = subscribeRealtimeTopic(topic, (event: RealtimeMessageEvent) => {
          if (!canDeliverRealtimeEvent(user, topic, event)) return;
          try {
            const chunk = `id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`;
            controller.enqueue(encoder.encode(chunk));
          } catch (err) {
            console.error('Error streaming realtime event:', err);
          }
        });
        unsubs.push(unsub);
      });

      // 3. Heartbeat ping every 15 seconds to prevent client/proxy timeout
      heartbeatTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          if (heartbeatTimer) clearInterval(heartbeatTimer);
        }
      }, 15000);
    },
    cancel() {
      // Clean up subscribers and interval
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      unsubs.forEach((unsub) => unsub());
      unsubs = [];
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
