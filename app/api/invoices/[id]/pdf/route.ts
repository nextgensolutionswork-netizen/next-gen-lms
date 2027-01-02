import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { tenantId } from '@/lib/auth/tenant';
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { getInvoiceByIdOrNumber } from '@/lib/services/invoice-service';
import { generateInvoicePdfBuffer, InvoicePdfDataError } from '@/lib/services/invoice-pdf-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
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

    // Role-based authorization (OBS-AUTH-002: authoritative tenant-scoped ownership)
    const ownStudent = resolveOwnStudent(store.students, actor);
    const isOwnInvoice =
      actor.role === 'student' &&
      (invoice.student_id === actor.id ||
        Boolean(ownStudent && (invoice.student_id === ownStudent.id || (ownStudent.user_id && invoice.student_id === ownStudent.user_id))));

    const isStaff = ['counsellor', 'accountant', 'admin', 'super_admin'].includes(actor.role);

    if (!isStaff && !isOwnInvoice) {
      return NextResponse.json({ error: 'Invoice access denied.' }, { status: 403 });
    }

    if (actor.role !== 'super_admin' && invoice.tenant_id && invoice.tenant_id !== tenantId(actor)) {
      return NextResponse.json({ error: 'Cross-tenant invoice access denied.' }, { status: 403 });
    }

    const pdfBuffer = await generateInvoicePdfBuffer(invoice);

    const { searchParams } = new URL(request.url);
    const isDownload = searchParams.get('download') === 'true';
    const dispositionType = isDownload ? 'attachment' : 'inline';
    const safeInvNum = invoice.invoice_number.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Invoice-${safeInvNum}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${dispositionType}; filename="${filename}"`,
        'Content-Length': String(pdfBuffer.length),
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error: any) {
    console.error('Error generating invoice PDF:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Failed to generate invoice PDF',
      },
      {
        status:
          error instanceof InvoicePdfDataError
            ? 422
            : error?.message?.startsWith('Unauthorized')
            ? 401
            : 500,
      }
    );
  }
}
