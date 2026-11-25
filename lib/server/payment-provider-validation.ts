export type PaymentProviderInput = {
  code: string;
  title: string;
  market: 'domestic' | 'international' | 'crypto';
  providerType: 'gateway' | 'manual' | 'wallet' | 'blockchain' | 'sandbox' | 'other';
  supportedCurrencies: string[];
  network: string | null;
};

export function parsePaymentProviderInput(value: unknown): PaymentProviderInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const code = typeof input.code === 'string' ? input.code.trim().toLowerCase() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const market = input.market;
  const providerType = input.providerType;
  const networkValue = typeof input.network === 'string' ? input.network.trim() : '';
  const rawCurrencies = input.supportedCurrencies;
  if (!Array.isArray(rawCurrencies) || rawCurrencies.length < 1 || rawCurrencies.length > 20
    || rawCurrencies.some((item) => typeof item !== 'string')) return null;
  const supportedCurrencies = [...new Set(rawCurrencies.map((item) => (item as string).trim().toUpperCase()))];

  if (!/^[a-z0-9][a-z0-9._-]{1,47}$/.test(code)
    || title.length < 2 || title.length > 80
    || (market !== 'domestic' && market !== 'international' && market !== 'crypto')
    || (providerType !== 'gateway' && providerType !== 'manual' && providerType !== 'wallet'
      && providerType !== 'blockchain' && providerType !== 'sandbox' && providerType !== 'other')
    || networkValue.length > 40
    || supportedCurrencies.length !== rawCurrencies.length
    || supportedCurrencies.some((code) => !/^[A-Z]{3,8}$/.test(code))) return null;

  return {
    code,
    title,
    market,
    providerType,
    supportedCurrencies,
    network: networkValue || null,
  };
}
