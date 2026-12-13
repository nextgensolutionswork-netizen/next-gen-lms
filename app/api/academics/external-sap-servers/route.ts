import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import {
  createExternalSapServer,
  listExternalSapServers,
  sanitizeExternalSapServerForList,
} from '@/lib/services/external-sap-server-service';
import { validatePhoneNumber } from '@/lib/utils/phone-validation';
import { SAP_SERVER_VALIDITY_OPTIONS } from '@/lib/utils/payment-categories';
import { isValidPaymentReference, PAYMENT_REFERENCE_ERROR } from '@/lib/services/payment-entry-rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_ROLES = [
  'super_admin',
  'admin',
  'onboarding_team',
  'accountant',
  'trainer',
  'support',
] as const;

const createSchema = z.object({
  student_name: z.string().trim().min(1, 'Student name is required.'),
  country_code: z.string().trim().min(1).default('+91'),
  phone: z.string().trim().min(1, 'Mobile number is required.'),
  email: z.string().trim().email('Valid email address is required.'),
  server_type: z.enum(['SAP_ECC', 'SAP_S4HANA']),
  system_id: z.string().trim().min(1, 'SAP System is required.'),
  system_name: z.string().trim().min(1),
  client_number: z.string().trim().min(1, 'SAP Client is required.').max(10),
  sap_user_id: z.string().trim().min(2, 'SAP User ID is required.').max(60),
  sap_password: z.string().trim().min(6, 'SAP Password must be at least 6 characters.').max(100),
  activation_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid activation date.'),
  validity_months: z
    .number()
    .int()
    .refine(
      (v) => (SAP_SERVER_VALIDITY_OPTIONS as readonly number[]).includes(v),
      'Validity must be 1, 3, 6, or 12 months.'
    ),
  provisioning_reference: z.string().trim().min(3, 'Provisioning reference is required.').max(200),
  course_fee: z.number().finite().positive('Server fee must be greater than zero.'),
  discount: z.number().finite().nonnegative().default(0),
  discount_reason: z.string().trim().max(500).nullable().optional(),
  charges: z.number().finite().nonnegative().default(0),
  amount_paid: z.number().finite().positive('Payment amount must be greater than zero.'),
  payment_mode: z.enum([
    'Cash',
    'UPI',
    'Card',
    'Other',
    'Payment Gateway',
    'Credit Card',
    'Debit Card',
    'Net Banking',
    'Bank Transfer',
    'Cheque',
  ]),
  transaction_reference: z.string().trim().max(200).nullable().optional(),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid payment date.'),
  payment_proof_url: z.string().trim().max(4096).nullable().optional(),
  payment_notes: z.string().trim().max(2000).nullable().optional(),
  our_bank_profile_id: z.string().trim().max(200).nullable().optional(),
  our_bank_name: z.string().trim().max(200).nullable().optional(),
  our_bank_account_name: z.string().trim().max(200).nullable().optional(),
  our_bank_account_id: z.string().trim().max(200).nullable().optional(),
  our_upi_details: z.string().trim().max(200).nullable().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const records = await listExternalSapServers(tenantId(auth.user));
    return NextResponse.json({
      success: true,
      records: records.map(sanitizeExternalSapServerForList),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load external SAP server records.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'onboarding_team'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const raw = await req.json();
    const input = createSchema.parse(raw);

    const phoneCheck = validatePhoneNumber(input.country_code, input.phone, 'Mobile number');
    if (!phoneCheck.isValid) {
      return NextResponse.json(
        { success: false, error: phoneCheck.error || 'Invalid mobile number.' },
        { status: 400 }
      );
    }

    if (input.discount > 0 && (!input.discount_reason || !input.discount_reason.trim())) {
      return NextResponse.json(
        { success: false, error: 'Discount reason is required when a discount is applied.' },
        { status: 400 }
      );
    }

    if (input.payment_mode !== 'Cash') {
      if (!isValidPaymentReference(input.transaction_reference)) {
        return NextResponse.json({ success: false, error: PAYMENT_REFERENCE_ERROR }, { status: 400 });
      }
      if (!input.our_bank_account_id && !input.our_bank_name) {
        return NextResponse.json(
          { success: false, error: 'Receiving bank account is required for non-cash payments.' },
          { status: 400 }
        );
      }
      if (!input.payment_proof_url || !input.payment_proof_url.trim()) {
        return NextResponse.json(
          { success: false, error: 'Payment proof screenshot is mandatory for non-cash payments.' },
          { status: 400 }
        );
      }
    }

    const record = await createExternalSapServer(
      {
        ...input,
        phone: phoneCheck.normalized || input.phone,
      },
      auth.user
    );

    return NextResponse.json({
      success: true,
      record: sanitizeExternalSapServerForList(record),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save external SAP server record.' },
      { status: err?.name === 'ZodError' ? 400 : 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'onboarding_team', 'trainer', 'support'],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const body = await req.json();
    if (body?.action === 'reveal_credentials' && body?.recordId) {
      const records = await listExternalSapServers(tenantId(auth.user));
      const found = records.find((r) => r.id === body.recordId);
      if (!found) {
        return NextResponse.json({ success: false, error: 'Record not found.' }, { status: 404 });
      }
      return NextResponse.json({
        success: true,
        credentials: {
          sap_user_id: found.sap_user_id,
          sap_password: found.sap_password,
        },
      });
    }

    return NextResponse.json({ success: false, error: 'Unsupported action.' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Request failed.' },
      { status: 500 }
    );
  }
}
