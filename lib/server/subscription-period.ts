export type SubscriptionPeriod = {
  durationDays: number | null;
  durationMonths: number | null;
  trialDays: number;
};

/** Adds calendar months in UTC and clamps month-end dates (for example Jan 31 -> Feb 28/29). */
export function addCalendarMonthsUtc(start: Date, months: number): Date {
  if (!Number.isSafeInteger(months) || months < 1 || months > 1200 || Number.isNaN(start.getTime())) {
    throw new Error('Invalid calendar subscription period.');
  }
  const result = new Date(start);
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDay));
  return result;
}

export function calculateSubscriptionEndAt(start: Date, period: SubscriptionPeriod): Date | null {
  if (Number.isSafeInteger(period.durationDays) && (period.durationDays ?? 0) > 0) {
    return new Date(start.getTime() + period.durationDays! * 86_400_000);
  }
  if (Number.isSafeInteger(period.durationMonths) && (period.durationMonths ?? 0) > 0) {
    return addCalendarMonthsUtc(start, period.durationMonths!);
  }
  if (Number.isSafeInteger(period.trialDays) && period.trialDays > 0) {
    return new Date(start.getTime() + period.trialDays * 86_400_000);
  }
  return null;
}
