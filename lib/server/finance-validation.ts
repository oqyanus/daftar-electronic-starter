export type CurrencyInput = {
  code: string;
  name: string;
  symbol: string;
  kind: 'fiat' | 'crypto';
  decimalPlaces: number;
};

export type ExchangeRateInput = {
  baseCurrencyCode: string;
  quoteCurrencyCode: string;
  rate: string;
};

export function parseCurrencyInput(value: unknown): CurrencyInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
  const kind = input.kind;
  const decimalPlaces = input.decimalPlaces;

  if (!/^[A-Z]{3,8}$/.test(code) || name.length < 2 || name.length > 80
    || symbol.length < 1 || symbol.length > 12
    || (kind !== 'fiat' && kind !== 'crypto')
    || typeof decimalPlaces !== 'number' || !Number.isInteger(decimalPlaces)
    || decimalPlaces < 0 || decimalPlaces > 12) return null;

  return { code, name, symbol, kind, decimalPlaces };
}

/** Numeric(24,10): preserve the submitted decimal string without float conversion. */
export function parseExchangeRateInput(value: unknown): ExchangeRateInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const baseCurrencyCode = typeof input.baseCurrencyCode === 'string'
    ? input.baseCurrencyCode.trim().toUpperCase() : '';
  const quoteCurrencyCode = typeof input.quoteCurrencyCode === 'string'
    ? input.quoteCurrencyCode.trim().toUpperCase() : '';
  const rate = typeof input.rate === 'string'
    ? input.rate.trim()
    : typeof input.rate === 'number' && Number.isFinite(input.rate)
      ? String(input.rate)
      : '';

  if (!/^[A-Z]{3,8}$/.test(baseCurrencyCode)
    || !/^[A-Z]{3,8}$/.test(quoteCurrencyCode)
    || baseCurrencyCode === quoteCurrencyCode
    || !/^(?:0|[1-9][0-9]{0,13})(?:\\.[0-9]{1,10})?$/.test(rate)
    || /^0(?:\\.0+)?$/.test(rate)) return null;

  return { baseCurrencyCode, quoteCurrencyCode, rate };
}
