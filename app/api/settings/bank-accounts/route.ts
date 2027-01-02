import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { bankAccountService } from '@/lib/services/bank-account-service';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { canActorAccessInstitute } from '@/lib/auth/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const BANK_ACCOUNT_VIEW_ROLES = ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'];
const BANK_ACCOUNT_ADMIN_ROLES = ['super_admin', 'admin'];
const FULL_ACCOUNT_NUMBER_ROLES = new Set(['super_admin', 'admin', 'accountant']);
const BANK_PRESET_COLUMNS =
  'id, account_holder_name, bank_name, account_number, branch, account_type, upi_id, institute_id, is_primary, is_active, is_verified, verification_status, is_archived, archived_at, verified_at, verified_by, created_at, updated_at';

function maskAccountNumber(value?: string | null): string {
  const digits = String(value || '').replace(/\s+/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function sanitizeBankAccountResponse(acc: any, role: string) {
  if (FULL_ACCOUNT_NUMBER_ROLES.has(role)) return acc;
  return {
    ...acc,
    account_number: maskAccountNumber(acc.account_number),
    account_number_masked: true,
  };
}

export async function GET(req: NextRequest) {
  try {
    // MST-001: Authenticate and authorize BEFORE any disk hydration or database read
    const authUser = await getAuthenticatedUserFromRequest(req);
    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Authentication required to view bank account presets.' },
        { status: 401 }
      );
    }

    if (!BANK_ACCOUNT_VIEW_ROLES.includes(authUser.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Insufficient privileges to view bank account presets.' },
        { status: 403 }
      );
    }

    const url = new URL(req.url);
    const includePendingParam =
      url.searchParams.get('include_pending') === 'true' || url.searchParams.get('pending') === 'true';
    const includeArchivedParam = url.searchParams.get('include_archived') === 'true';

    const isAdmin = BANK_ACCOUNT_ADMIN_ROLES.includes(authUser.role);
    const includePending = isAdmin && includePendingParam;
    const includeArchived = isAdmin && includeArchivedParam;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      let query = db
        .from('bank_account_presets')
        .select(BANK_PRESET_COLUMNS)
        .order('is_primary', { ascending: false })
        .order('id', { ascending: true });

      if (!includeArchived) {
        query = query.eq('is_archived', false);
      }
      if (!includePending) {
        query = query.eq('is_verified', true).eq('is_active', true);
      }

      const { data, error } = await query;
      if (error) {
        return NextResponse.json(
          { success: false, error: `Failed to retrieve authoritative bank accounts: ${error.message}` },
          { status: 500 }
        );
      }

      const scoped = (data || [])
        .filter((row: any) => {
          if (authUser.role === 'super_admin' || !row.institute_id) return true;
          return canActorAccessInstitute(authUser, row.institute_id);
        })
        .map((row: any) => sanitizeBankAccountResponse(row, authUser.role));

      return NextResponse.json(
        {
          success: true,
          total: scoped.length,
          accounts: scoped,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // Isolated non-live / synthetic test mode
    store.hydrateFromDisk();
    const accounts = getAuthorizedBankAccounts(authUser.role, {
      includePending,
      includeArchived,
    })
      .filter((row: any) => {
        if (authUser.role === 'super_admin' || !row.institute_id) return true;
        return canActorAccessInstitute(authUser, row.institute_id);
      })
      .map((row: any) => sanitizeBankAccountResponse(row, authUser.role));

    return NextResponse.json(
      {
        success: true,
        total: accounts.length,
        accounts,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to retrieve bank accounts' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    // MST-001: Authenticate and authorize BEFORE any disk hydration or database write
    const authUser = await getAuthenticatedUserFromRequest(req);
    if (!authUser) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Administrative authentication required.' },
        { status: 401 }
      );
    }

    if (!BANK_ACCOUNT_ADMIN_ROLES.includes(authUser.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Administrators or Super Admins can configure bank accounts.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid request payload.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const action = body.action || 'import_reference_accounts';

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();

      if (action === 'import_reference_accounts') {
        return NextResponse.json(
          {
            success: false,
            error:
              'Bulk import from hardcoded reference presets is disabled in live Supabase mode. Manage accounts directly in public.bank_account_presets.',
          },
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }

      if (!['verify', 'set_pending', 'archive', 'verify_all'].includes(action)) {
        return NextResponse.json(
          { success: false, error: `Unsupported action: "${action}"` },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      if (action !== 'verify_all' && !body.account_id) {
        return NextResponse.json(
          { success: false, error: 'account_id is required.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const headerIdemKey = (req.headers.get('idempotency-key') || '').trim();
      const bodyIdemKey = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : '';
      const idempotencyKey = headerIdemKey || bodyIdemKey || null;
      const canonicalPayload = JSON.stringify({
        action,
        account_id: action === 'verify_all' ? null : body.account_id,
        expected_status: typeof body.expected_status === 'string' ? body.expected_status : null,
      });
      const payloadHash = idempotencyKey
        ? createHash('sha256').update(canonicalPayload).digest('hex')
        : null;

      // MST-034 (CFG-006): Execute mutation, audit insert, and idempotency completion atomically.
      // No sequential non-atomic PostgREST fallback is permitted.
      const { data: rpcRes, error: rpcErr } = await db.rpc('commit_bank_preset_lifecycle_transition', {
        p_action: action,
        p_account_id: action === 'verify_all' ? null : String(body.account_id),
        p_actor_id: authUser.id,
        p_actor_email: authUser.email,
        p_actor_name: authUser.full_name || 'Administrator',
        p_actor_role: authUser.role,
        p_actor_tenant_id: authUser.tenant_id || 'default',
        p_allowed_institutes: Array.isArray(authUser.allowed_institutes) && authUser.allowed_institutes.length > 0
          ? authUser.allowed_institutes
          : authUser.institute_id
          ? [authUser.institute_id]
          : [],
        p_tenant_wide_access: Boolean(authUser.tenant_wide_access),
        p_expected_status: typeof body.expected_status === 'string' ? body.expected_status : null,
        p_idempotency_key: idempotencyKey,
        p_payload_hash: payloadHash,
      });

      if (rpcErr) {
        const msg = rpcErr.message || 'Atomic lifecycle transition failed.';
        let status = 500;
        if (msg.includes('NOT_FOUND')) status = 404;
        else if (msg.includes('FORBIDDEN')) status = 403;
        else if (msg.includes('STATUS_CONFLICT') || msg.includes('ZERO_ROW_UPDATE') || msg.includes('IDEMPOTENCY_CONFLICT')) status = 409;
        else if (msg.includes('UNSUPPORTED_ACTION') || msg.includes('ACCOUNT_ID_REQUIRED') || msg.includes('IDEMPOTENCY_HASH_REQUIRED')) status = 400;
        return NextResponse.json(
          { success: false, error: msg },
          { status, headers: NO_STORE_HEADERS }
        );
      }

      if (action === 'verify_all') {
        const verifiedCount = Number((rpcRes as any)?.verifiedCount || 0);
        return NextResponse.json(
          {
            success: true,
            replayed: Boolean((rpcRes as any)?.replayed),
            message:
              verifiedCount === 0
                ? 'No authorized pending bank account presets found.'
                : `All ${verifiedCount} pending bank account presets verified and activated.`,
            verifiedCount,
            audit_id: (rpcRes as any)?.audit_id || null,
          },
          { headers: NO_STORE_HEADERS }
        );
      }

      const updated = (rpcRes as any)?.account;
      return NextResponse.json(
        {
          success: true,
          replayed: Boolean((rpcRes as any)?.replayed),
          message: `Bank account preset "${updated?.account_holder_name || body.account_id}" updated.`,
          account: updated,
          audit_id: (rpcRes as any)?.audit_id || null,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // Isolated non-live / synthetic test mode
    store.hydrateFromDisk();

    if (action === 'import_reference_accounts') {
      if (authUser.role !== 'super_admin' && !authUser.tenant_wide_access) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: Bulk reference import requires tenant-wide administrative access.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
      const defaultStatus = body.default_status === 'pending' ? 'pending' : 'verified';
      const result = bankAccountService.importReferenceBankAccounts({
        defaultStatus,
        actorUserId: authUser.id,
        actorUserName: authUser.full_name,
        actorRole: authUser.role,
      });

      return NextResponse.json(
        {
          success: true,
          message: `Successfully imported ${result.imported} accounts, updated ${result.updated}, archived ${result.archived}.`,
          result,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (action === 'verify') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const account = bankAccountService.verifyBankAccount(
        body.account_id,
        authUser.id,
        authUser.full_name,
        authUser
      );
      return NextResponse.json(
        {
          success: true,
          message: `Bank account preset "${account.account_holder_name}" verified and activated.`,
          account,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (action === 'verify_all') {
      const verifiedCount = bankAccountService.verifyAllBankAccounts(
        authUser.id,
        authUser.full_name,
        authUser
      );
      return NextResponse.json(
        {
          success: true,
          message: `All ${verifiedCount} pending bank account presets verified and activated.`,
          verifiedCount,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (action === 'set_pending') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const account = bankAccountService.setAccountPending(
        body.account_id,
        authUser.id,
        authUser.full_name,
        authUser
      );
      return NextResponse.json(
        {
          success: true,
          message: `Bank account preset "${account.account_holder_name}" set to pending verification.`,
          account,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (action === 'archive') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400, headers: NO_STORE_HEADERS });
      }
      const account = bankAccountService.archiveBankAccount(
        body.account_id,
        authUser.id,
        authUser.full_name,
        authUser
      );
      return NextResponse.json(
        {
          success: true,
          message: `Bank account preset "${account.account_holder_name}" archived.`,
          account,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: false, error: `Unsupported action: "${action}"` },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  } catch (error: any) {
    const message = error.message || 'Operation failed';
    const status = message.startsWith('Forbidden') ? 403 : 500;
    return NextResponse.json(
      { success: false, error: message },
      { status, headers: NO_STORE_HEADERS }
    );
  }
}
