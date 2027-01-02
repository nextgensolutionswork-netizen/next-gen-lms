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

  // 2. Topic Scoping & Isolation Enforcement (case-insensitive prefix matching)
  const isAdmin = ['super_admin', 'admin'].includes(user.role);
  const isSuperAdmin = user.role === 'super_admin';
  const isStudent = user.role === 'student';
  const userTenant = user.tenant_id || 'default';

  if (requestedTopics.length > 32) {
    return NextResponse.json(
      { success: false, error: 'Too many requested realtime topics (maximum 32).' },
      { status: 400 }
    );
  }

  for (const topic of requestedTopics) {
    if (topic !== '*' && !/^[a-zA-Z0-9._:-]{1,128}$/.test(topic)) {
      return NextResponse.json(
        { success: false, error: 'Invalid realtime topic identifier.' },
        { status: 400 }
      );
    }
    const topicLower = topic.toLowerCase();
    if (topicLower.startsWith('tenant:') && !isSuperAdmin) {
      const targetTenant = topic.slice('tenant:'.length).trim();
      if (!targetTenant || targetTenant.toLowerCase() !== userTenant.toLowerCase()) {
        return NextResponse.json(
          {
            success: false,
            error: 'Forbidden: You cannot subscribe to another tenant’s realtime topic.',
          },
          { status: 403 }
        );
      }
    }
  }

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
    const hasSensitive = requestedTopics.some((t) => {
      const tLower = t.toLowerCase();
      return sensitivePrefixes.some((p) => tLower === p || tLower.startsWith(p));
    });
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
      const topicLower = topic.toLowerCase();
      if (isStudent && ['doubts', 'tickets', 'notifications'].includes(topicLower)) {
        return NextResponse.json(
          {
            success: false,
            error: `Forbidden: Topic "${topic}" is restricted to authorized staff.`,
          },
          { status: 403 }
        );
      }
      if (
        (topicLower.startsWith('user:') || topicLower.startsWith('notifications:')) &&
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
      if (isStudent && topicLower.startsWith('student:')) {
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
      if (isStudent && (topicLower.startsWith('doubt:') || topicLower.startsWith('ticket:'))) {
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

  // Gracefully close SSE streams before Vercel's serverless timeout (300s) so
  // EventSource reconnects cleanly instead of crashing with Runtime Timeout Errors.
  const MAX_STREAM_DURATION_MS = 50_000;
  const RETRY_DELAY_MS = 5_000;

  let unsubs: Array<() => void> = [];
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let maxDurationTimer: NodeJS.Timeout | null = null;
  let closed = false;

  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (maxDurationTimer) {
      clearTimeout(maxDurationTimer);
      maxDurationTimer = null;
    }
    unsubs.forEach((unsub) => {
      try {
        unsub();
      } catch {
        // Ignore listener teardown errors
      }
    });
    unsubs = [];
    request.signal.removeEventListener('abort', handleAbort);
  };

  const closeStream = () => {
    if (closed) return;
    const ctrl = streamController;
    cleanup();
    if (ctrl) {
      try {
        ctrl.close();
      } catch {
        // Stream may already be closed by the runtime
      }
    }
  };

  const handleAbort = () => {
    closeStream();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      if (request.signal.aborted) {
        closeStream();
        return;
      }
      request.signal.addEventListener('abort', handleAbort, { once: true });

      // 1. Initial connection handshake + reconnect interval hint
      const handshakePayload = JSON.stringify({
        connected: true,
        topics,
        user_id: user.id,
        timestamp: new Date().toISOString(),
      });
      controller.enqueue(
        encoder.encode(`retry: ${RETRY_DELAY_MS}\nevent: connected\ndata: ${handshakePayload}\n\n`)
      );

      // 2. Subscribe to each requested topic with fail-closed tenant/institute/ownership filtering
      topics.forEach((topic) => {
        const unsub = subscribeRealtimeTopic(topic, (event: RealtimeMessageEvent) => {
          if (closed) return;
          if (!canDeliverRealtimeEvent(user, topic, event)) return;
          try {
            const chunk = `id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`;
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closeStream();
          }
        });
        unsubs.push(unsub);
      });

      // 3. Heartbeat ping every 15 seconds to keep active connections alive
      heartbeatTimer = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          closeStream();
        }
      }, 15_000);

      // 4. Graceful recycle well before serverless function timeout
      maxDurationTimer = setTimeout(() => {
        closeStream();
      }, MAX_STREAM_DURATION_MS);
    },
    cancel() {
      cleanup();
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
