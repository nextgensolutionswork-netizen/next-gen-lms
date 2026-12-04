import { store } from '@/lib/services/data-store';
import { normalizeRequestedInstituteId } from '@/lib/auth/tenant';
import { BANK_DETAILS_REQUIRED_ERROR } from '@/lib/services/payment-entry-rules';
import { AuthorizedBankAccount } from '@/types';
import {
  PRIVILEGED_FINANCIAL_ROLES,
  REFERENCE_20_BANK_ACCOUNTS,
  isObsoleteBankPreset,
  formatBankAccountPresetLabel,
  maskSensitiveAccountNumber,
  buildDefaultReferenceBankAccounts,
  ReferenceBankAccountConfig,
} from '@/lib/constants/bank-accounts';

export {
  PRIVILEGED_FINANCIAL_ROLES,
  REFERENCE_20_BANK_ACCOUNTS,
  isObsoleteBankPreset,
  formatBankAccountPresetLabel,
  maskSensitiveAccountNumber,
  buildDefaultReferenceBankAccounts,
};
export type { ReferenceBankAccountConfig };

export interface BankAccountQueryOptions {
  includePending?: boolean;
  includeArchived?: boolean;
  instituteId?: string | null;
  tenantId?: string | null;
}

/**
 * Checks whether an authorized bank account from Settings is permitted for the given institute.
 * Accounts with explicit `allowed_institutes` or `institute_id` are restricted strictly to matching
 * institutes (canonicalized via `normalizeRequestedInstituteId`); tenant-wide accounts without
 * explicit institute binding remain eligible across institutes within the same tenant.
 */
export function isBankAccountAuthorizedForInstitute(
  account: Pick<AuthorizedBankAccount, 'institute_id' | 'allowed_institutes'>,
  targetInstituteId?: string | null
): boolean {
  const allowedList = Array.isArray(account.allowed_institutes)
    ? account.allowed_institutes
        .map((id) => normalizeRequestedInstituteId(id) || String(id || '').trim().toLowerCase())
        .filter(Boolean)
    : [];
  const boundInst = account.institute_id
    ? normalizeRequestedInstituteId(account.institute_id) || account.institute_id.trim().toLowerCase()
    : null;

  if (allowedList.length === 0 && !boundInst) {
    return true;
  }

  const normalizedTarget = targetInstituteId
    ? normalizeRequestedInstituteId(targetInstituteId) || targetInstituteId.trim().toLowerCase()
    : null;
  if (!normalizedTarget) {
    return false;
  }

  if (allowedList.length > 0) {
    return allowedList.includes(normalizedTarget);
  }
  return boundInst === normalizedTarget;
}

/**
 * Returns authorized bank accounts from Settings (without hardcoded bypass when Settings defines
 * an `authorized_bank_accounts` array). Filters active, verified, non-archived, tenant-matching,
 * and institute-authorized accounts, masking full account numbers for non-privileged roles.
 */
export function getAuthorizedBankAccounts(
  role?: string,
  options?: BankAccountQueryOptions
): AuthorizedBankAccount[] {
  const configured = store.settings?.authorized_bank_accounts;
  const accounts: AuthorizedBankAccount[] = Array.isArray(configured)
    ? configured
    : buildDefaultReferenceBankAccounts();

  const isPrivileged = role ? PRIVILEGED_FINANCIAL_ROLES.includes(role) : false;
  const isAdmin = role === 'super_admin' || role === 'admin';
  const includePending = options?.includePending ?? false;
  const includeArchived = options?.includeArchived ?? false;
  const targetTenant = options?.tenantId ? options.tenantId.trim() : null;
  const targetInstituteId = options?.instituteId ? options.instituteId.trim() : null;

  // Filter accounts
  const filtered = accounts.filter((acc) => {
    if (isObsoleteBankPreset(acc) && !includeArchived) {
      return false;
    }
    if (acc.is_archived && !includeArchived) {
      return false;
    }
    if (targetTenant && (acc.tenant_id || 'default') !== targetTenant) {
      return false;
    }
    if (targetInstituteId && !isBankAccountAuthorizedForInstitute(acc, targetInstituteId)) {
      return false;
    }

    if (isAdmin && includePending) {
      return true;
    }

    const isPending =
      acc.is_verified === false ||
      (typeof acc.verification_status === 'string' && acc.verification_status !== 'verified') ||
      acc.is_archived === true;
    const isActive = acc.is_active ?? true;
    return !isPending && isActive;
  });

  return filtered.map((acc) => {
    if (isPrivileged) {
      return { ...acc };
    }
    return {
      ...acc,
      account_number: maskSensitiveAccountNumber(acc.account_number),
    };
  });
}

/**
 * Finds an authorized bank account matching a holder name, ID, or search query.
 */
export function findBankAccountByHolder(
  query: string,
  role?: string,
  options?: BankAccountQueryOptions
): AuthorizedBankAccount | undefined {
  if (!query || !query.trim()) return undefined;
  const q = query.trim().toLowerCase();
  const accounts = getAuthorizedBankAccounts(role, options);

  return accounts.find(
    (acc) =>
      acc.id.toLowerCase() === q ||
      acc.account_holder_name.toLowerCase() === q ||
      acc.account_holder_name.toLowerCase().includes(q) ||
      acc.bank_name.toLowerCase().includes(q) ||
      (acc.authorized_signatory && acc.authorized_signatory.toLowerCase().includes(q))
  );
}

/**
 * Resolves the authoritative institutional receiving bank account for a payment record.
 * Checks our_bank_profile_id first, then falls back to account number or holder & bank name match.
 */
export function findOriginalReceivingAccount(
  payment?: {
    our_bank_profile_id?: string;
    our_bank_account_id?: string;
    our_bank_name?: string;
    our_bank_account_name?: string;
  } | null,
  accountsList?: AuthorizedBankAccount[]
): AuthorizedBankAccount | undefined {
  if (!payment) return undefined;
  const accounts = accountsList || getAuthorizedBankAccounts(undefined, { includePending: true, includeArchived: true });

  // 1. Authoritative match by unique bank account profile ID
  if (payment.our_bank_profile_id && payment.our_bank_profile_id.trim()) {
    const targetId = payment.our_bank_profile_id.trim().toLowerCase();
    const found = accounts.find((a) => a.id.toLowerCase() === targetId);
    if (found) return found;
  }

  // 2. Exact or masked account number match
  if (payment.our_bank_account_id && payment.our_bank_account_id.trim()) {
    const rawInput = payment.our_bank_account_id.trim();
    const cleanNum = rawInput.replace(/\s+/g, '');
    const found = accounts.find((a) => a.account_number.replace(/\s+/g, '') === cleanNum);
    if (found) return found;

    // Handle masked formats like '•••• •••• 9271' or 'XXXX9271'
    const digits = cleanNum.replace(/\D/g, '');
    if (digits.length >= 4) {
      const last4 = digits.slice(-4);
      // Prioritize match where holder name or bank name matches
      const matched = accounts.find((a) => {
        const aDigits = a.account_number.replace(/\D/g, '');
        if (!aDigits.endsWith(last4)) return false;
        if (payment.our_bank_account_name && a.account_holder_name.trim().toLowerCase() === payment.our_bank_account_name.trim().toLowerCase()) {
          return true;
        }
        if (payment.our_bank_name && a.bank_name.trim().toLowerCase() === payment.our_bank_name.trim().toLowerCase()) {
          return true;
        }
        return false;
      }) || accounts.find((a) => a.account_number.replace(/\D/g, '').endsWith(last4));
      if (matched) return matched;
    }
  }

  // 3. Match by bank name AND account holder name
  if (payment.our_bank_name && payment.our_bank_account_name) {
    const bName = payment.our_bank_name.trim().toLowerCase();
    const hName = payment.our_bank_account_name.trim().toLowerCase();
    const found = accounts.find(
      (a) => a.bank_name.trim().toLowerCase() === bName && a.account_holder_name.trim().toLowerCase() === hName
    );
    if (found) return found;
  }

  // 4. Match by account holder name alone (case-insensitive)
  if (payment.our_bank_account_name && payment.our_bank_account_name.trim()) {
    const hName = payment.our_bank_account_name.trim().toLowerCase();
    const found = accounts.find(
      (a) => a.account_holder_name.trim().toLowerCase() === hName
    );
    if (found) return found;
  }

  return undefined;
}

/**
 * Formats a payment's receiving bank details safely as:
 * "Account Holder Name — Bank Name — XXXX1140" (or "Cash Counter" when Cash without bank selection).
 * Never returns unmasked full bank account numbers.
 */
export function formatPaymentBankDetailsDisplay(
  payment?: {
    payment_mode?: string;
    our_bank_profile_id?: string;
    our_bank_name?: string;
    our_bank_account_name?: string;
    our_bank_account_id?: string;
    verified_bank_profile_id?: string;
    verified_our_bank_name?: string;
    verified_our_bank_account_name?: string;
    verified_our_bank_account_id?: string;
  } | null,
  accountsList?: AuthorizedBankAccount[]
): string {
  if (!payment) return '—';

  const hasVerifiedBank = Boolean(
    payment.verified_bank_profile_id ||
      payment.verified_our_bank_account_name ||
      payment.verified_our_bank_name ||
      payment.verified_our_bank_account_id
  );
  const holder = hasVerifiedBank
    ? payment.verified_our_bank_account_name
    : payment.our_bank_account_name;
  const bank = hasVerifiedBank ? payment.verified_our_bank_name : payment.our_bank_name;
  const acctId = hasVerifiedBank
    ? payment.verified_our_bank_account_id
    : payment.our_bank_account_id;
  const profileId = hasVerifiedBank
    ? payment.verified_bank_profile_id
    : payment.our_bank_profile_id;

  if (holder || bank || acctId) {
    const digits = String(acctId || '').replace(/\D/g, '');
    const masked = digits.length >= 4 ? `XXXX${digits.slice(-4)}` : acctId ? String(acctId) : '';
    const parts = [holder, bank, masked].filter((part) => Boolean(part && String(part).trim()));
    if (parts.length > 0) return parts.join(' — ');
  }

  if (profileId) {
    const matched = findOriginalReceivingAccount(
      { our_bank_profile_id: profileId },
      accountsList
    );
    if (matched) {
      return formatBankAccountPresetLabel(matched);
    }
  }

  if (payment.payment_mode === 'Cash') {
    return 'Cash Counter';
  }
  return '—';
}

/**
 * Validates and resolves an authorized receiving bank account from Settings for a payment.
 * Enforces active status, verification status, non-archived status, tenant isolation, and
 * student institute authorization.
 */
export function resolveValidatedReceivingBankAccount(params: {
  paymentMode?: string | null;
  our_bank_profile_id?: string | null;
  our_bank_name?: string | null;
  our_bank_account_name?: string | null;
  our_bank_account_id?: string | null;
  our_upi_details?: string | null;
  studentInstituteId?: string | null;
  tenantId?: string | null;
  actorAllowedInstitutes?: string[] | null;
  requireSelection?: boolean;
}): {
  our_bank_profile_id?: string;
  our_bank_name?: string;
  our_bank_account_name?: string;
  our_bank_account_id?: string;
  our_upi_details?: string;
} | null {
  const {
    paymentMode,
    our_bank_profile_id,
    our_bank_name,
    our_bank_account_name,
    our_bank_account_id,
    our_upi_details,
    studentInstituteId,
    tenantId,
    actorAllowedInstitutes,
    requireSelection = false,
  } = params;

  const trimmedId = typeof our_bank_profile_id === 'string' ? our_bank_profile_id.trim() : undefined;
  const hasAnyRawBankInput = Boolean(
    our_bank_name?.trim() || our_bank_account_name?.trim() || our_bank_account_id?.trim()
  );
  const isMandatoryMode = Boolean(
    paymentMode && ['UPI', 'Bank Transfer', 'Cheque'].includes(paymentMode)
  );

  if (
    trimmedId === 'custom' ||
    (isMandatoryMode && (trimmedId === '' || (requireSelection && !trimmedId) || (hasAnyRawBankInput && !trimmedId)))
  ) {
    throw new Error(BANK_DETAILS_REQUIRED_ERROR);
  }

  if (!trimmedId) {
    return null;
  }

  const configured = store.settings?.authorized_bank_accounts;
  const allAccounts: AuthorizedBankAccount[] = Array.isArray(configured)
    ? configured
    : buildDefaultReferenceBankAccounts();

  const matched = allAccounts.find((a) => a.id === trimmedId);
  if (!matched) {
    throw new Error(
      'The selected receiving bank account is invalid or unavailable. Please select a valid account.'
    );
  }

  const isInactiveOrUnverified =
    isObsoleteBankPreset(matched) ||
    matched.is_archived === true ||
    matched.is_active === false ||
    matched.is_verified === false ||
    (typeof matched.verification_status === 'string' && matched.verification_status !== 'verified');
  if (isInactiveOrUnverified) {
    throw new Error(
      'Forbidden: The selected receiving bank account is inactive or not verified for collections.'
    );
  }

  const targetTenant = (tenantId || 'default').trim();
  if ((matched.tenant_id || 'default') !== targetTenant) {
    throw new Error('Forbidden: Cross-tenant receiving bank account is not permitted.');
  }

  if (studentInstituteId && !isBankAccountAuthorizedForInstitute(matched, studentInstituteId)) {
    throw new Error(
      "Forbidden: Selected receiving bank account is not authorized for the student's institute."
    );
  }

  if (
    Array.isArray(actorAllowedInstitutes) &&
    actorAllowedInstitutes.length > 0 &&
    !actorAllowedInstitutes.some((inst) => isBankAccountAuthorizedForInstitute(matched, inst))
  ) {
    throw new Error(
      'Forbidden: You do not have permission to collect into the selected receiving bank account.'
    );
  }

  return {
    our_bank_profile_id: matched.id,
    our_bank_name: matched.bank_name,
    our_bank_account_name: matched.account_holder_name,
    our_bank_account_id: matched.account_number,
    our_upi_details: matched.upi_id || our_upi_details || undefined,
  };
}

/**
 * Masks sensitive receiving bank account numbers on records returned to non-privileged roles.
 */
export function maskBankAccountFieldsForRole<T extends Record<string, any>>(
  record: T,
  actorRole?: string | null
): T {
  if (!record || (actorRole && PRIVILEGED_FINANCIAL_ROLES.includes(actorRole))) {
    return record;
  }
  const copy: Record<string, any> = { ...record };
  if (copy.our_bank_account_id) {
    copy.our_bank_account_id = maskSensitiveAccountNumber(copy.our_bank_account_id);
  }
  if (copy.verified_our_bank_account_id) {
    copy.verified_our_bank_account_id = maskSensitiveAccountNumber(
      copy.verified_our_bank_account_id
    );
  }
  return copy as T;
}
