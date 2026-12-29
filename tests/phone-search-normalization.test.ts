import { describe, expect, it } from 'vitest';
import {
  buildPhoneIlikePattern,
  extractPhoneSearchDigits,
  matchesPhoneSearch,
} from '@/lib/utils/phone-validation';
import { filterAdmissions } from '@/lib/services/admissions-loading-state';
import type { Admission } from '@/types';

describe('shared phone search helpers', () => {
  it('extracts digits only for phone-like queries', () => {
    expect(extractPhoneSearchDigits('7458545434')).toBe('7458545434');
    expect(extractPhoneSearchDigits('74585 45434')).toBe('7458545434');
    expect(extractPhoneSearchDigits('+91 74585-45434')).toBe('917458545434');
    expect(extractPhoneSearchDigits('(74585) 45434')).toBe('7458545434');
    expect(extractPhoneSearchDigits('74')).toBeNull();
    expect(extractPhoneSearchDigits('LEAD-2026-0001')).toBeNull();
    expect(extractPhoneSearchDigits('test4@gmail.com')).toBeNull();
    expect(extractPhoneSearchDigits('')).toBeNull();
  });

  it('builds wildcard ilike pattern for PostgREST phone matching', () => {
    expect(buildPhoneIlikePattern('74585')).toBe('7%4%5%8%5');
    expect(buildPhoneIlikePattern('74585 45434')).toBe('7%4%5%8%5%4%5%4%3%4');
    expect(buildPhoneIlikePattern('ADM-2026-0001')).toBeNull();
  });

  it('matches formatted Indian and international phone numbers regardless of spacing or punctuation', () => {
    for (const q of ['74585 45434', '7458545434', '74585-45434', '+917458545434', '917458545434', '(74585) 45434']) {
      expect(matchesPhoneSearch('+91 74585 45434', q)).toBe(true);
    }
    expect(matchesPhoneSearch('+61 401 916 990', '61401916990')).toBe(true);
    expect(matchesPhoneSearch('+61 401 916 990', '401916990')).toBe(true);
    expect(matchesPhoneSearch('+91 74585 45434', '9999988888')).toBe(false);
    expect(matchesPhoneSearch('+91 74585 45434', 'LEAD-2026-0001')).toBe(false);
  });

  it('matches admissions search by unformatted phone and alternate_phone', () => {
    const admissions = [
      {
        id: 'adm-1',
        student_name: 'Test Candidate',
        admission_number: 'ADM-2026-0001',
        phone: '+91 74585 45434',
        alternate_phone: '+91 98765 12345',
        status: 'Confirmed',
      } as Admission,
    ];

    expect(filterAdmissions(admissions, { search: '7458545434', statusFilter: 'All' })).toHaveLength(1);
    expect(filterAdmissions(admissions, { search: '9876512345', statusFilter: 'All' })).toHaveLength(1);
    expect(filterAdmissions(admissions, { search: '+917458545434', statusFilter: 'All' })).toHaveLength(1);
    expect(filterAdmissions(admissions, { search: '1111122222', statusFilter: 'All' })).toHaveLength(0);
  });
});
