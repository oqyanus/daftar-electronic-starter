import { betterAuth } from 'better-auth';
import nodemailer from 'nodemailer';
import { createAuthMiddleware } from 'better-auth/api';
import { randomUUID } from 'node:crypto';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { admin, phoneNumber } from 'better-auth/plugins';
import { getDb, isDatabaseConfigured } from './db';
import { auditLogs, authSchema } from './schema';
import { getCloudConfigStatus, getGmailSmtpConfig, isSafeWebhookEndpoint, isStagingTestPhoneAllowed, resolveAuthBaseUrl, resolveTrustedOrigins } from './cloud-config';
import { sendKavenegarOtp } from './kavenegar';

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

async function deliverEmail(payload: { to: string; subject: string; text: string }): Promise<void> {
  const provider = (process.env.DAAP_EMAIL_PROVIDER || 'disabled').trim().toLowerCase();
  if (provider === 'gmail') {
    const config = getGmailSmtpConfig();
    if (!config) throw new Error('DAAP_EMAIL_GMAIL_SMTP_NOT_CONFIGURED');
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: config.port === 587,
      auth: { user: config.user, pass: config.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
      tls: { minVersion: 'TLSv1.2' },
    });
    try {
      await transport.sendMail({ from: config.from, to: payload.to, subject: payload.subject, text: payload.text });
    } finally {
      transport.close();
    }
    return;
  }
  if (provider === 'resend') {
    const apiKey = process.env.DAAP_EMAIL_API_KEY?.trim() || '';
    const from = process.env.DAAP_EMAIL_FROM?.trim() || '';
    if (!apiKey || !from) throw new Error('DAAP_EMAIL_RESEND_NOT_CONFIGURED');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ from, to: [payload.to], subject: payload.subject, text: payload.text }),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) throw new Error('DAAP_EMAIL_RESEND_FAILED_' + response.status);
    return;
  }
  if (provider === 'disabled') throw new Error('DAAP_EMAIL_DELIVERY_DISABLED');
  if (provider !== 'webhook') throw new Error('DAAP_EMAIL_PROVIDER_UNSUPPORTED');
  await deliverWebhook(process.env.DAAP_EMAIL_WEBHOOK_URL, process.env.DAAP_EMAIL_WEBHOOK_TOKEN, payload, 'EMAIL');
}

export function isCloudAuthConfigured(): boolean {
  return getCloudConfigStatus().authReady;
}

// Keep the exact inferred Better Auth configuration type. Using ReturnType<typeof betterAuth>
// widens the generic options and creates an incompatible DBAdapter type.
function createAuthInstance() {
  const secret = requiredSecret();
  const baseURL = appBaseUrl();
  const cloudConfig = getCloudConfigStatus();
  const stagingTestAuthEnabled = cloudConfig.stagingTestAuthEnabled;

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
      requireEmailVerification: !stagingTestAuthEnabled,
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
      minPasswordLength: stagingTestAuthEnabled ? 6 : 12,
      maxPasswordLength: 128,
      sendResetPassword: async ({ user: targetUser, url }) => {
        await deliverEmail({ to: targetUser.email, subject: 'بازنشانی رمز عبور داپ', text: 'برای بازنشانی رمز عبور خود این نشانی امن را باز کنید: ' + url });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user: targetUser, url }) => {
        if (stagingTestAuthEnabled && (!cloudConfig.emailDeliveryConfigured || targetUser.email.toLowerCase().endsWith('.invalid'))) return;
        await deliverEmail({
          to: targetUser.email,
          subject: 'تأیید حساب DAAP',
          text: 'برای تأیید حساب خود این نشانی امن را باز کنید: ' + url,
        });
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
        ...(stagingTestAuthEnabled ? {
          verifyOTP: async ({ phoneNumber: phone, code }: { phoneNumber: string; code: string }) =>
            code.trim() === '123456' && isStagingTestPhoneAllowed(phone),
        } : {}),
        sendOTP: async ({ phoneNumber: phone, code }) => {
          if (stagingTestAuthEnabled) {
            if (!isStagingTestPhoneAllowed(phone)) throw new Error('DAAP_TEST_PHONE_NOT_ALLOWED');
            return;
          }
          const provider = (process.env.DAAP_SMS_PROVIDER || 'webhook').trim().toLowerCase();
          if (provider === 'kavenegar') {
            await sendKavenegarOtp({
              apiKey: process.env.DAAP_SMS_API_KEY || '',
              receptor: phone,
              token: code,
              template: process.env.DAAP_SMS_TEMPLATE || 'daaplogin',
            });
            return;
          }
          if (provider !== 'webhook') throw new Error('DAAP_SMS_PROVIDER_UNSUPPORTED');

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
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        const createdSession = ctx.context.newSession;
        if (!createdSession?.user?.id || !createdSession.session?.id) return;

        const authPath = typeof ctx.path === 'string' && /^\/[a-z0-9/_-]{1,80}$/.test(ctx.path)
          ? ctx.path
          : 'unknown';
        try {
          await getDb().insert(auditLogs).values({
            id: randomUUID(),
            actorUserId: createdSession.user.id,
            action: 'session.created',
            entityType: 'session',
            entityId: createdSession.session.id,
            metadata: { authPath },
          });
        } catch {
          // Sign-in must remain available if audit storage is temporarily unavailable.
        }
      }),
    },
    advanced: {
      useSecureCookies: process.env.NODE_ENV === 'production' && process.env.DAAP_ENVIRONMENT !== 'staging',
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
