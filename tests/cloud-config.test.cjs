const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getCloudConfigStatus,
  getGmailSmtpConfig,
  isSafeWebhookEndpoint,
  isStagingTestAuthEnabled,
  isStagingTestPhoneAllowed,
  isValidEmailSender,
  resolveAuthBaseUrl,
  resolveTrustedOrigins,
} = require('../.test-build/server/cloud-config.js');

const productionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://db.example/daap',
  BETTER_AUTH_SECRET: 's'.repeat(40),
  BETTER_AUTH_URL: 'https://daap.example',
  BETTER_AUTH_TRUSTED_ORIGINS: 'https://www.daap.example',
  DAAP_EMAIL_PROVIDER: 'webhook',
  DAAP_EMAIL_WEBHOOK_URL: 'https://mailer.example/send',
  DAAP_EMAIL_WEBHOOK_TOKEN: 'email-token',
  DAAP_SMS_WEBHOOK_URL: 'https://sms.example/send',
  DAAP_SMS_WEBHOOK_TOKEN: 'sms-token',
};

test('cloud configuration reports ready only when database, auth, origins and both delivery providers are configured', () => {
  const status = getCloudConfigStatus(productionEnv);
  assert.deepEqual(status, {
    databaseConfigured: true,
    authSecretConfigured: true,
    authBaseUrlConfigured: true,
    trustedOriginsConfigured: true,
    emailDeliveryConfigured: true,
    smsDeliveryConfigured: true,
    stagingTestAuthEnabled: false,
    authReady: true,
    messagingReady: true,
  });
});

test('missing database or short auth secret keeps cloud auth unready', () => {
  const noDatabase = getCloudConfigStatus({ ...productionEnv, DATABASE_URL: ' ' });
  assert.equal(noDatabase.databaseConfigured, false);
  assert.equal(noDatabase.authReady, false);

  const weakSecret = getCloudConfigStatus({ ...productionEnv, BETTER_AUTH_SECRET: 'short' });
  assert.equal(weakSecret.authSecretConfigured, false);
  assert.equal(weakSecret.authReady, false);
});

test('production auth base URL and trusted origins must be HTTPS origins without credentials or paths', () => {
  assert.throws(
    () => resolveAuthBaseUrl({ NODE_ENV: 'production', BETTER_AUTH_URL: 'http://daap.example' }),
    /INVALID_OR_INSECURE/,
  );
  assert.throws(
    () => resolveAuthBaseUrl({ NODE_ENV: 'production', BETTER_AUTH_URL: 'https://user:pass@daap.example' }),
    /INVALID_OR_INSECURE/,
  );
  assert.throws(
    () => resolveTrustedOrigins({ ...productionEnv, BETTER_AUTH_TRUSTED_ORIGINS: 'https://evil.example/path' }),
    /TRUSTED_ORIGIN_INVALID_OR_INSECURE/,
  );
  assert.deepEqual(
    resolveTrustedOrigins({ ...productionEnv, BETTER_AUTH_URL: 'https://daap.example/' }),
    ['https://daap.example', 'https://www.daap.example'],
  );
});

test('development defaults to localhost and only allows insecure HTTP for loopback hosts', () => {
  assert.equal(resolveAuthBaseUrl({ NODE_ENV: 'development' }), 'http://localhost:3000');
  assert.equal(isSafeWebhookEndpoint('http://localhost:4010/mock', { NODE_ENV: 'development' }), true);
  assert.equal(isSafeWebhookEndpoint('http://192.0.2.10/mock', { NODE_ENV: 'development' }), false);
  assert.equal(isSafeWebhookEndpoint('http://localhost/mock', { NODE_ENV: 'production' }), false);
});

test('webhook endpoints require HTTPS in production and reject URL credentials, queries and fragments', () => {
  assert.equal(isSafeWebhookEndpoint('https://hooks.example/send', productionEnv), true);
  assert.equal(isSafeWebhookEndpoint('http://hooks.example/send', productionEnv), false);
  assert.equal(isSafeWebhookEndpoint('https://user:pass@hooks.example/send', productionEnv), false);
  assert.equal(isSafeWebhookEndpoint('https://hooks.example/send?token=secret', productionEnv), false);
  assert.equal(isSafeWebhookEndpoint('https://hooks.example/send#fragment', productionEnv), false);
  assert.equal(isSafeWebhookEndpoint(undefined, productionEnv), false);
});

test('disabled email provider keeps phone-first cloud auth ready without email delivery', () => {
  const { DAAP_EMAIL_PROVIDER: _provider, DAAP_EMAIL_WEBHOOK_URL: _url, DAAP_EMAIL_WEBHOOK_TOKEN: _token, ...withoutEmailProvider } = productionEnv;
  const implicitDisabled = getCloudConfigStatus(withoutEmailProvider);
  assert.equal(implicitDisabled.authReady, true);
  assert.equal(implicitDisabled.emailDeliveryConfigured, false);
  assert.equal(implicitDisabled.smsDeliveryConfigured, true);
  assert.equal(implicitDisabled.messagingReady, false);

  const explicitDisabled = getCloudConfigStatus({ ...productionEnv, DAAP_EMAIL_PROVIDER: 'disabled' });
  assert.equal(explicitDisabled.authReady, true);
  assert.equal(explicitDisabled.emailDeliveryConfigured, false);
  assert.equal(explicitDisabled.smsDeliveryConfigured, true);
  assert.equal(explicitDisabled.messagingReady, false);
});

test('provider readiness requires both a valid endpoint and a non-empty bearer token', () => {
  const missingSmsToken = getCloudConfigStatus({ ...productionEnv, DAAP_SMS_WEBHOOK_TOKEN: '' });
  assert.equal(missingSmsToken.authReady, true);
  assert.equal(missingSmsToken.smsDeliveryConfigured, false);
  assert.equal(missingSmsToken.messagingReady, false);

  const insecureEmail = getCloudConfigStatus({ ...productionEnv, DAAP_EMAIL_WEBHOOK_URL: 'http://mailer.example/send' });
  assert.equal(insecureEmail.emailDeliveryConfigured, false);
  assert.equal(insecureEmail.messagingReady, false);
});

test('Kavenegar SMS readiness requires an API key and a valid approved template name', () => {
  const kavenegar = getCloudConfigStatus({
    ...productionEnv,
    DAAP_SMS_PROVIDER: 'kavenegar',
    DAAP_SMS_API_KEY: 'kavenegar-test-api-key',
    DAAP_SMS_TEMPLATE: 'daaplogin',
    DAAP_SMS_WEBHOOK_URL: '',
    DAAP_SMS_WEBHOOK_TOKEN: '',
  });
  assert.equal(kavenegar.smsDeliveryConfigured, true);
  assert.equal(kavenegar.messagingReady, true);

  const missingKey = getCloudConfigStatus({
    ...productionEnv,
    DAAP_SMS_PROVIDER: 'kavenegar',
    DAAP_SMS_API_KEY: '',
    DAAP_SMS_TEMPLATE: 'daaplogin',
    DAAP_SMS_WEBHOOK_URL: '',
    DAAP_SMS_WEBHOOK_TOKEN: '',
  });
  assert.equal(missingKey.smsDeliveryConfigured, false);

  const invalidTemplate = getCloudConfigStatus({
    ...productionEnv,
    DAAP_SMS_PROVIDER: 'kavenegar',
    DAAP_SMS_API_KEY: 'kavenegar-test-api-key',
    DAAP_SMS_TEMPLATE: 'DAAP_LOGIN',
    DAAP_SMS_WEBHOOK_URL: '',
    DAAP_SMS_WEBHOOK_TOKEN: '',
  });
  assert.equal(invalidTemplate.smsDeliveryConfigured, false);
});

test('readiness output contains booleans only and never echoes configured secrets or URLs', () => {
  const status = getCloudConfigStatus(productionEnv);
  const serialized = JSON.stringify(status);
  assert.equal(serialized.includes('email-token'), false);
  assert.equal(serialized.includes('sms-token'), false);
  assert.equal(serialized.includes('db.example'), false);
  for (const value of Object.values(status)) assert.equal(typeof value, 'boolean');
});


test('Resend email readiness requires an API key and a syntactically valid sender', () => {
  const resend = getCloudConfigStatus({
    ...productionEnv,
    DAAP_EMAIL_PROVIDER: 'resend',
    DAAP_EMAIL_API_KEY: 're_test_key',
    DAAP_EMAIL_FROM: 'DAAP <no-reply@example.com>',
    DAAP_EMAIL_WEBHOOK_URL: '',
    DAAP_EMAIL_WEBHOOK_TOKEN: '',
  });
  assert.equal(resend.emailDeliveryConfigured, true);
  assert.equal(resend.messagingReady, true);
  assert.equal(isValidEmailSender('DAAP <no-reply@example.com>'), true);
  assert.equal(isValidEmailSender('no-reply@example.com'), true);
  assert.equal(isValidEmailSender('no-reply@example.com\\r\\nBcc:evil@example.com'), false);
  assert.equal(isValidEmailSender('not-an-email'), false);

  const whitespaceKey = getCloudConfigStatus({
    ...productionEnv,
    DAAP_EMAIL_PROVIDER: 'resend',
    DAAP_EMAIL_API_KEY: 're test key',
    DAAP_EMAIL_FROM: 'DAAP <no-reply@example.com>',
  });
  assert.equal(whitespaceKey.emailDeliveryConfigured, false);

  const missingKey = getCloudConfigStatus({
    ...productionEnv,
    DAAP_EMAIL_PROVIDER: 'resend',
    DAAP_EMAIL_API_KEY: '',
    DAAP_EMAIL_FROM: 'no-reply@example.com',
  });
  assert.equal(missingKey.emailDeliveryConfigured, false);
});

test('Gmail SMTP readiness requires an aligned Gmail sender, TLS port, and 16-character App Password', () => {
  const gmail = getCloudConfigStatus({
    ...productionEnv,
    DAAP_EMAIL_PROVIDER: 'gmail',
    DAAP_GMAIL_ADDRESS: 'daap1@gmail.com',
    DAAP_GMAIL_APP_PASSWORD: 'abcdefghijklmnop',
    DAAP_GMAIL_SMTP_PORT: '587',
    DAAP_EMAIL_FROM: 'DAAP <daap1@gmail.com>',
    DAAP_EMAIL_API_KEY: '',
    DAAP_EMAIL_WEBHOOK_URL: '',
    DAAP_EMAIL_WEBHOOK_TOKEN: '',
  });
  assert.equal(gmail.emailDeliveryConfigured, true);
  assert.equal(gmail.messagingReady, true);

  const config = getGmailSmtpConfig({
    DAAP_GMAIL_ADDRESS: 'daap1@gmail.com',
    DAAP_GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
    DAAP_GMAIL_SMTP_PORT: '465',
    DAAP_EMAIL_FROM: 'DAAP <daap1@gmail.com>',
  });
  assert.equal(config.host, 'smtp.gmail.com');
  assert.equal(config.port, 465);
  assert.equal(config.secure, true);
  assert.equal(config.password, 'abcdefghijklmnop');

  assert.equal(getGmailSmtpConfig({
    DAAP_GMAIL_ADDRESS: 'daap1@gmail.com',
    DAAP_GMAIL_APP_PASSWORD: 'abcdefghijklmnop',
    DAAP_GMAIL_SMTP_PORT: '25',
  }), null);

  assert.equal(getGmailSmtpConfig({
    DAAP_GMAIL_ADDRESS: 'daap1@gmail.com',
    DAAP_GMAIL_APP_PASSWORD: 'abcdefghijklmnop',
    DAAP_GMAIL_SMTP_PORT: '587',
    DAAP_EMAIL_FROM: 'other@gmail.com',
  }), null);

  assert.equal(getCloudConfigStatus({
    ...productionEnv,
    DAAP_EMAIL_PROVIDER: 'gmail',
    DAAP_GMAIL_ADDRESS: 'daap1@gmail.com',
    DAAP_GMAIL_APP_PASSWORD: '',
  }).emailDeliveryConfigured, false);
});

test('fixed OTP/password mode requires an isolated staging database and allowlisted test numbers', () => {
  const staging = {
    ...productionEnv,
    DAAP_ENVIRONMENT: 'staging',
    DAAP_ENABLE_TEST_AUTH: 'true',
    DATABASE_URL: 'postgresql://daap:secret@db:5432/daap_staging',
    DAAP_TEST_PHONE_NUMBERS: '+15555550101,+15555550102',
  };
  assert.equal(isStagingTestAuthEnabled(staging), true);
  assert.equal(isStagingTestPhoneAllowed('+15555550101', staging), true);
  assert.equal(isStagingTestPhoneAllowed('+15555550103', staging), false);
  assert.equal(getCloudConfigStatus(staging).stagingTestAuthEnabled, true);
  assert.equal(isStagingTestAuthEnabled({ ...staging, DATABASE_URL: 'postgresql://db/daap' }), false);
  assert.equal(isStagingTestAuthEnabled({ ...staging, DAAP_ENVIRONMENT: 'production' }), false);
  assert.equal(isStagingTestAuthEnabled({ ...staging, DAAP_ENABLE_TEST_AUTH: 'false' }), false);
  assert.equal(isStagingTestAuthEnabled({ ...staging, DAAP_TEST_PHONE_NUMBERS: '+15555550101' }), false);
});


test('staging permits only loopback HTTP for the localhost-only staging tunnel', () => {
  const staging = { DAAP_ENVIRONMENT: 'staging', NODE_ENV: 'production', BETTER_AUTH_URL: 'http://localhost:3001' };
  assert.equal(resolveAuthBaseUrl(staging), 'http://localhost:3001');
  assert.equal(isSafeWebhookEndpoint('http://127.0.0.1:4010/mail', staging), true);
  assert.throws(() => resolveAuthBaseUrl({ ...staging, BETTER_AUTH_URL: 'http://192.0.2.10:3001' }), /INVALID_OR_INSECURE/);
});
