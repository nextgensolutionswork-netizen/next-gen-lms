export type PaymentDatePreset =
  | 'all'
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'custom';

export interface DateRangeBounds {
  from?: string;
  to?: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidYmd(value: string | undefined | null): value is string {
  if (!value || !DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function getKolkataTodayYmd(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getLastDayOfMonth(year: number, month1Based: number): string {
  const dt = new Date(Date.UTC(year, month1Based, 0));
  return dt.toISOString().slice(0, 10);
}

/**
 * Resolves a Payment Date preset into inclusive YYYY-MM-DD bounds in Asia/Kolkata timezone.
 */
export function resolveKolkataDateRange(
  preset: PaymentDatePreset | string | undefined | null,
  customFrom?: string | null,
  customTo?: string | null,
  now: Date = new Date()
): DateRangeBounds {
  const today = getKolkataTodayYmd(now);
  const [y, m, d] = today.split('-').map(Number);

  switch (preset) {
    case 'today':
      return { from: today, to: today };

    case 'this_week': {
      // ISO week: Monday (1) to Sunday (7)
      const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
      const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
      const monday = addDaysYmd(today, -daysSinceMonday);
      const sunday = addDaysYmd(monday, 6);
      return { from: monday, to: sunday };
    }

    case 'this_month': {
      const mm = String(m).padStart(2, '0');
      return {
        from: `${y}-${mm}-01`,
        to: getLastDayOfMonth(y, m),
      };
    }

    case 'last_month': {
      const prevYear = m === 1 ? y - 1 : y;
      const prevMonth = m === 1 ? 12 : m - 1;
      const mm = String(prevMonth).padStart(2, '0');
      return {
        from: `${prevYear}-${mm}-01`,
        to: getLastDayOfMonth(prevYear, prevMonth),
      };
    }

    case 'custom': {
      const from = isValidYmd(customFrom) ? customFrom : undefined;
      const to = isValidYmd(customTo) ? customTo : undefined;
      if (from && to && from > to) {
        return { from: to, to: from };
      }
      return { from, to };
    }

    default:
      return {};
  }
}
