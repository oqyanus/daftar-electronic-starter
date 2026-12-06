export type CalendarType = 'persian' | 'gregorian' | 'islamic';

export const CALENDAR_LABELS: Record<CalendarType, string> = {
  persian: 'هجری شمسی (فارسی)',
  gregorian: 'میلادی (Gregorian)',
  islamic: 'هجری قمری (Islamic)',
};

function parseDateValue(value: string | Date): Date {
  if (value instanceof Date) return value;
  // Date-only values are parsed at local noon to avoid timezone day shifts.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T12:00:00`);
  return new Date(value);
}

export function formatCalendarDate(value: string | Date | undefined, calendar: CalendarType = 'persian') {
  if (!value) return '—';
  const date = parseDateValue(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const locale = calendar === 'gregorian' ? 'en-GB-u-ca-gregory' : calendar === 'islamic' ? 'fa-IR-u-ca-islamic' : 'fa-IR-u-ca-persian';
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
  }
}

export function formatCalendarDateTime(value: string | Date | undefined, calendar: CalendarType = 'persian') {
  if (!value) return '—';
  const date = parseDateValue(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const locale = calendar === 'gregorian' ? 'en-GB-u-ca-gregory' : calendar === 'islamic' ? 'fa-IR-u-ca-islamic' : 'fa-IR-u-ca-persian';
  try {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    return formatCalendarDate(value, calendar);
  }
}
