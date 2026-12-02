export type CloudConfigEnvironment = Readonly<Record<string, string | undefined>>;

export type CloudConfigStatus = {
  databaseConfigured: boolean;
  authSecretConfigured: boolean;
  authBaseUrlConfigured: boolean;
  trustedOriginsConfigured: boolean;
  emailDeliveryConfigured: boolean;
  smsDeliveryConfigured: boolean;
  stagingTestAuthEnabled: boolean;
  authReady: boolean;
  messagingReady: boolean;
};

function isLocalDevelopment(env: CloudConfigEnvironment): boolean {
  return env.NODE_ENV !== 'production';
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function parseSafeHttpUrl(value: string, env: CloudConfigEnvironment, options: { originOnly: boolean }): URL | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    const secure = url.protocol === 'https:';
    const localDevelopmentHttp = (isLocalDevelopment(env) || env.DAAP_ENVIRONMENT === 'staging') && url.protocol === 'http:' && isLoopbackHostname(url.hostname);
    if (!secure && !localDevelopmentHttp) return null;
    if (options.originOnly && (url.pathname !== '/' || url.search)) return null;
    if (!options.originOnly && url.search) return null;
    return url;
  } catch { return null; }
}

export function resolveAuthBaseUrl(env: CloudConfigEnvironment = process.env): string {
  const configured = env.BETTER_AUTH_URL?.trim();
  const value = configured || (isLocalDevelopment(env) ? 'http://localhost:3000' : '');
  if (!value) throw new Error('DAAP_AUTH_BASE_URL_MISSING');
  const url = parseSafeHttpUrl(value, env, { originOnly: true });
  if (!url) throw new Error('DAAP_AUTH_BASE_URL_INVALID_OR_INSECURE');
  return url.origin;
}

export function resolveTrustedOrigins(env: CloudConfigEnvironment = process.env): string[] {
  const base = resolveAuthBaseUrl(env);
  const extras = (env.BETTER_AUTH_TRUSTED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean);
  const normalized = extras.map((value) => {
    const url = parseSafeHttpUrl(value, env, { originOnly: true });
    if (!url) throw new Error('DAAP_TRUSTED_ORIGIN_INVALID_OR_INSECURE');
    return url.origin;
  });
  return Array.from(new Set([base, ...normalized]));
}

export function isValidEmailSender(value: string | undefined): boolean {
  const sender = value?.trim() || '';
  if (!sender || sender.length > 254 || /[\r\n\x00-\x1f\x7f]/.test(sender)) return false;
  const match = sender.match(/<([^<>]+)>$/);
  const address = match ? match[1].trim() : sender;
  return /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address);
}

export type GmailSmtpConfig = Readonly<{
  host: 'smtp.gmail.com';
  port: 465 | 587;
  secure: boolean;
  user: string;
  password: string;
  from: string;
}>;

/**
 * Uses a dedicated Gmail account and its 16-character App Password.
 * Only Google's SMTP host and TLS ports are accepted.
 */
export function getGmailSmtpConfig(env: CloudConfigEnvironment = process.env): GmailSmtpConfig | null {
  const user = (env.DAAP_GMAIL_ADDRESS || '').trim().toLowerCase();
  const password = (env.DAAP_GMAIL_APP_PASSWORD || '').replace(/\s/g, '');
  const from = (env.DAAP_EMAIL_FROM || user).trim();
  const port = Number((env.DAAP_GMAIL_SMTP_PORT || '587').trim());
  const match = from.match(/<([^<>]+)>$/);
  const fromAddress = (match ? match[1] : from).trim().toLowerCase();

  if (!/^[^\s@]+@gmail\.com$/.test(user)) return null;
  if (password.length !== 16) return null;
  if (port !== 465 && port !== 587) return null;
  if (!isValidEmailSender(from) || fromAddress !== user) return null;

  return {
    host: 'smtp.gmail.com',
    port,
    secure: port === 465,
    user,
    password,
    from,
  };
}

/** Webhook bearer tokens are sent only to HTTPS endpoints; HTTP loopback is dev-only. */
export function isSafeWebhookEndpoint(value: string | undefined, env: CloudConfigEnvironment = process.env): boolean {
  if (!value?.trim()) return false;
  return parseSafeHttpUrl(value.trim(), env, { originOnly: false }) !== null;
}

export function getStagingTestPhoneNumbers(env: CloudConfigEnvironment = process.env): string[] {
  return (env.DAAP_TEST_PHONE_NUMBERS || '').split(',').map((value) => value.trim())
    .filter((value) => /^\+[1-9]\d{7,14}$/.test(value));
}

/**
 * Fixed test OTP/passwords require an explicitly named staging deployment,
 * an isolated daap_staging database, and at least two allowlisted test phones.
 */
export function isStagingTestAuthEnabled(env: CloudConfigEnvironment = process.env): boolean {
  if (env.DAAP_ENVIRONMENT !== 'staging' || env.DAAP_ENABLE_TEST_AUTH !== 'true') return false;
  if (getStagingTestPhoneNumbers(env).length < 2) return false;
  try {
    const databaseName = decodeURIComponent(new URL(env.DATABASE_URL || '').pathname.replace(/^\//, ''));
    return databaseName === 'daap_staging';
  } catch { return false; }
}

export function isStagingTestPhoneAllowed(phoneNumber: string, env: CloudConfigEnvironment = process.env): boolean {
  return isStagingTestAuthEnabled(env) && getStagingTestPhoneNumbers(env).includes(phoneNumber.trim());
}

export function getCloudConfigStatus(env: CloudConfigEnvironment = process.env): CloudConfigStatus {
  const databaseConfigured = Boolean(env.DATABASE_URL?.trim());
  const secret = env.BETTER_AUTH_SECRET || env.AUTH_SECRET || '';
  const authSecretConfigured = secret.length >= 32;

  let authBaseUrlConfigured = false;
  try { resolveAuthBaseUrl(env); authBaseUrlConfigured = true; } catch { authBaseUrlConfigured = false; }

  let trustedOriginsConfigured = false;
  try { resolveTrustedOrigins(env); trustedOriginsConfigured = true; } catch { trustedOriginsConfigured = false; }

  const emailProvider = (env.DAAP_EMAIL_PROVIDER || 'disabled').trim().toLowerCase();
  const emailDeliveryConfigured = emailProvider === 'resend'
    ? Boolean(env.DAAP_EMAIL_API_KEY?.trim() && !/\\s/.test(env.DAAP_EMAIL_API_KEY) && isValidEmailSender(env.DAAP_EMAIL_FROM))
    : emailProvider === 'webhook'
      ? Boolean(env.DAAP_EMAIL_WEBHOOK_TOKEN?.trim() && isSafeWebhookEndpoint(env.DAAP_EMAIL_WEBHOOK_URL, env))
      : emailProvider === 'gmail'
        ? Boolean(getGmailSmtpConfig(env))
        : false;

  const smsProvider = (env.DAAP_SMS_PROVIDER || 'webhook').trim().toLowerCase();
  const smsDeliveryConfigured = smsProvider === 'kavenegar'
    ? Boolean(env.DAAP_SMS_API_KEY?.trim() && !/\s/.test(env.DAAP_SMS_API_KEY) && /^[A-Za-z][A-Za-z0-9-]{2,49}$/.test(env.DAAP_SMS_TEMPLATE || 'daaplogin'))
    : smsProvider === 'webhook'
      ? Boolean(env.DAAP_SMS_WEBHOOK_TOKEN?.trim() && isSafeWebhookEndpoint(env.DAAP_SMS_WEBHOOK_URL, env))
      : false;

  const authReady = databaseConfigured && authSecretConfigured && authBaseUrlConfigured && trustedOriginsConfigured;
  return {
    databaseConfigured,
    authSecretConfigured,
    authBaseUrlConfigured,
    trustedOriginsConfigured,
    emailDeliveryConfigured,
    smsDeliveryConfigured,
    stagingTestAuthEnabled: isStagingTestAuthEnabled(env),
    authReady,
    messagingReady: emailDeliveryConfigured && smsDeliveryConfigured,
  };
}
