import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { adjustDiscontinuedStudentFee } from '@/lib/services/finance-service';
import { store } from '@/lib/services/data-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const DiscontinueSchema = z.object({
  fee_account_id: z.string().trim().min(1),
  reason: z.string().trim().min(5, 'Mandatory Reason: Please provide at least 5 characters.'),
  adjusted_amount: z.number().finite().positive('Adjustment amount must be greater than zero.'),
});

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    const actor = await authenticatePaymentRequest(request);
    if (!['super_admin', 'admin', 'accountant'].includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Accountant or Administrator can adjust discontinued student fees.' },
        { status: 403 }
      );
    }

    const body = DiscontinueSchema.parse(await request.json());
    const actorTenant = tenantId(actor);

    const data = await paymentTransaction(actor, () => {
      const targetAccount = (store.feeAccounts || []).find(
        (fa) => (fa.id === body.fee_account_id || fa.student_id === body.fee_account_id) && tenantId(fa) === actorTenant
      );
      if (!targetAccount) {
        throw new Error(`Fee account with ID "${body.fee_account_id}" not found.`);
      }
      if (!canAccessInstituteRecord(actor, { tenant_id: actorTenant, institute_id: targetAccount.institute_id })) {
        throw new Error('Forbidden: You are not authorized to adjust fee accounts outside your institute scope.');
      }

      const result = adjustDiscontinuedStudentFee({
        fee_account_id: targetAccount.id,
        reason: body.reason,
        adjusted_amount: body.adjusted_amount,
        approved_by_user_id: actor.id,
      });

      return {
        feeAccount: result.feeAccount,
        ledgerEntry: result.ledgerEntry,
        snapshot: visibleWorkflowSnapshot(actor),
      };
    });

    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    const msg = err?.message || 'Discontinued fee adjustment failed.';
    const status = /^Unauthorized/i.test(msg)
      ? 401
      : /^Forbidden|Unauthorized:/i.test(msg)
        ? 403
        : /not found/i.test(msg)
          ? 404
          : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
