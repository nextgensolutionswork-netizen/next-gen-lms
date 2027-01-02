import { NextResponse, type NextRequest } from 'next/server';
import {
  verifyRazorpayWebhookSignature,
  processRazorpayWebhookEvent,
} from '@/lib/services/payment-gateway-service';

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signature = request.headers.get('x-razorpay-signature')?.trim() || '';

    // MST-010: Fail closed — ALWAYS require x-razorpay-signature regardless of mock/live config
    if (!signature) {
      return NextResponse.json(
        { success: false, error: 'Missing x-razorpay-signature header' },
        { status: 401 }
      );
    }

    // MST-010: In production, require explicit RAZORPAY_WEBHOOK_SECRET (no hardcoded fallback)
    const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';
    if (isProd && !process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
      console.error('Razorpay webhook rejected: RAZORPAY_WEBHOOK_SECRET is not configured in production.');
      return NextResponse.json(
        { success: false, error: 'Webhook signature verification is not configured.' },
        { status: 401 }
      );
    }

    // Verify HMAC-SHA256 signature unconditionally
    const isValid = verifyRazorpayWebhookSignature(rawBody, signature);
    if (!isValid) {
      console.warn('Unauthorized webhook signature attempt on /api/webhooks/razorpay');
      return NextResponse.json(
        { success: false, error: 'Invalid webhook signature' },
        { status: 401 }
      );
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

    const result = await processRazorpayWebhookEvent(payload);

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
