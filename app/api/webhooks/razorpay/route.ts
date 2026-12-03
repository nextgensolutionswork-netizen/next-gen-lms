import { NextResponse, type NextRequest } from 'next/server';
import {
  verifyRazorpayWebhookSignature,
  processRazorpayWebhookEvent,
  isRazorpayWebhookSecretConfigured,
} from '@/lib/services/payment-gateway-service';

const seenWebhookEvents = new Set<string>();

export async function POST(request: NextRequest) {
  try {
    if (!isRazorpayWebhookSecretConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Webhook verification secret not configured; failing closed.' },
        { status: 503 }
      );
    }

    const rawBody = await request.text();
    const signature = request.headers.get('x-razorpay-signature');

    if (!signature) {
      return NextResponse.json(
        { success: false, error: 'Missing x-razorpay-signature header' },
        { status: 401 }
      );
    }

    // Verify cryptographic webhook HMAC signature unconditionally
    const isValid = verifyRazorpayWebhookSignature(rawBody, signature);
    if (!isValid) {
      console.warn('Unauthorized webhook signature attempt on /api/webhooks/razorpay');
      return NextResponse.json(
        { success: false, error: 'Invalid webhook signature' },
        { status: 401 }
      );
    }

    const eventId = request.headers.get('x-razorpay-event-id');
    if (eventId && seenWebhookEvents.has(eventId)) {
      return NextResponse.json({
        status: 'ok',
        processed: true,
        reconciled: false,
        message: 'Duplicate webhook delivery ignored safely.',
      });
    }

    let payload: any;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON payload' },
        { status: 400 }
      );
    }

    // Replay-window protection when created_at timestamp is provided (> 15m rejected)
    if (typeof payload?.created_at === 'number') {
      const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - payload.created_at);
      if (ageSeconds > 900) {
        return NextResponse.json(
          { success: false, error: 'Webhook timestamp outside acceptable replay window.' },
          { status: 401 }
        );
      }
    }

    const result = await processRazorpayWebhookEvent(payload);
    if (eventId) seenWebhookEvents.add(eventId);

    return NextResponse.json({
      status: 'ok',
      ...result,
    });
  } catch (err: any) {
    console.error('Webhook processing exception:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error processing webhook' },
      { status: 500 }
    );
  }
}
