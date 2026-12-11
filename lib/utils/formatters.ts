/**
 * Utility functions for currency, date formatting, receipt/admission numbers, and data exports.
 */

import { sanitizeSpreadsheetFormula } from './excel-export';

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(amount)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDate(dateString?: string | null): string {
  if (!dateString) return '—';
  try {
    const d = new Date(dateString);
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }).format(d);
  } catch {
    return dateString;
  }
}

export function formatDateDdMmYyyy(dateString?: string | null): string {
  if (!dateString || !String(dateString).trim()) return '—';
  const trimmed = String(dateString).trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymdMatch) {
    return `${ymdMatch[3]}-${ymdMatch[2]}-${ymdMatch[1]}`;
  }
  const ddmmyyyyMatch = /^(\d{2})-(\d{2})-(\d{4})$/.exec(trimmed);
  if (ddmmyyyyMatch) {
    return trimmed;
  }
  const d = new Date(trimmed);
  if (isNaN(d.getTime())) return trimmed;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

export function formatDateTime(dateString?: string | null): string {
  if (!dateString) return '—';
  try {
    const d = new Date(dateString);
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }).format(d);
  } catch {
    return dateString;
  }
}

export function generateReceiptNumber(sequence: number): string {
  const year = new Date().getFullYear();
  return `REC-${year}-${String(sequence).padStart(4, '0')}`;
}

export function generateAdmissionNumber(sequence: number): string {
  const year = new Date().getFullYear();
  return `ADM-${year}-${String(sequence).padStart(4, '0')}`;
}

export function generateStudentUniqueId(sequence: number, year: number = new Date().getFullYear()): string {
  return `NGERP-${year}-${String(sequence).padStart(5, '0')}`;
}

export function maskBankAccountId(accountId: string): string {
  if (!accountId) return '';
  const clean = String(accountId).trim();
  if (clean.length <= 4) return clean;
  const visible = clean.slice(-4);
  return '•'.repeat(Math.max(4, clean.length - 4)) + visible;
}

export function generateCertificateId(courseCode: string, sequence: number): string {
  const year = new Date().getFullYear();
  const cleanCode = courseCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `CERT-${year}-${cleanCode}-${String(sequence).padStart(4, '0')}`;
}

export function exportToCSV<T extends Record<string, any>>(filename: string, rows: T[]): void {
  if (!rows || !rows.length) return;
  const separator = ',';
  const keys = Object.keys(rows[0]);
  const csvContent =
    keys.join(separator) +
    '\n' +
    rows
      .map((row) => {
        return keys
          .map((k) => {
            let cell = row[k] === null || row[k] === undefined ? '' : row[k];
            if (cell instanceof Date) {
              cell = cell.toLocaleString();
            } else if (typeof cell === 'number' && Number.isFinite(cell)) {
              cell = cell.toString();
            } else if (typeof cell === 'object') {
              cell = sanitizeSpreadsheetFormula(JSON.stringify(cell));
            } else {
              cell = sanitizeSpreadsheetFormula(cell.toString());
            }
            cell = cell.replace(/"/g, '""');
            if (cell.search(/("|,|\n|\r)/g) >= 0) {
              cell = `"${cell}"`;
            }
            return cell;
          })
          .join(separator);
      })
      .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  if (link.download !== undefined) {
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `${filename}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}
