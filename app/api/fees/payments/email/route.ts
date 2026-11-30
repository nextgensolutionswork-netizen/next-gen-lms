import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import {
  dispatchPaymentConfirmationEmail,
  listPaymentEmailDeliveries,
  listPaymentEmailLogs,
  processPaymentEmailRetryQueue,
} from '@/lib/services/payment-email-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('resend'),
    paymentId: z.string().min(1),
  }),
  z.object({
    action: z.literal('process_queue'),
    limit: z.number().int().positive().max(50).optional(),
  }),
]);

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : 'Payment email operation failed.';
  const status = message.startsWith('Unauthorized')
    ? 401
    : /Forbidden|Access denied/.test(message)
      ? 403
      : 400;
  return NextResponse.json({ success: false, error: message }, { status });
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['accountant', 'admin', 'super_admin'].includes(actor.role)) {
      throw new Error('Forbidden: Only Accounts or Administrators can view payment email logs.');
    }
    const tenant = actor.tenant_id || 'default';
    const paymentId = request.nextUrl.searchParams.get('paymentId') || undefined;
    const [deliveries, logs] = await Promise.all([
      listPaymentEmailDeliveries(tenant),
      listPaymentEmailLogs(tenant, paymentId),
    ]);
    return NextResponse.json(
      { success: true, deliveries, logs },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['accountant', 'admin', 'super_admin'].includes(actor.role)) {
      throw new Error('Forbidden: Only Accounts or Administrators can resend payment confirmation emails.');
    }
    const body = postSchema.parse(await request.json());
    const tenant = actor.tenant_id || 'default';

    if (body.action === 'process_queue') {
      await paymentTransaction(actor, () => ({ ok: true }), true);
      const summary = await processPaymentEmailRetryQueue(tenant, body.limit || 10);
      return NextResponse.json({ success: true, ...summary });
    }

    // Hydrate authoritative workflow state before resolving payment/receipt/student
    await paymentTransaction(actor, () => ({ ok: true }), true);
    const outcome = await dispatchPaymentConfirmationEmail(body.paymentId, {
      triggerType: 'manual_resend',
      triggeredBy: actor.id,
      tenantId: tenant,
    });

    if (outcome.skipped && !outcome.delivery) {
      return NextResponse.json(
        { success: false, error: outcome.skipped },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: outcome.success,
      delivery: outcome.delivery,
      error: outcome.error,
    });
  } catch (error) {
    return failure(error);
  }
}
