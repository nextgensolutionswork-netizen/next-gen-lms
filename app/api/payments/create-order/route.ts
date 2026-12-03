import { NextResponse, type NextRequest } from 'next/server';
import {
  createGatewayOrder,
  registerServerGatewayOrder,
} from '@/lib/services/payment-gateway-service';
import { checkRateLimit, validateCsrfOrigin, getClientIp } from '@/lib/security/rate-limiter';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';

export async function POST(request: NextRequest) {
  try {
    // 1. Validate CSRF Origin
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request origin or CSRF verification failed' },
        { status: 403 }
      );
    }

    // 2. Require authenticated session & authorized role
    const auth = await authenticateApiRequest(request, {
      allowedRoles: ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead', 'student'],
    });
    if (auth.errorResponse) return auth.errorResponse;
    const actor = auth.user;

    // 3. Sliding window rate limiting per user/IP
    const clientIp = getClientIp(request);
    const rateCheck = checkRateLimit(`payment-order:${actor.id}:${clientIp}`, 15, 60);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'Rate limit exceeded for payment creation. Please try again later.',
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateCheck.resetSeconds),
            'X-RateLimit-Limit': '15',
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset': String(rateCheck.resetSeconds),
          },
        }
      );
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid JSON request payload' }, { status: 400 });
    }
    const {
      amount,
      currency,
      student_id,
      course_id,
      fee_account_id,
      student_name,
      student_email,
      notes,
    } = body;

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return NextResponse.json(
        { success: false, error: 'Payment amount must be greater than zero' },
        { status: 400 }
      );
    }

    if (!student_id || !course_id || !fee_account_id) {
      return NextResponse.json(
        { success: false, error: 'Missing required student or fee account identifiers' },
        { status: 400 }
      );
    }

    // 4. Authoritative student & fee account lookup + ownership / tenant / institute boundary check
    let student: any;
    let feeAccount: any;

    if (isLiveSupabaseEnabled()) {
      await paymentTransaction(actor, () => {
        student = (store.students || []).find((s) => s.id === student_id);
        feeAccount = (store.feeAccounts || []).find((f) => f.id === fee_account_id);
      }, true);
      if (!student || !feeAccount) {
        const db = createAdminClient();
        const [stuRes, faRes] = await Promise.all([
          db.from('students').select('*').eq('id', student_id).maybeSingle(),
          db.from('student_fee_accounts').select('*').eq('id', fee_account_id).maybeSingle(),
        ]);
        student = student || stuRes.data;
        feeAccount = feeAccount || faRes.data;
      }
    } else {
      store.hydrateFromDisk();
      student = (store.students || []).find((s) => s.id === student_id);
      feeAccount = (store.feeAccounts || []).find((f) => f.id === fee_account_id);
    }

    if (!student || !feeAccount || (feeAccount.student_id && feeAccount.student_id !== student.id)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden or invalid student fee account reference.' },
        { status: 403 }
      );
    }

    if (actor.role === 'student') {
      const isOwner = student.user_id === actor.id || student.id === actor.id;
      if (!isOwner) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Students may only create payment orders for their own account.' },
          { status: 403 }
        );
      }
    } else if (!canAccessInstituteRecord(actor, { tenant_id: tenantId(feeAccount) || tenantId(student), institute_id: feeAccount.institute_id || student.institute_id })) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Cross-tenant or cross-institute payment order creation denied.' },
        { status: 403 }
      );
    }

    // Prevent ordering above payable due (allow explicit SAP addon fixed fee of Rs. 1,000 if categorized)
    const outstanding = Number(feeAccount.outstanding_amount ?? feeAccount.outstanding_balance ?? 0);
    const isServerAddon = notes?.payment_category === 'SERVER_FEE' || notes?.payment_category === 'REJOINING_FEE';
    if (!isServerAddon && outstanding > 0 && numericAmount > outstanding) {
      return NextResponse.json(
        { success: false, error: `Requested payment amount exceeds remaining fee balance (${outstanding}).` },
        { status: 400 }
      );
    }
    if (isServerAddon && numericAmount !== 1000) {
      return NextResponse.json(
        { success: false, error: 'Server / Rejoining fee amount must be exactly INR 1,000.' },
        { status: 400 }
      );
    }

    const orderCurrency = String(currency || 'INR').toUpperCase();
    const order = await createGatewayOrder({
      amount: numericAmount,
      currency: orderCurrency,
      student_id,
      course_id,
      fee_account_id,
      student_name: student.full_name || student_name,
      student_email: student.email || student_email,
      notes,
    });

    registerServerGatewayOrder({
      order_id: order.order_id,
      amount_paise: order.amount,
      amount_inr: numericAmount,
      currency: order.currency,
      student_id,
      course_id,
      fee_account_id,
      tenant_id: tenantId(student),
      institute_id: feeAccount.institute_id || student.institute_id || null,
      gateway: order.gateway,
      created_at: Date.now(),
    });

    return NextResponse.json({
      success: true,
      order,
    });
  } catch (err: any) {
    console.error('Create payment order error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create payment order' },
      { status: 500 }
    );
  }
}
