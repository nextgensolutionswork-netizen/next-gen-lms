import { isPhoneLikeSearchQuery, normalizeSearchText } from '@/lib/utils/search-utils';

export interface SearchableFeeAccount {
  id?: string | null;
  student_id?: string | null;
  admission_id?: string | null;
  admission_number?: string | null;
  student_code?: string | null;
  student_name?: string | null;
  student_phone?: string | null;
  student_alternate_phone?: string | null;
  course_name?: string | null;
}

export function normalizePhoneDigitsForSearch(raw?: string | null): {
  digits: string;
  national: string;
} {
  const digits = String(raw || '').replace(/\D/g, '');
  const national = digits.length > 10 && digits.startsWith('91') ? digits.slice(2) : digits;
  return { digits, national };
}

/**
 * Matches a student fee account against a search query by student name,
 * normalized mobile number (e.g. 8008754343, 80087 54343, +91 80087 54343, 918008754343),
 * admission number / student ID / fee account ID, or course name.
 */
export function matchesFeeAccountSearch(
  fa: SearchableFeeAccount,
  rawQuery: string
): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;

  const q = normalizeSearchText(trimmed);
  const textMatch =
    Boolean(normalizeSearchText(fa.student_name).includes(q)) ||
    Boolean(normalizeSearchText(fa.course_name).includes(q)) ||
    Boolean(normalizeSearchText(fa.student_id).includes(q)) ||
    Boolean(normalizeSearchText(fa.admission_id).includes(q)) ||
    Boolean(normalizeSearchText(fa.admission_number).includes(q)) ||
    Boolean(normalizeSearchText(fa.student_code).includes(q)) ||
    Boolean(normalizeSearchText(fa.id).includes(q));

  if (textMatch) return true;

  if (!isPhoneLikeSearchQuery(trimmed)) return false;

  const { digits: qDigits, national: qNational } = normalizePhoneDigitsForSearch(trimmed);
  if (qDigits.length < 4) return false;

  for (const phone of [fa.student_phone, fa.student_alternate_phone]) {
    if (!phone) continue;
    const { digits: pDigits, national: pNational } = normalizePhoneDigitsForSearch(phone);
    if (!pDigits) continue;
    if (
      pDigits.includes(qDigits) ||
      (qNational.length >= 4 && pNational.includes(qNational))
    ) {
      return true;
    }
  }

  return false;
}
