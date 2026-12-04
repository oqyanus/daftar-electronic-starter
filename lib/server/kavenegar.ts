export type KavenegarOtpOptions = {
  apiKey: string;
  receptor: string;
  token: string;
  template: string;
};

export type KavenegarFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Kavenegar expects international mobile numbers with a 00 prefix.
 * Keep domestic Iranian numbers such as 09xxxxxxxxx unchanged.
 */
export function normalizeKavenegarReceptor(value: string): string {
  const compact = value.trim().replace(/[\s()-]/g, '');
  const normalized = compact.startsWith('+')
    ? '00' + compact.slice(1)
    : compact;

  if (!/^\d{8,16}$/.test(normalized)) {
    throw new Error('DAAP_SMS_PHONE_INVALID');
  }

  return normalized;
}

export async function sendKavenegarOtp(
  options: KavenegarOtpOptions,
  fetchImpl: KavenegarFetch = fetch,
): Promise<void> {
  const apiKey = options.apiKey.trim();
  const template = options.template.trim();
  const token = options.token.trim();

  if (!apiKey || apiKey.length > 256 || /\s/.test(apiKey)) {
    throw new Error('DAAP_SMS_KAVENEGAR_API_KEY_INVALID');
  }
  if (!/^[A-Za-z][A-Za-z0-9-]{2,49}$/.test(template)) {
    throw new Error('DAAP_SMS_KAVENEGAR_TEMPLATE_INVALID');
  }
  if (!token || token.length > 100 || /[\s_\r\n]/.test(token)) {
    throw new Error('DAAP_SMS_KAVENEGAR_TOKEN_INVALID');
  }

  const receptor = normalizeKavenegarReceptor(options.receptor);
  const url = `https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/verify/lookup.json`;
  const body = new URLSearchParams({ receptor, token, template });

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body,
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
      redirect: 'error',
    });
  } catch {
    throw new Error('DAAP_SMS_KAVENEGAR_UNREACHABLE');
  }

  if (!response.ok) {
    // Preserve the HTTP status for diagnosis without logging provider response bodies.
    const status = Number.isInteger(response.status) ? response.status : 0;
    throw new Error(`DAAP_SMS_KAVENEGAR_HTTP_FAILED_${status}`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('DAAP_SMS_KAVENEGAR_BAD_RESPONSE');
  }

  const result = payload && typeof payload === 'object'
    ? (payload as { return?: { status?: unknown } }).return
    : undefined;

  if (result?.status !== 200) {
    // Do not include provider response bodies: they may contain personal or operational data.
    throw new Error('DAAP_SMS_KAVENEGAR_REJECTED');
  }
}
