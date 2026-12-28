/**
 * Shared display formatting and normalization helpers for SAP course module names.
 */

export function formatModuleTitle(title?: string | null): string {
  const trimmed = (title || '').trim();
  if (!trimmed) return '';
  if (/^s\/?4\s*hana$/i.test(trimmed)) {
    return 'S4HANA – Asset Accounting';
  }
  return trimmed;
}

export function isExcludedSupportTicketModule(title?: string | null): boolean {
  const trimmed = (title || '').trim().toLowerCase();
  return trimmed === 'final mock';
}

export function isFinalMockModule(title?: string | null): boolean {
  const trimmed = (title || '').trim().toLowerCase();
  return trimmed === 'final mock' || trimmed === 'full mock';
}
