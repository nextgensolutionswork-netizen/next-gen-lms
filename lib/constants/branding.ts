/**
 * Central Institute Branding & Receipt Terms Constants
 * BUG-18: Official Fee Receipt & Invoice Branding Update
 */

export const OFFICIAL_INSTITUTE_NAME = 'Next-Gen ERP Solutions';

// Authoritative Multi-Institute Branding: MY ERP HUB
export const MY_ERP_HUB_BRAND_NAME = 'MY ERP HUB';
export const MY_ERP_HUB_POWERED_BY = 'Powered by NextGen ERP Solutions Private Limited';

/**
 * Returns true only when the given institute ID, code, or name refers to MY ERP HUB.
 * Strictly returns false for Next-Gen, Techno Pad / Tecopad, and unknown values.
 */
export function isMyErpHubInstitute(value?: string | null): boolean {
  const normalized = (value || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!normalized) return false;
  return (
    normalized === 'inst-myerp-hub' ||
    normalized === 'myerp' ||
    normalized === 'myerphub'
  );
}

/**
 * Returns the mandatory "Powered by" subtitle for MY ERP HUB only.
 * Returns null for all other institutes (Next-Gen, Techno Pad / Tecopad).
 */
export function getInstitutePoweredByLine(
  instituteName?: string | null,
  instituteId?: string | null
): string | null {
  if (isMyErpHubInstitute(instituteId) || isMyErpHubInstitute(instituteName)) {
    return MY_ERP_HUB_POWERED_BY;
  }
  return null;
}

/**
 * Formats institute brand display name, normalizing MY ERP HUB variants to the canonical uppercase label.
 */
export function formatInstituteBrandHeading(
  instituteName?: string | null,
  instituteId?: string | null,
  fallback = OFFICIAL_INSTITUTE_NAME
): string {
  if (isMyErpHubInstitute(instituteId) || isMyErpHubInstitute(instituteName)) {
    return MY_ERP_HUB_BRAND_NAME;
  }
  const trimmed = (instituteName || '').trim();
  return trimmed || fallback;
}

export interface InstituteEmailBrandConfig {
  id: 'inst-myerp-hub' | 'inst-nextgen' | 'inst-tecopad';
  displayName: string;
  headerName: string;
  poweredBy: string | null;
  subtitle: string;
  headerBg: string;
  headerTextColor: string;
  accentColor: string;
  supportEmail: string;
  logoUrl?: string;
}

const DEFAULT_EMAIL_SUBTITLE = 'Welcome to Your Professional SAP Learning Journey!';

export const INSTITUTE_EMAIL_BRANDS: Record<InstituteEmailBrandConfig['id'], InstituteEmailBrandConfig> = {
  'inst-myerp-hub': {
    id: 'inst-myerp-hub',
    displayName: 'MyERP Hub',
    headerName: 'MY ERP HUB',
    poweredBy: MY_ERP_HUB_POWERED_BY,
    subtitle: DEFAULT_EMAIL_SUBTITLE,
    headerBg: '#0A6ED1',
    headerTextColor: '#ffffff',
    accentColor: '#0A6ED1',
    supportEmail: 'onboarding@next-generpsolutions.com',
  },
  'inst-nextgen': {
    id: 'inst-nextgen',
    displayName: 'Next-Gen ERP Solutions',
    headerName: 'NEXT-GEN ERP SOLUTIONS',
    poweredBy: null,
    subtitle: DEFAULT_EMAIL_SUBTITLE,
    headerBg: '#0A6ED1',
    headerTextColor: '#ffffff',
    accentColor: '#0A6ED1',
    supportEmail: 'onboarding@next-generpsolutions.com',
  },
  'inst-tecopad': {
    id: 'inst-tecopad',
    displayName: 'Tecopad',
    headerName: 'TECOPAD',
    poweredBy: null,
    subtitle: DEFAULT_EMAIL_SUBTITLE,
    headerBg: '#0A6ED1',
    headerTextColor: '#ffffff',
    accentColor: '#0A6ED1',
    supportEmail: 'onboarding@next-generpsolutions.com',
  },
};

/**
 * Resolves the authoritative email branding config for a student's admission institute.
 * Returns null if missing or invalid — callers must stop sending rather than defaulting
 * to another institute's branding.
 */
export function resolveInstituteEmailBrand(
  instituteId?: string | null,
  instituteName?: string | null
): InstituteEmailBrandConfig | null {
  const candidates = [instituteId, instituteName];
  for (const raw of candidates) {
    const norm = (raw || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!norm) continue;
    if (norm === 'instmyerphub' || norm === 'myerp' || norm === 'myerphub') {
      return INSTITUTE_EMAIL_BRANDS['inst-myerp-hub'];
    }
    if (
      norm === 'instnextgen' ||
      norm === 'nextgen' ||
      norm === 'nextgenerp' ||
      norm === 'nextgenerpsolutions'
    ) {
      return INSTITUTE_EMAIL_BRANDS['inst-nextgen'];
    }
    if (norm === 'insttecopad' || norm === 'tecopad' || norm === 'technopad') {
      return INSTITUTE_EMAIL_BRANDS['inst-tecopad'];
    }
  }
  return null;
}

export const OFFICIAL_INSTITUTE_ADDRESS =
  'Pillar No 707, Flat No. 502, 5th Floor, Plot No 129, PJR ARCADE Sri Sai Nagar Colony, near JNTU, opp. Sri Chaitanya Junior Kalasala, Jawaharlal Nehru Technological University, Hyderabad, Telangana 500085';

export const OFFICIAL_INSTITUTE_PHONE = '+91 90003 33859';
export const OFFICIAL_INSTITUTE_PHONE_PLAIN = '9000333859';
export const OFFICIAL_INSTITUTE_WEBSITE = 'https://www.next-generpsolutions.com';
export const OFFICIAL_INSTITUTE_EMAIL = 'admissions@next-generpsolutions.com';

// Local branding assets (PNG for PDFKit & print; WebP for modern browsers)
export const OFFICIAL_LOGO_PATH = '/branding/nextgen-logo.png';
export const OFFICIAL_LOGO_WEBP = '/branding/nextgen-logo.webp';
export const OFFICIAL_LOGO_REMOTE_URL =
  'https://www.next-generpsolutions.com/assets/nextgen-logo-480-BcNs6YNk.webp';

// Original Logo Dimensions & Aspect Ratio: 480 x 182 (~2.637)
export const LOGO_ORIGINAL_WIDTH = 480;
export const LOGO_ORIGINAL_HEIGHT = 182;
export const LOGO_ASPECT_RATIO = LOGO_ORIGINAL_WIDTH / LOGO_ORIGINAL_HEIGHT;

/**
 * Exactly three official terms and conditions for receipts and invoices.
 * Completely removes deprecated late fee installment condition.
 */
export const OFFICIAL_RECEIPT_TERMS: readonly string[] = [
  '1. All fee payments are non-refundable and non-transferable unless specified in writing by institute management.',
  '2. Receipts are issued subject to bank realization of cheques, UPI, and online transfers.',
  '3. Jurisdiction: Any disputes arising hereunder shall be subject to the exclusive jurisdiction of the institute\'s principal city.',
] as const;

export const OFFICIAL_RECEIPT_TERMS_TEXT = OFFICIAL_RECEIPT_TERMS.join('\n');

/**
 * Resolves receipt terms, sanitizing any legacy references to automated late fees.
 */
export function resolveReceiptTerms(customTerms?: string | null): string {
  if (!customTerms || !customTerms.trim()) {
    return OFFICIAL_RECEIPT_TERMS_TEXT;
  }
  if (
    customTerms.includes('Installment payments must be cleared on or before the due date to avoid automated late fees') ||
    customTerms.includes('Fees once paid are non-refundable and subject to institutional policies')
  ) {
    return OFFICIAL_RECEIPT_TERMS_TEXT;
  }
  return customTerms;
}

/**
 * Resolves institute address, upgrading legacy placeholder address.
 */
export function resolveInstituteAddress(customAddress?: string | null): string {
  if (!customAddress || !customAddress.trim() || customAddress.includes('Silicon Valley Towers') || customAddress.includes('60C, Western Hills')) {
    return OFFICIAL_INSTITUTE_ADDRESS;
  }
  return customAddress;
}

/**
 * Resolves institute contact phone number, upgrading legacy placeholder numbers.
 */
export function resolveInstitutePhone(customPhone?: string | null): string {
  if (
    !customPhone ||
    !customPhone.trim() ||
    customPhone.includes('98765 43210') ||
    customPhone.includes('81438 88401') ||
    customPhone.includes('96768 91219')
  ) {
    return OFFICIAL_INSTITUTE_PHONE;
  }
  return customPhone;
}
