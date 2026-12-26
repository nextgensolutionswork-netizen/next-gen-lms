import { describe, it, expect, beforeEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import { persistentStorage } from '@/lib/services/persistent-storage-adapter';
import {
  createHoliday,
  updateHoliday,
  deleteHoliday,
  listHolidays,
} from '@/lib/services/holiday-service';
import type { UserProfile } from '@/types';

describe('Holiday Calendar Disk Save Persistence Fix', () => {
  const superAdmin: UserProfile = {
    id: 'usr-hol-sa',
    email: 'dilip.palukuri@gmail.com',
    full_name: 'Dilip Palukuri',
    role: 'super_admin',
    is_active: true,
    tenant_id: 'default',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  beforeEach(() => {
    store.holidays = [];
    store.persistSync();
  });

  it('persists created, updated, and deleted January 2027 holiday across hydrateFromDisk()', async () => {
    // 1. Create holiday
    const created = await createHoliday(superAdmin, {
      name: 'New Year 2027',
      holiday_date: '2027-01-01',
      category: 'COMPANY',
      description: 'New Year Celebration',
      institute_id: null,
    });

    // 2. Verify serialized directly to disk snapshot (NOT dropped by buildSnapshotPayload)
    const rawOnDisk = persistentStorage.loadState();
    expect(Array.isArray(rawOnDisk?.holidays)).toBe(true);
    expect(rawOnDisk?.holidays?.some((h: any) => h.id === created.id && h.name === 'New Year 2027')).toBe(true);

    // 3. Simulate server restart / HMR / fresh worker memory wipe
    store.holidays = [];
    store.hydrateFromDisk();
    const afterReload = await listHolidays(superAdmin, { year: 2027, month: 1 });
    expect(afterReload.some((h) => h.id === created.id && h.holiday_date === '2027-01-01')).toBe(true);
    // Automatic Sunday Weekly Offs for Jan 2027 still present (5 Sundays)
    const sundays = afterReload.filter((h) => h.id.startsWith('weekly-off-'));
    expect(sundays.map((s) => s.holiday_date)).toEqual([
      '2027-01-03',
      '2027-01-10',
      '2027-01-17',
      '2027-01-24',
      '2027-01-31',
    ]);

    // 4. Update persists across reload
    await updateHoliday(superAdmin, created.id, { name: 'New Year Holiday 2027' });
    store.holidays = [];
    store.hydrateFromDisk();
    const afterUpdate = await listHolidays(superAdmin, { year: 2027, month: 1 });
    expect(afterUpdate.some((h) => h.id === created.id && h.name === 'New Year Holiday 2027')).toBe(true);

    // 5. Delete persists across reload
    await deleteHoliday(superAdmin, created.id);
    store.holidays = [];
    store.hydrateFromDisk();
    const afterDelete = await listHolidays(superAdmin, { year: 2027, month: 1 });
    expect(afterDelete.some((h) => h.id === created.id)).toBe(false);
  });
});
