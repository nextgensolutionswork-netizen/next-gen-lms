import { describe, expect, it } from 'vitest';
import {
  MY_ERP_HUB_BRAND_NAME,
  MY_ERP_HUB_POWERED_BY,
  formatInstituteBrandHeading,
  getInstitutePoweredByLine,
  isMyErpHubInstitute,
} from '@/lib/constants/branding';
import { buildPaymentConfirmationEmailContent } from '@/lib/services/payment-email-service';
import { buildReceiptEmailHtml } from '@/lib/services/notification-service';
import { generateReceiptPdfBuffer } from '@/lib/services/pdf-service';
import { generateInvoicePdfBuffer } from '@/lib/services/invoice-pdf-service';

describe('MY ERP HUB Branding Standardization', () => {
  it('identifies all MY ERP HUB variants and strictly excludes Next-Gen and Tecopad', () => {
    for (const variant of ['MY ERP HUB', 'MyERP Hub', 'My ERP HUB', 'MYERP HUB', 'myerphub', 'MYERP', 'inst-myerp-hub']) {
      expect(isMyErpHubInstitute(variant)).toBe(true);
      expect(getInstitutePoweredByLine(variant)).toBe(MY_ERP_HUB_POWERED_BY);
      expect(formatInstituteBrandHeading(variant)).toBe(MY_ERP_HUB_BRAND_NAME);
    }

    for (const other of ['Next-Gen', 'NextGen', 'Next-Gen ERP Solutions', 'inst-nextgen', 'Tecopad', 'Techno Pad', 'inst-tecopad', '', null, undefined]) {
      expect(isMyErpHubInstitute(other)).toBe(false);
      expect(getInstitutePoweredByLine(other)).toBeNull();
    }
  });

  it('adds Powered by line ONLY to MY ERP HUB payment confirmation emails', () => {
    const baseCtx = {
      tenantId: 'default',
      paymentId: 'pay-1',
      receiptNumber: 'REC-2026-001',
      studentId: 'stu-1',
      studentUniqueId: 'STU-001',
      studentName: 'Aarav Sharma',
      studentEmail: 'aarav@example.com',
      courseName: 'SAP FICO',
      paymentDate: '2026-12-28',
      paymentMode: 'UPI',
      amountReceived: 25000,
      totalCourseFee: 50000,
      totalAmountPaid: 25000,
      outstandingBalance: 25000,
    };

    const myErpEmail = buildPaymentConfirmationEmailContent({
      ...baseCtx,
      instituteName: 'MyERP Hub',
    });
    expect(myErpEmail.html).toContain(MY_ERP_HUB_BRAND_NAME);
    expect(myErpEmail.html).toContain(MY_ERP_HUB_POWERED_BY);
    expect(myErpEmail.text).toContain(MY_ERP_HUB_POWERED_BY);

    const nextGenEmail = buildPaymentConfirmationEmailContent({
      ...baseCtx,
      instituteName: 'NextGen',
    });
    expect(nextGenEmail.html).not.toContain(MY_ERP_HUB_POWERED_BY);
    expect(nextGenEmail.text).not.toContain(MY_ERP_HUB_POWERED_BY);

    const tecopadEmail = buildPaymentConfirmationEmailContent({
      ...baseCtx,
      instituteName: 'Techno Pad',
    });
    expect(tecopadEmail.html).not.toContain(MY_ERP_HUB_POWERED_BY);
    expect(tecopadEmail.text).not.toContain(MY_ERP_HUB_POWERED_BY);
  });

  it('adds Powered by line ONLY to MY ERP HUB receipt email HTML', () => {
    const myErpHtml = buildReceiptEmailHtml({
      studentName: 'Aarav',
      receiptNumber: 'REC-001',
      amount: 10000,
      remainingBalance: 5000,
      courseName: 'SAP FICO',
      pdfUrl: 'https://example.com/r.pdf',
      instituteName: 'MyERP Hub',
    });
    expect(myErpHtml).toContain(MY_ERP_HUB_BRAND_NAME);
    expect(myErpHtml).toContain(MY_ERP_HUB_POWERED_BY);

    const otherHtml = buildReceiptEmailHtml({
      studentName: 'Aarav',
      receiptNumber: 'REC-001',
      amount: 10000,
      remainingBalance: 5000,
      courseName: 'SAP FICO',
      pdfUrl: 'https://example.com/r.pdf',
      instituteName: 'Techno Pad',
    });
    expect(otherHtml).not.toContain(MY_ERP_HUB_POWERED_BY);
  });

  it('generates valid MY ERP HUB receipt and invoice PDF buffers without error', async () => {
    const receiptBuf = await generateReceiptPdfBuffer({
      id: 'rec-myerp-1',
      receipt_number: 'REC-MYERP-001',
      student_id: 'stu-1',
      student_name: 'Aarav Sharma',
      admission_number: 'ADM-001',
      course_name: 'SAP FICO',
      payment_amount: 25000,
      remaining_balance: 0,
      payment_mode: 'UPI',
      payment_date: '2026-12-28',
      authorized_by: 'Accounts',
      institute_name: 'MyERP Hub',
      created_at: '2026-12-28T10:00:00Z',
    } as any);
    expect(Buffer.isBuffer(receiptBuf)).toBe(true);
    expect(receiptBuf.length).toBeGreaterThan(1000);

    const invoiceBuf = await generateInvoicePdfBuffer({
      id: 'inv-myerp-1',
      invoice_number: 'INV-MYERP-001',
      invoice_date: '2026-12-28',
      student_name: 'Aarav Sharma',
      institute_name: 'MyERP Hub',
      total_amount: 50000,
      subtotal_amount: 50000,
      tax_amount: 0,
      line_items: [{ description: 'SAP FICO Training', quantity: 1, unit_price: 50000, amount: 50000 }],
      payments: [],
    } as any);
    expect(Buffer.isBuffer(invoiceBuf)).toBe(true);
    expect(invoiceBuf.length).toBeGreaterThan(1000);
  });
});
