export type PlanPriceInput = {
  currencyCode: string;
  amount: string;
};

/**
 * Accepts decimal strings only so numeric precision is preserved for PostgreSQL
 * numeric(20,6). The limit matches 14 integer digits and 6 fractional digits.
 */
export function parsePlanPriceInput(value: unknown): PlanPriceInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.currencyCode !== 'string') return null;
  const currencyCode = input.currencyCode.trim().toUpperCase();
  const amount = typeof input.amount === 'string'
    ? input.amount.trim()
    : typeof input.amount === 'number' && Number.isFinite(input.amount)
      ? String(input.amount)
      : '';

  if (!/^[A-Z][A-Z0-9]{2,7}$/.test(currencyCode)) return null;
  if (!/^(?:0|[1-9][0-9]{0,13})(?:\\.[0-9]{1,6})?$/.test(amount)) return null;
  return { currencyCode, amount };
}
