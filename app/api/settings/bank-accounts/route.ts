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

const BANK_ACCOUNT_VIEW_ROLES = ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead'];
const BANK_ACCOUNT_ADMIN_ROLES = ['super_admin', 'admin'];
const FULL_ACCOUNT_NUMBER_ROLES = new Set(['super_admin', 'admin', 'accountant']);
const BANK_PRESET_COLUMNS =
  'id, account_holder_name, bank_name, account_number, branch, account_type, upi_id, is_primary, is_active, is_verified, verification_status, is_archived, archived_at, verified_at, verified_by, created_at, updated_at';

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

      return NextResponse.json({
        success: true,
        total: scoped.length,
        accounts: scoped,
      });
    }

    // Isolated non-live / synthetic test mode
    store.hydrateFromDisk();
    const accounts = getAuthorizedBankAccounts(authUser.role, {
      includePending,
      includeArchived,
    }).map((row: any) => sanitizeBankAccountResponse(row, authUser.role));

    return NextResponse.json({
      success: true,
      total: accounts.length,
      accounts,
    });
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

    const body = await req.json().catch(() => ({}));
    const action = body.action || 'import_reference_accounts';

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const now = new Date().toISOString();

      if (action === 'import_reference_accounts') {
        return NextResponse.json(
          {
            success: false,
            error:
              'Bulk import from hardcoded reference presets is disabled in live Supabase mode. Manage accounts directly in public.bank_account_presets.',
          },
          { status: 409 }
        );
      }

      if (action === 'verify_all') {
        const { data, error } = await db
          .from('bank_account_presets')
          .update({
            is_verified: true,
            is_active: true,
            verification_status: 'verified',
            verified_at: now,
            verified_by: authUser.id,
            updated_at: now,
          })
          .eq('verification_status', 'pending')
          .eq('is_archived', false)
          .select('id');
        if (error) {
          return NextResponse.json(
            { success: false, error: `Failed to verify pending bank accounts: ${error.message}` },
            { status: 500 }
          );
        }
        const verifiedCount = (data || []).length;
        return NextResponse.json({
          success: true,
          message: `All ${verifiedCount} pending bank account presets verified and activated.`,
          verifiedCount,
        });
      }

      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400 });
      }

      let patch: Record<string, any> | null = null;
      if (action === 'verify') {
        patch = {
          is_verified: true,
          is_active: true,
          verification_status: 'verified',
          verified_at: now,
          verified_by: authUser.id,
          updated_at: now,
        };
      } else if (action === 'set_pending') {
        patch = {
          is_verified: false,
          verification_status: 'pending',
          updated_at: now,
        };
      } else if (action === 'archive') {
        patch = {
          is_archived: true,
          is_active: false,
          verification_status: 'archived',
          archived_at: now,
          updated_at: now,
        };
      } else {
        return NextResponse.json(
          { success: false, error: `Unsupported action: "${action}"` },
          { status: 400 }
        );
      }

      const { data: updated, error } = await db
        .from('bank_account_presets')
        .update(patch)
        .eq('id', body.account_id)
        .select(BANK_PRESET_COLUMNS)
        .single();

      if (error) {
        return NextResponse.json(
          { success: false, error: `Failed to update bank account preset: ${error.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: `Bank account preset "${updated.account_holder_name}" updated.`,
        account: updated,
      });
    }

    // Isolated non-live / synthetic test mode
    store.hydrateFromDisk();

    if (action === 'import_reference_accounts') {
      const defaultStatus = body.default_status === 'pending' ? 'pending' : 'verified';
      const result = bankAccountService.importReferenceBankAccounts({
        defaultStatus,
        actorUserId: authUser.id,
        actorUserName: authUser.full_name,
        actorRole: authUser.role,
      });

      return NextResponse.json({
        success: true,
        message: `Successfully imported ${result.imported} accounts, updated ${result.updated}, archived ${result.archived}.`,
        result,
      });
    }

    if (action === 'verify') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400 });
      }
      const account = bankAccountService.verifyBankAccount(
        body.account_id,
        authUser.id,
        authUser.full_name
      );
      return NextResponse.json({
        success: true,
        message: `Bank account preset "${account.account_holder_name}" verified and activated.`,
        account,
      });
    }

    if (action === 'verify_all') {
      const verifiedCount = bankAccountService.verifyAllBankAccounts(
        authUser.id,
        authUser.full_name
      );
      return NextResponse.json({
        success: true,
        message: `All ${verifiedCount} pending bank account presets verified and activated.`,
        verifiedCount,
      });
    }

    if (action === 'set_pending') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400 });
      }
      const account = bankAccountService.setAccountPending(
        body.account_id,
        authUser.id,
        authUser.full_name
      );
      return NextResponse.json({
        success: true,
        message: `Bank account preset "${account.account_holder_name}" set to pending verification.`,
        account,
      });
    }

    if (action === 'archive') {
      if (!body.account_id) {
        return NextResponse.json({ success: false, error: 'account_id is required.' }, { status: 400 });
      }
      const account = bankAccountService.archiveBankAccount(
        body.account_id,
        authUser.id,
        authUser.full_name
      );
      return NextResponse.json({
        success: true,
        message: `Bank account preset "${account.account_holder_name}" archived.`,
        account,
      });
    }

    return NextResponse.json(
      { success: false, error: `Unsupported action: "${action}"` },
      { status: 400 }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Operation failed' },
      { status: 500 }
    );
  }
}
