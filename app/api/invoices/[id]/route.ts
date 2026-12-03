import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { getInvoiceByIdOrNumber } from '@/lib/services/invoice-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    return await paymentTransaction(actor, async () => {
    const rawId = (await params)?.id;
    if (!rawId) {
      return NextResponse.json(
        { success: false, error: 'Invoice ID or number is required' },
        { status: 400 }
      );
    }

    const invoice = getInvoiceByIdOrNumber(rawId);

    if (!invoice) {
      return NextResponse.json(
        {
          success: false,
          error: `Invoice '${rawId}' not found in institutional records`,
        },
        { status: 404 }
      );
    }

    // Role-based authorization
    const ownStudent = store.students.find(
      (s) =>
        (s.id === invoice.student_id || s.user_id === invoice.student_id) &&
        (s.user_id === actor.id || s.id === actor.id || s.email?.toLowerCase() === actor.email?.toLowerCase())
    );
    const isOwnInvoice =
      actor.role === 'student' &&
      (invoice.student_id === actor.id ||
        invoice.student_email?.toLowerCase() === actor.email?.toLowerCase() ||
        Boolean(ownStudent));

    const isStaff = ['counsellor', 'counsellor_lead', 'accountant', 'admin', 'super_admin'].includes(actor.role);

    if (!isStaff && !isOwnInvoice) {
      return NextResponse.json({ error: 'Invoice access denied.' }, { status: 403 });
    }

    if (actor.role !== 'super_admin' && tenantId(invoice) !== tenantId(actor)) {
      return NextResponse.json({ error: 'Cross-tenant invoice access denied.' }, { status: 403 });
    }
    if (isStaff && actor.role !== 'super_admin') {
      const stu = store.students.find((s) => s.id === invoice.student_id);
      if (!canAccessInstituteRecord(actor, { tenant_id: tenantId(invoice), institute_id: (invoice as any).institute_id || stu?.institute_id })) {
        return NextResponse.json({ error: 'Cross-institute invoice access denied.' }, { status: 403 });
      }
    }

    return NextResponse.json({
      success: true,
      invoice,
    });
    }, true, true);
  } catch (error: any) {
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Failed to fetch invoice details',
      },
      { status: error?.message?.startsWith('Unauthorized') ? 401 : 500 }
    );
  }
}
