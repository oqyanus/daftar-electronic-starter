import { betterAuth } from 'better-auth';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { admin, phoneNumber } from 'better-auth/plugins';
import { getDb, isDatabaseConfigured } from './db';
import { authSchema } from './schema';
import { getCloudConfigStatus, isSafeWebhookEndpoint, resolveAuthBaseUrl, resolveTrustedOrigins } from './cloud-config';

function requiredSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error('DAAP_AUTH_SECRET_MISSING_OR_WEAK');
  return secret;
}

function appBaseUrl(): string {
  return resolveAuthBaseUrl();
}

function origins(): string[] {
  return resolveTrustedOrigins();
}

async function deliverWebhook(
  urlValue: string | undefined,
  tokenValue: string | undefined,
  payload: Record<string, unknown>,
  label: string,
): Promise<void> {
  const url = urlValue?.trim();
  const token = tokenValue?.trim();
  if (!url || !token) throw new Error('DAAP_' + label + '_PROVIDER_NOT_CONFIGURED');
  if (!isSafeWebhookEndpoint(url)) throw new Error('DAAP_' + label + '_WEBHOOK_URL_INVALID_OR_INSECURE');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('DAAP_' + label + '_PROVIDER_FAILED_' + response.status);
}

export function isCloudAuthConfigured(): boolean {
  return getCloudConfigStatus().authReady;
}

// Keep the exact inferred Better Auth configuration type. Using ReturnType<typeof betterAuth>
// widens the generic options and creates an incompatible DBAdapter type.
function createAuthInstance() {
  const secret = requiredSecret();
  const baseURL = appBaseUrl();

  return betterAuth({
    appName: 'DAAP',
    baseURL,
    basePath: '/api/auth',
    secret,
    trustedOrigins: origins(),
    user: {
      additionalFields: {
        mustChangePassword: {
          type: 'boolean',
          required: false,
          defaultValue: false,
          input: false,
        },
        contactEmail: {
          type: 'string',
          required: false,
          input: false,
        },
      },
    },
    database: drizzleAdapter(getDb(), { provider: 'pg', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        ...additionalFields,
        role: 'user',
        banned: false,
        banReason: null,
        banExpires: null,
        mustChangePassword: false,
        contactEmail: null,
        id,
      }),
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user: targetUser, url }) => {
        await deliverWebhook(
          process.env.DAAP_EMAIL_WEBHOOK_URL,
          process.env.DAAP_EMAIL_WEBHOOK_TOKEN,
          { to: targetUser.email, subject: 'تأیید حساب DAAP', text: 'برای تأیید حساب خود این نشانی امن را باز کنید: ' + url },
          'EMAIL',
        );
      },
    },
    plugins: [
      admin({ defaultRole: 'user', adminRoles: ['admin'] }),
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        allowedAttempts: 3,
        requireVerification: true,
        signUpOnVerification: {
          getTempEmail: (phone) => 'phone-' + phone.replace(/\D/g, '') + '@phone.daap.invalid',
          getTempName: (phone) => 'کاربر ' + phone.slice(-4),
        },
        sendOTP: async ({ phoneNumber: phone, code }) => {
          const sender = process.env.DAAP_SMS_SENDER || 'DAAP';
          await deliverWebhook(
            process.env.DAAP_SMS_WEBHOOK_URL,
            process.env.DAAP_SMS_WEBHOOK_TOKEN,
            { to: phone, sender, template: process.env.DAAP_SMS_TEMPLATE || 'daap-login', code, app: 'DAAP' },
            'SMS',
          );
        },
      }),
    ],
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      freshAge: 60 * 5,
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 3 },
        '/phone-number/send-otp': { window: 60, max: 3 },
        '/phone-number/verify': { window: 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: process.env.NODE_ENV === 'production',
      cookiePrefix: 'daap',
      database: { joins: false, validateSchema: true },
    },
  });
}

type AuthInstance = ReturnType<typeof createAuthInstance>;
let authInstance: AuthInstance | undefined;

export function getAuth(): AuthInstance {
  if (authInstance) return authInstance;
  if (!isDatabaseConfigured()) throw new Error('DAAP_DATABASE_NOT_CONFIGURED');
  authInstance = createAuthInstance();
  return authInstance;
}
