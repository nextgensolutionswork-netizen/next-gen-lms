import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { tenantId } from '@/lib/auth/tenant';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { store } from '@/lib/services/data-store';
import {
  createExternalSapServer,
  listExternalSapServers,
  listExternalSapServersPaginated,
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
  server_host: z.string().trim().max(200).optional(),
  instance_number: z.string().trim().max(20).optional(),
  sid: z.string().trim().max(20).optional(),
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
  provisioning_reference: z.string().trim().max(200).optional().default(''),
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
  is_renewal: z.boolean().optional(),
  renewed_from_id: z.string().trim().max(200).nullable().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...ALLOWED_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const activeTenant = tenantId(auth.user);
    const phoneQuery = req.nextUrl.searchParams.get('phone');
    if (phoneQuery) {
      const targetLast10 = phoneQuery.replace(/\D/g, '').slice(-10);
      if (targetLast10.length < 10) {
        return NextResponse.json({ success: true, match: null });
      }

      const extRecords = await listExternalSapServers(activeTenant);
      const extMatches = extRecords.filter(
        (r) => String(r.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
      );
      const extMatch = extMatches.find((r) => r.status !== 'Rejected') || extMatches[0];
      if (extMatch) {
        return NextResponse.json({
          success: true,
          match: {
            source: 'external_server',
            id: extMatch.id,
            student_name: extMatch.student_name,
            email: extMatch.email,
            phone: extMatch.phone,
            server_type: extMatch.server_type,
            system_id: extMatch.system_id,
            system_name: extMatch.system_name,
            client_number: extMatch.client_number,
            sap_user_id: extMatch.sap_user_id,
            valid_to: extMatch.valid_to,
            status: extMatch.status,
          },
        });
      }

      let matchedStudent: any = null;
      let matchedAllocation: any = null;
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const phonePattern = `%${targetLast10.slice(0, 5)}%${targetLast10.slice(5)}%`;
        const { data: studs } = await db
          .from('students')
          .select('id, full_name, email, phone, tenant_id')
          .eq('tenant_id', activeTenant)
          .ilike('phone', phonePattern)
          .limit(10);
        matchedStudent = (studs || []).find(
          (s: any) => String(s.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
        );
        if (matchedStudent) {
          const { data: allocs } = await db
            .from('sap_server_allocations')
            .select('id, system_id, system_name, client_number, sap_user_id, valid_to, status')
            .eq('student_id', matchedStudent.id)
            .order('created_at', { ascending: false })
            .limit(1);
          matchedAllocation = allocs?.[0] || null;
        } else {
          const { data: adms } = await db
            .from('admissions')
            .select('id, full_name, email, phone, tenant_id')
            .eq('tenant_id', activeTenant)
            .ilike('phone', phonePattern)
            .limit(10);
          matchedStudent = (adms || []).find(
            (a: any) => String(a.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          );
        }
      } else {
        matchedStudent =
          (store.students || []).find(
            (s) =>
              (s.tenant_id || 'default') === activeTenant &&
              String(s.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          ) ||
          (store.admissions || []).find(
            (a) =>
              (a.tenant_id || 'default') === activeTenant &&
              String(a.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          );
      }

      if (matchedStudent) {
        return NextResponse.json({
          success: true,
          match: {
            source: 'student',
            id: matchedAllocation?.id || matchedStudent.id,
            student_name: matchedStudent.full_name,
            email: matchedStudent.email || '',
            phone: matchedStudent.phone || '',
            server_type: matchedAllocation?.system_name?.toUpperCase().includes('ECC') ? 'SAP_ECC' : 'SAP_S4HANA',
            system_id: matchedAllocation?.system_id || '',
            system_name: matchedAllocation?.system_name || '',
            client_number: matchedAllocation?.client_number || '800',
            sap_user_id: matchedAllocation?.sap_user_id || '',
            valid_to: matchedAllocation?.valid_to || '',
            status: matchedAllocation?.status || 'Enrolled Student',
          },
        });
      }

      return NextResponse.json({ success: true, match: null });
    }

    const hasPaginationParams =
      req.nextUrl.searchParams.has('page') ||
      req.nextUrl.searchParams.has('limit') ||
      req.nextUrl.searchParams.has('search') ||
      req.nextUrl.searchParams.has('server_type') ||
      req.nextUrl.searchParams.has('status') ||
      req.nextUrl.searchParams.has('verification_status');

    if (hasPaginationParams && req.nextUrl.searchParams.get('all') !== 'true') {
      const result = await listExternalSapServersPaginated(activeTenant, {
        page: Number(req.nextUrl.searchParams.get('page') || 1),
        limit: Number(req.nextUrl.searchParams.get('limit') || 25),
        search: req.nextUrl.searchParams.get('search') || undefined,
        serverType: req.nextUrl.searchParams.get('server_type') || undefined,
        status: req.nextUrl.searchParams.get('status') || undefined,
        verificationStatus: req.nextUrl.searchParams.get('verification_status') || undefined,
      });
      return NextResponse.json({
        success: true,
        ...result,
      });
    }

    const records = await listExternalSapServers(activeTenant);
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
      const activeTenant = tenantId(auth.user);
    const phoneQuery = req.nextUrl.searchParams.get('phone');
    if (phoneQuery) {
      const targetLast10 = phoneQuery.replace(/\D/g, '').slice(-10);
      if (targetLast10.length < 10) {
        return NextResponse.json({ success: true, match: null });
      }

      const extRecords = await listExternalSapServers(activeTenant);
      const extMatches = extRecords.filter(
        (r) => String(r.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
      );
      const extMatch = extMatches.find((r) => r.status !== 'Rejected') || extMatches[0];
      if (extMatch) {
        return NextResponse.json({
          success: true,
          match: {
            source: 'external_server',
            id: extMatch.id,
            student_name: extMatch.student_name,
            email: extMatch.email,
            phone: extMatch.phone,
            server_type: extMatch.server_type,
            system_id: extMatch.system_id,
            system_name: extMatch.system_name,
            client_number: extMatch.client_number,
            sap_user_id: extMatch.sap_user_id,
            valid_to: extMatch.valid_to,
            status: extMatch.status,
          },
        });
      }

      let matchedStudent: any = null;
      let matchedAllocation: any = null;
      if (isLiveSupabaseEnabled()) {
        const db = createAdminClient();
        const phonePattern = `%${targetLast10.slice(0, 5)}%${targetLast10.slice(5)}%`;
        const { data: studs } = await db
          .from('students')
          .select('id, full_name, email, phone, tenant_id')
          .eq('tenant_id', activeTenant)
          .ilike('phone', phonePattern)
          .limit(10);
        matchedStudent = (studs || []).find(
          (s: any) => String(s.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
        );
        if (matchedStudent) {
          const { data: allocs } = await db
            .from('sap_server_allocations')
            .select('id, system_id, system_name, client_number, sap_user_id, valid_to, status')
            .eq('student_id', matchedStudent.id)
            .order('created_at', { ascending: false })
            .limit(1);
          matchedAllocation = allocs?.[0] || null;
        } else {
          const { data: adms } = await db
            .from('admissions')
            .select('id, full_name, email, phone, tenant_id')
            .eq('tenant_id', activeTenant)
            .ilike('phone', phonePattern)
            .limit(10);
          matchedStudent = (adms || []).find(
            (a: any) => String(a.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          );
        }
      } else {
        matchedStudent =
          (store.students || []).find(
            (s) =>
              (s.tenant_id || 'default') === activeTenant &&
              String(s.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          ) ||
          (store.admissions || []).find(
            (a) =>
              (a.tenant_id || 'default') === activeTenant &&
              String(a.phone || '').replace(/\D/g, '').slice(-10) === targetLast10
          );
      }

      if (matchedStudent) {
        return NextResponse.json({
          success: true,
          match: {
            source: 'student',
            id: matchedAllocation?.id || matchedStudent.id,
            student_name: matchedStudent.full_name,
            email: matchedStudent.email || '',
            phone: matchedStudent.phone || '',
            server_type: matchedAllocation?.system_name?.toUpperCase().includes('ECC') ? 'SAP_ECC' : 'SAP_S4HANA',
            system_id: matchedAllocation?.system_id || '',
            system_name: matchedAllocation?.system_name || '',
            client_number: matchedAllocation?.client_number || '800',
            sap_user_id: matchedAllocation?.sap_user_id || '',
            valid_to: matchedAllocation?.valid_to || '',
            status: matchedAllocation?.status || 'Enrolled Student',
          },
        });
      }

      return NextResponse.json({ success: true, match: null });
    }

    const records = await listExternalSapServers(activeTenant);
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
