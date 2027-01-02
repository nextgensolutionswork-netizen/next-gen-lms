/**
 * Shared enterprise search helpers for consistent text and phone-number matching
 * across API routes (Supabase + in-memory) and UI filters.
 */

export function normalizeSearchText(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function isPhoneLikeSearchQuery(query: string | null | undefined): boolean {
  const trimmed = String(query || '').trim();
  if (!trimmed) return false;
  return /^[\d\s+\-().]+$/.test(trimmed) && /\d/.test(trimmed);
}

export interface PhoneSearchVariants {
  isPhoneLike: boolean;
  digits: string;
  coreDigits: string;
  postgrestDigitPattern: string;
}

export function extractPhoneSearchVariants(
  query: string | null | undefined
): PhoneSearchVariants {
  const isPhoneLike = isPhoneLikeSearchQuery(query);
  if (!isPhoneLike) {
    return { isPhoneLike: false, digits: '', coreDigits: '', postgrestDigitPattern: '' };
  }
  const digits = String(query || '').replace(/\D/g, '');
  let coreDigits = digits;
  if (digits.length === 11 && digits.startsWith('0')) {
    coreDigits = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('91')) {
    coreDigits = digits.slice(2);
  }
  const patternTarget = coreDigits.length >= 4 ? coreDigits : digits;
  const postgrestDigitPattern =
    patternTarget.length >= 4 ? patternTarget.split('').join('%') : '';
  return { isPhoneLike, digits, coreDigits, postgrestDigitPattern };
}

export function matchesPhoneSearch(
  storedPhone: string | null | undefined,
  query: string | null | undefined
): boolean {
  if (!storedPhone || !query) return false;
  const { isPhoneLike, digits, coreDigits } = extractPhoneSearchVariants(query);
  if (!isPhoneLike || digits.length < 3) return false;
  const storedDigits = String(storedPhone).replace(/\D/g, '');
  if (!storedDigits) return false;
  if (storedDigits.includes(digits)) return true;
  if (coreDigits && coreDigits.length >= 4 && storedDigits.includes(coreDigits)) return true;
  return false;
}

export function matchesEnterpriseSearch(
  query: string | null | undefined,
  textFields: Array<string | number | null | undefined>,
  phoneFields: Array<string | null | undefined> = []
): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  for (const field of textFields) {
    if (field != null && normalizeSearchText(String(field)).includes(q)) {
      return true;
    }
  }
  if (isPhoneLikeSearchQuery(query)) {
    for (const phoneField of phoneFields) {
      if (matchesPhoneSearch(phoneField, query)) {
        return true;
      }
    }
  }
  return false;
}
