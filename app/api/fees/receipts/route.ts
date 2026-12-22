import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { resolveCounsellorTeamMembers } from '@/lib/auth/admission-access';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['student', 'counsellor', 'counsellor_lead', 'accountant', 'admin', 'super_admin'].includes(actor.role)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Receipt access denied.' }, { status: 403 });
    }
    const teamMembers =
      actor.role === 'counsellor_lead' ? await resolveCounsellorTeamMembers(actor) : undefined;
    const snapshot = await paymentTransaction(actor, () => {
      const visible = visibleWorkflowSnapshot(actor, teamMembers);
      return {
        students: visible.students,
        receipts: visible.receipts,
      };
    }, true, true);
    return NextResponse.json({ success: true, snapshot }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : 'Receipt access denied.';
    return NextResponse.json({ success: false, error: msg }, { status: msg.startsWith('Unauthorized') ? 401 : 403 });
  }
}
