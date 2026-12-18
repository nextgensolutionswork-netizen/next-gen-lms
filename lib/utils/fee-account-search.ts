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

  const q = trimmed.toLowerCase();
  const textMatch =
    Boolean(fa.student_name?.toLowerCase().includes(q)) ||
    Boolean(fa.course_name?.toLowerCase().includes(q)) ||
    Boolean(fa.student_id?.toLowerCase().includes(q)) ||
    Boolean(fa.admission_id?.toLowerCase().includes(q)) ||
    Boolean(fa.admission_number?.toLowerCase().includes(q)) ||
    Boolean(fa.student_code?.toLowerCase().includes(q)) ||
    Boolean(fa.id?.toLowerCase().includes(q));

  if (textMatch) return true;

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
