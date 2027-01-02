import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/services/data-store';
import { bankAccountService } from '@/lib/services/bank-account-service';
import type { AuthorizedBankAccount } from '@/types';

describe('MST-009 — Bank Registry Reconstruction Preserves Custom Active Records', () => {
  const customActive: AuthorizedBankAccount = {
    id: 'custom-active-mst009',
    account_holder_name: 'Synthetic Custom Active Org',
    bank_name: 'Synthetic Test Bank',
    account_number: '9999888877776666',
    branch: 'Test Branch',
    account_type: 'Current',
    upi_id: 'custom.active@testbank',
    is_primary: false,
    is_active: true,
    is_verified: true,
    verification_status: 'verified',
    is_archived: false,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  const customPending: AuthorizedBankAccount = {
    id: 'custom-pending-mst009',
    account_holder_name: 'Synthetic Pending Org',
    bank_name: 'Synthetic Test Bank',
    account_number: '9999000011110000',
    branch: 'Pending Branch',
    account_type: 'Savings',
    upi_id: 'custom.pending@testbank',
    is_primary: false,
    is_active: false,
    is_verified: false,
    verification_status: 'pending',
    is_archived: false,
    created_at: '2026-12-02T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
  };

  const customArchived: AuthorizedBankAccount = {
    id: 'custom-archived-mst009',
    account_holder_name: 'Synthetic Archived Org',
    bank_name: 'Synthetic Test Bank',
    account_number: '8888000011110000',
    branch: 'Old Branch',
    account_type: 'Current',
    upi_id: '',
    is_primary: false,
    is_active: false,
    is_verified: false,
    verification_status: 'archived',
    is_archived: true,
    archived_at: '2026-11-01T00:00:00.000Z',
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
  };

  beforeEach(() => {
    store.settings = {
      ...(store.settings || ({ id: 'sys-01' } as any)),
      authorized_bank_accounts: [
        { ...customActive },
        { ...customPending },
        { ...customArchived },
      ],
    } as any;
  });

  it('preserves custom active, pending, and archived accounts during importReferenceBankAccounts()', () => {
    const res = bankAccountService.importReferenceBankAccounts({
      defaultStatus: 'verified',
      actorUserId: 'usr-sa-mst009',
      actorUserName: 'Test SA',
      actorRole: 'super_admin',
    });

    const accounts = store.settings?.authorized_bank_accounts || [];
    const byId = new Map(accounts.map((a) => [a.id, a]));

    expect(res.accounts.length).toBeGreaterThan(0);
    expect(byId.has(customActive.id)).toBe(true);
    expect(byId.get(customActive.id)?.is_active).toBe(true);
    expect(byId.get(customActive.id)?.is_verified).toBe(true);
    expect(byId.get(customActive.id)?.account_number).toBe(customActive.account_number);

    expect(byId.has(customPending.id)).toBe(true);
    expect(byId.get(customPending.id)?.verification_status).toBe('pending');

    expect(byId.has(customArchived.id)).toBe(true);
    expect(byId.get(customArchived.id)?.is_archived).toBe(true);
  });

  it('is idempotent on repeated reconstruction runs without duplicating custom or reference accounts', () => {
    bankAccountService.importReferenceBankAccounts({ defaultStatus: 'verified' });
    const countAfterFirst = (store.settings?.authorized_bank_accounts || []).length;

    bankAccountService.importReferenceBankAccounts({ defaultStatus: 'verified' });
    const afterSecond = store.settings?.authorized_bank_accounts || [];

    expect(afterSecond.length).toBe(countAfterFirst);
    expect(afterSecond.filter((a) => a.id === customActive.id)).toHaveLength(1);
    expect(afterSecond.filter((a) => a.id === customPending.id)).toHaveLength(1);
    expect(afterSecond.filter((a) => a.id === customArchived.id)).toBeDefined();
    expect(afterSecond.filter((a) => a.id === customArchived.id)).toHaveLength(1);
  });
});
