import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { store } from '@/lib/services/data-store';
import { bankAccountService } from '@/lib/services/bank-account-service';
import type { AuthorizedBankAccount, UserProfile } from '@/types';

function makeUser(
  id: string,
  role: UserProfile['role'],
  opts: Partial<UserProfile> = {}
): UserProfile {
  const now = new Date().toISOString();
  return {
    id,
    email: `${id}@mst034.test`,
    full_name: `User ${id}`,
    role,
    is_active: true,
    tenant_id: 'tenant-a',
    institute_id: 'inst-alpha',
    allowed_institutes: ['inst-alpha'],
    tenant_wide_access: false,
    created_at: now,
    updated_at: now,
    ...opts,
  };
}

function makePreset(
  id: string,
  status: AuthorizedBankAccount['verification_status'],
  opts: Partial<AuthorizedBankAccount> = {}
): AuthorizedBankAccount {
  const now = new Date().toISOString();
  return {
    id,
    account_holder_name: `Holder ${id}`,
    bank_name: 'Test Bank',
    account_number: `9000000000-${id}`,
    branch: 'Main',
    account_type: 'Current',
    tenant_id: 'tenant-a',
    institute_id: 'inst-alpha',
    is_primary: false,
    is_active: status === 'verified',
    is_verified: status === 'verified',
    verification_status: status,
    is_archived: status === 'archived',
    created_at: now,
    updated_at: now,
    ...opts,
  };
}

describe('MST-034 — Incorrect Bank Lifecycle Audit Metadata (CFG-006)', () => {
  const superAdmin = makeUser('usr-sa-034', 'super_admin', { tenant_id: 'default', tenant_wide_access: true });
  const adminAlpha = makeUser('usr-adm-034', 'admin');

  let savedSettings: typeof store.settings;
  let savedAuditLogs: any[];

  beforeEach(() => {
    savedSettings = structuredClone(store.settings);
    savedAuditLogs = [...store.auditLogs];
    store.auditLogs = [];
    store.settings.authorized_bank_accounts = [
      makePreset('acc-pending', 'pending'),
      makePreset('acc-verified', 'verified'),
      makePreset('acc-rejected', 'rejected'),
      makePreset('acc-archived', 'archived'),
      makePreset('acc-foreign', 'pending', { institute_id: 'inst-beta' }),
    ];
    vi.spyOn(store, 'persistSync').mockImplementation(() => true);
  });

  afterEach(() => {
    store.settings = savedSettings;
    store.auditLogs = savedAuditLogs;
    vi.restoreAllMocks();
  });

  it('verifyBankAccount captures actual prior status before mutation and actual actor role/scope', () => {
    const updated = bankAccountService.verifyBankAccount('acc-pending', superAdmin.id, superAdmin.full_name, superAdmin);
    expect(updated.verification_status).toBe('verified');

    const audit = store.auditLogs[0];
    expect(audit.action).toBe('BANK_PRESET_VERIFIED');
    expect(audit.record_id).toBe('acc-pending');
    expect(audit.user_id).toBe(superAdmin.id);
    expect(audit.user_role).toBe('super_admin');
    expect(audit.tenant_id).toBe('tenant-a');
    expect((audit as any).institute_id).toBe('inst-alpha');
    expect(audit.old_value).toEqual({ previousStatus: 'pending' });
    expect(audit.new_value).toMatchObject({ newStatus: 'verified' });
  });

  it('verifyBankAccount preserves verified prior status when re-verifying an already verified account', () => {
    bankAccountService.verifyBankAccount('acc-verified', adminAlpha.id, adminAlpha.full_name, adminAlpha);
    expect(store.auditLogs[0].old_value).toEqual({ previousStatus: 'verified' });
    expect(store.auditLogs[0].user_role).toBe('admin');
  });

  it('setAccountPending captures actual prior status instead of hardcoded verified', () => {
    bankAccountService.setAccountPending('acc-pending', superAdmin.id, superAdmin.full_name, superAdmin);
    expect(store.auditLogs[0].action).toBe('BANK_PRESET_PENDING');
    expect(store.auditLogs[0].old_value).toEqual({ previousStatus: 'pending' });
    expect(store.auditLogs[0].user_role).toBe('super_admin');

    bankAccountService.setAccountPending('acc-verified', adminAlpha.id, adminAlpha.full_name, adminAlpha);
    expect(store.auditLogs[0].old_value).toEqual({ previousStatus: 'verified' });
    expect(store.auditLogs[0].user_role).toBe('admin');
  });

  it('archiveBankAccount captures actual prior status and state instead of hardcoded active', () => {
    bankAccountService.archiveBankAccount('acc-pending', superAdmin.id, superAdmin.full_name, superAdmin);
    expect(store.auditLogs[0].action).toBe('BANK_PRESET_ARCHIVED');
    expect(store.auditLogs[0].old_value).toEqual({ previousState: 'inactive', previousStatus: 'pending' });
    expect(store.auditLogs[0].new_value).toMatchObject({ newState: 'archived', newStatus: 'archived' });
    expect(store.auditLogs[0].user_role).toBe('super_admin');

    bankAccountService.archiveBankAccount('acc-verified', adminAlpha.id, adminAlpha.full_name, adminAlpha);
    expect(store.auditLogs[0].old_value).toEqual({ previousState: 'active', previousStatus: 'verified' });
  });

  it('verifyAllBankAccounts records independent prior statuses per authorized account and actual actor role', () => {
    const count = bankAccountService.verifyAllBankAccounts(adminAlpha.id, adminAlpha.full_name, adminAlpha);
    expect(count).toBe(2);

    const audit = store.auditLogs[0];
    expect(audit.action).toBe('ALL_BANK_PRESETS_VERIFIED');
    expect(audit.user_role).toBe('admin');
    expect(audit.tenant_id).toBe('tenant-a');
    expect((audit as any).institute_id).toBe('inst-alpha');
    expect(audit.old_value?.transitions).toEqual([
      { id: 'acc-pending', previousStatus: 'pending' },
      { id: 'acc-rejected', previousStatus: 'rejected' },
    ]);
    expect(audit.new_value?.verifiedCount).toBe(2);
    expect(store.settings.authorized_bank_accounts?.find((a) => a.id === 'acc-foreign')?.is_verified).toBe(false);
    expect(store.settings.authorized_bank_accounts?.find((a) => a.id === 'acc-archived')?.is_verified).toBe(false);
  });

  it('emits no audit event when authorization fails', () => {
    expect(() =>
      bankAccountService.verifyBankAccount('acc-foreign', adminAlpha.id, adminAlpha.full_name, adminAlpha)
    ).toThrow(/Forbidden/i);
    expect(store.auditLogs).toHaveLength(0);
  });
});
