import { NextResponse, type NextRequest } from 'next/server';
import {
  fetchAuthoritativeRazorpayPayment,
  getServerGatewayOrder,
  verifyRazorpayPaymentSignature,
  isLiveRazorpayConfigured,
} from '@/lib/services/payment-gateway-service';
import { recordPaymentAtomic } from '@/lib/services/finance-service';
import { store } from '@/lib/services/data-store';
import {
  dispatchMultiChannelNotification,
  buildReceiptEmailHtml,
} from '@/lib/services/notification-service';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { recordAuditLog } from '@/lib/services/audit-service';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Invalid request origin.' },
        { status: 403 }
      );
    }

    // 1. Authenticate caller session fail-closed
    let user;
    try {
      user = await authenticatePaymentRequest(request);
    } catch {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Authentication required to verify and record payment.' },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
    }
    const {
      order_id,
      payment_id,
      signature,
      student_id,
      course_id,
      fee_account_id,
      installment_id,
      amount,
      currency,
    } = body;

    if (!order_id || !payment_id) {
      return NextResponse.json(
        { success: false, error: 'Missing order_id or payment_id' },
        { status: 400 }
      );
    }

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    // Hydrate live workflow snapshot before ownership/idempotency/mutation when Supabase is live
    return await paymentTransaction(user, async () => {
      const student = store.students.find((s) => s.id === student_id);
      const feeAccount = store.feeAccounts.find((f) => f.id === fee_account_id);

      // 2. Validate student ownership or staff tenant+institute authorization
      if (user.role === 'student') {
        const isOwner = Boolean(student && (student.user_id === user.id || student.id === user.id));
        if (!isOwner) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You may only record payments for your own account.' },
            { status: 403 }
          );
        }
      } else {
        const allowedRoles = ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'];
        if (!allowedRoles.includes(user.role)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Insufficient privileges to verify financial payments.' },
            { status: 403 }
          );
        }
        if (!student || !canAccessInstituteRecord(user, { tenant_id: tenantId(student), institute_id: (feeAccount as any)?.institute_id || student.institute_id })) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Cross-tenant or cross-institute payment verification denied.' },
            { status: 403 }
          );
        }
      }

      if (!feeAccount || (feeAccount.student_id && feeAccount.student_id !== student?.id)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden or mismatched fee account.' },
          { status: 403 }
        );
      }

      // 3. Cryptographic signature check (NEVER allow test_signature outside unit test runtime)
      const isUnitTestRuntime = !isProductionEnvironment() && process.env.NODE_ENV === 'test';
      let authoritativeAmountInr = Number(amount);

      if (isLiveRazorpayConfigured()) {
        const isValid = verifyRazorpayPaymentSignature(order_id, payment_id, signature);
        if (!isValid) {
          return NextResponse.json(
            { success: false, error: 'Invalid or forged Razorpay payment signature' },
            { status: 400 }
          );
        }
        // Fetch authoritative order/amount/currency/status directly from Razorpay API
        const gatewayPay = await fetchAuthoritativeRazorpayPayment(payment_id);
        if (gatewayPay.order_id && gatewayPay.order_id !== order_id) {
          return NextResponse.json(
            { success: false, error: 'Order mismatch detected during gateway verification.' },
            { status: 400 }
          );
        }
        if (!['captured', 'authorized'].includes(gatewayPay.status.toLowerCase())) {
          return NextResponse.json(
            { success: false, error: `Gateway payment not settled (status: ${gatewayPay.status}).` },
            { status: 400 }
          );
        }
        if (gatewayPay.currency !== 'INR') {
          return NextResponse.json(
            { success: false, error: `Unsupported gateway currency: ${gatewayPay.currency}` },
            { status: 400 }
          );
        }
        authoritativeAmountInr = gatewayPay.amount_paise / 100;
      } else if (!isUnitTestRuntime) {
        return NextResponse.json(
          { success: false, error: 'Payment gateway configuration missing; live verification unavailable.' },
          { status: 503 }
        );
      } else {
        if (signature && signature !== 'test_signature') {
          const isValid = verifyRazorpayPaymentSignature(order_id, payment_id, signature);
          if (!isValid && !String(signature).startsWith('test_')) {
            return NextResponse.json(
              { success: false, error: 'Invalid test signature' },
              { status: 400 }
            );
          }
        }
      }

      // Validate against server-registered order if order was created via /api/payments/create-order
      const serverOrder = getServerGatewayOrder(order_id);
      if (serverOrder) {
        if (
          serverOrder.student_id !== student_id ||
          serverOrder.fee_account_id !== fee_account_id ||
          serverOrder.tenant_id !== tenantId(user)
        ) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: Payment order ownership or fee account mismatch.' },
            { status: 403 }
          );
        }
        if (currency && String(currency).toUpperCase() !== serverOrder.currency) {
          return NextResponse.json(
            { success: false, error: 'Payment currency mismatch against server order.' },
            { status: 400 }
          );
        }
        const submittedPaise = Math.round(authoritativeAmountInr * 100);
        if (submittedPaise !== serverOrder.amount_paise) {
          return NextResponse.json(
            { success: false, error: 'Payment amount does not match server-created gateway order.' },
            { status: 400 }
          );
        }
        authoritativeAmountInr = serverOrder.amount_inr;
      }

      if (!Number.isFinite(authoritativeAmountInr) || authoritativeAmountInr <= 0) {
        return NextResponse.json(
          { success: false, error: 'Authoritative payment amount must be positive.' },
          { status: 400 }
        );
      }

      // 4. Idempotency Check
      const existing = store.payments.find(
        (p) =>
          p.transaction_reference === payment_id ||
          p.gateway_payment_id === payment_id
      );

      if (existing) {
        const receipt = store.receipts.find((r) => r.payment_id === existing.id);
        const currentFeeAccount = store.feeAccounts.find((f) => f.id === existing.fee_account_id);
        return NextResponse.json({
          success: true,
          alreadyProcessed: true,
          payment: existing,
          receipt,
          feeAccount: currentFeeAccount,
        });
      }

      // 5. Record atomic payment and update ledger
      const result = await recordPaymentAtomic(
        {
          student_id,
          course_id,
          fee_account_id,
          installment_id,
          amount: authoritativeAmountInr,
          payment_date: new Date().toISOString().split('T')[0],
          payment_mode: 'Payment Gateway',
          transaction_reference: payment_id,
          gateway_order_id: order_id,
          gateway_payment_id: payment_id,
          gateway_signature: signature,
          gateway_name: 'Razorpay',
          status: 'Success',
          notes: `Online checkout verified. Order ID: ${order_id}`,
        },
        user.id
      );

      store.reconcileDualLedgers();
      if (!isLiveSupabaseEnabled()) {
        store.persistSync();
      }

      // 6. Record forensic audit log
      await recordAuditLog({
        user_id: user.id,
        user_name: user.full_name,
        user_role: user.role,
        action: 'PAYMENT_GATEWAY_VERIFIED',
        module: 'FINANCE',
        record_id: result.payment.id,
        new_value: {
          amount: authoritativeAmountInr,
          gateway_payment_id: payment_id,
          receipt_id: result.receipt.id,
          student_id,
        },
      });

      // 7. Dispatch multi-channel notification
      const pdfUrl = `${process.env.NEXT_PUBLIC_APP_URL || 'https://lms.next-generpsolutions.com'}/api/receipts/${result.receipt.id}/pdf?download=true`;
      const emailHtml = buildReceiptEmailHtml({
        studentName: student?.full_name || result.receipt.student_name,
        receiptNumber: result.receipt.receipt_number,
        amount: result.receipt.payment_amount,
        remainingBalance: result.receipt.remaining_balance,
        courseName: result.receipt.course_name,
        pdfUrl,
      });

      dispatchMultiChannelNotification({
        userId: student?.user_id || student_id,
        recipientName: student?.full_name || result.receipt.student_name,
        recipientEmail: student?.email,
        recipientPhone: student?.phone,
        title: `Payment Receipt: ${result.receipt.receipt_number}`,
        message: `Payment of ₹${result.receipt.payment_amount.toLocaleString('en-IN')} received. Remaining balance: ₹${result.receipt.remaining_balance.toLocaleString('en-IN')}.`,
        category: 'payment',
        type: 'success',
        channels: ['in_app', 'email', 'whatsapp'],
        actionUrl: `/accounts/receipts/${result.receipt.id}`,
        metadata: { htmlTemplate: emailHtml, pdfUrl },
      }).catch((notifErr) => console.warn('Payment notification dispatch error:', notifErr));

      return NextResponse.json({
        success: true,
        payment: result.payment,
        receipt: result.receipt,
        feeAccount: result.updatedFeeAccount,
      });
    }, false);
  } catch (err: any) {
    console.error('Payment verification API error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Payment verification failed' },
      { status: 500 }
    );
  }
}
