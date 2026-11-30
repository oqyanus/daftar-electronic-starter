const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { evaluateExpression, findCalculationInText, formatCalculationResult } = require('../.test-build/calculator.js');
const { formatCalendarDate } = require('../.test-build/dates.js');
const { createNotebookHtml } = require('../.test-build/exporters.js');
const { isSafeEmbeddedImageDataUrl, normalizeExportFontSize, normalizeExportImageWidth, normalizeExportInkStroke } = require('../.test-build/export-utils.js');
const { composeInlineContent, imageToken, plainTextFromInlineContent, splitInlineContent } = require('../.test-build/inline-content.js');
const { NOTEBOOK_PAGE_STYLES, isNotebookPageStyle } = require('../.test-build/page-styles.js');
const { getUserPreferences, saveUserPreferences } = require('../.test-build/preferences.js');
const { createInkRecognitionRequest, validateNativeInkResult, validateNativeInkModelStatus, requestInkModelStatus, downloadInkModel } = require('../.test-build/ink-recognition.js');
const { parsePlanPriceInput } = require('../.test-build/server/plan-pricing.js');
const { addCalendarMonthsUtc, calculateSubscriptionEndAt } = require('../.test-build/server/subscription-period.js');
const { parseCurrencyInput, parseExchangeRateInput } = require('../.test-build/server/finance-validation.js');
const { parsePaymentProviderInput } = require('../.test-build/server/payment-provider-validation.js');
const { parseSandboxPaymentStartInput, parseSandboxPaymentDecision, createSandboxPaymentIdempotencyKey, isPositiveDecimalAmount, isSandboxPaymentMetadata, createSandboxPaymentReference } = require('../.test-build/server/sandbox-payments.js');
const { isBulkInvitationConfigured } = require('../.test-build/server/bulk-import-invitations.js');
const { validatePasswordRotationPayload } = require('../.test-build/server/password-rotation.js');
const { normalizeImportPhone, validateBulkImportRows } = require('../.test-build/server/bulk-import-validation.js');
const { validateXlsxZipArchive } = require('../.test-build/xlsx-import.js');
const { zipSync, strToU8 } = require('fflate');


test('subscription periods add calendar months safely at month end', () => {
  assert.equal(addCalendarMonthsUtc(new Date('2027-01-31T12:30:00.000Z'), 1).toISOString(), '2027-02-28T12:30:00.000Z');
  assert.equal(addCalendarMonthsUtc(new Date('2028-01-31T12:30:00.000Z'), 1).toISOString(), '2028-02-29T12:30:00.000Z');
  assert.equal(addCalendarMonthsUtc(new Date('2027-11-30T12:30:00.000Z'), 3).toISOString(), '2028-02-29T12:30:00.000Z');
  assert.equal(calculateSubscriptionEndAt(new Date('2027-01-01T00:00:00.000Z'), { durationDays: 5, durationMonths: null, trialDays: 5 }).toISOString(), '2027-01-06T00:00:00.000Z');
  assert.equal(calculateSubscriptionEndAt(new Date('2027-01-01T00:00:00.000Z'), { durationDays: null, durationMonths: null, trialDays: 0 }), null);
});

test('admin plan price validation preserves decimal strings and rejects unsafe precision', () => {
  assert.deepEqual(parsePlanPriceInput({ currencyCode: ' irr ', amount: '1250000' }), {
    currencyCode: 'IRR', amount: '1250000',
  });
  assert.deepEqual(parsePlanPriceInput({ currencyCode: 'usdt', amount: '12.345678' }), {
    currencyCode: 'USDT', amount: '12.345678',
  });
  assert.deepEqual(parsePlanPriceInput({ currencyCode: 'irt', amount: '0' }), {
    currencyCode: 'IRT', amount: '0',
  });
  for (const value of [
    { currencyCode: 'USDT', amount: '-1' },
    { currencyCode: 'USDT', amount: '1.1234567' },
    { currencyCode: 'USDT', amount: '100000000000000' },
    { currencyCode: 'U', amount: '1' },
    { currencyCode: 'USDT', amount: '1e6' },
    { currencyCode: 'USDT', amount: '1,000' },
  ]) {
    assert.equal(parsePlanPriceInput(value), null);
  }
  assert.equal(parsePlanPriceInput(null), null);
});

test('admin plan pricing writes are admin-guarded and use the unique plan-currency key', () => {
  const priceRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/plans/[id]/prices/route.ts'), 'utf8');
  const planRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/plans/[id]/route.ts'), 'utf8');
  const panel = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  const panels = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  assert.match(priceRoute, /getPanelActor\(\)/);
  assert.match(priceRoute, /isPanelAdmin\(\)/);
  assert.match(priceRoute, /parsePlanPriceInput/);
  assert.match(priceRoute, /onConflictDoUpdate/);
  assert.match(priceRoute, /planPrices\.planId, planPrices\.currencyCode/);
  assert.match(planRoute, /isPanelAdmin\(\)/);
  assert.match(planRoute, /durationDays/);
  assert.match(planRoute, /features/);
  assert.match(panel, /savePlanPrice/);
  assert.match(panel, /updatePlan/);
  assert.match(panel, /data\.currencies\.map/);
  assert.match(panels, /from\(currencies\)/);
});


test('currency validation normalizes codes and enforces safe metadata limits', () => {
  assert.deepEqual(parseCurrencyInput({
    code: ' irr ', name: 'ریال ایران', symbol: 'ریال', kind: 'fiat', decimalPlaces: 0,
  }), { code: 'IRR', name: 'ریال ایران', symbol: 'ریال', kind: 'fiat', decimalPlaces: 0 });
  assert.deepEqual(parseCurrencyInput({
    code: 'usdt', name: 'Tether USD', symbol: 'USDT', kind: 'crypto', decimalPlaces: 6,
  }), { code: 'USDT', name: 'Tether USD', symbol: 'USDT', kind: 'crypto', decimalPlaces: 6 });
  for (const value of [
    { code: 'US', name: 'Dollar', symbol: '$', kind: 'fiat', decimalPlaces: 2 },
    { code: 'USDT', name: 'x'.repeat(81), symbol: '$', kind: 'fiat', decimalPlaces: 2 },
    { code: 'USDT', name: 'Tether', symbol: '$'.repeat(13), kind: 'crypto', decimalPlaces: 2 },
    { code: 'USDT', name: 'Tether', symbol: '$', kind: 'other', decimalPlaces: 2 },
    { code: 'USDT', name: 'Tether', symbol: '$', kind: 'crypto', decimalPlaces: 13 },
    { code: 'USDT', name: 'Tether', symbol: '$', kind: 'crypto', decimalPlaces: 2.5 },
  ]) assert.equal(parseCurrencyInput(value), null);
  assert.equal(parseCurrencyInput(null), null);
});

test('exchange rates preserve decimal strings and reject invalid precision, zero and same-currency pairs', () => {
  assert.deepEqual(parseExchangeRateInput({
    baseCurrencyCode: ' irr ', quoteCurrencyCode: 'usdt', rate: '42000.1234567890',
  }), { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USDT', rate: '42000.1234567890' });
  assert.deepEqual(parseExchangeRateInput({
    baseCurrencyCode: 'USD', quoteCurrencyCode: 'EUR', rate: '0.91',
  }), { baseCurrencyCode: 'USD', quoteCurrencyCode: 'EUR', rate: '0.91' });
  for (const value of [
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'IRR', rate: '1' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '0' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '0.000000' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '-1' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '1.12345678901' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '100000000000000' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'USD', rate: '1e6' },
    { baseCurrencyCode: 'IRR', quoteCurrencyCode: 'U', rate: '1' },
  ]) assert.equal(parseExchangeRateInput(value), null);
  assert.equal(parseExchangeRateInput(null), null);
});

test('currency and exchange-rate endpoints require admin access and preserve rate history', () => {
  const createCurrency = fs.readFileSync(path.join(__dirname, '../app/api/admin/currencies/route.ts'), 'utf8');
  const updateCurrency = fs.readFileSync(path.join(__dirname, '../app/api/admin/currencies/[code]/route.ts'), 'utf8');
  const rates = fs.readFileSync(path.join(__dirname, '../app/api/admin/currency-rates/route.ts'), 'utf8');
  const panels = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  for (const route of [createCurrency, updateCurrency, rates]) {
    assert.match(route, /getPanelActor\(\)/);
    assert.match(route, /isPanelAdmin\(\)/);
    assert.match(route, /writePanelAudit/);
  }
  assert.match(createCurrency, /parseCurrencyInput/);
  assert.match(updateCurrency, /code === 'IRR'/);
  assert.match(updateCurrency, /currencyExchangeRates/);
  assert.match(rates, /parseExchangeRateInput/);
  assert.match(rates, /eq\(currencies\.enabled, true\)/);
  assert.match(rates, /set\(\{ enabled: false \}\)/);
  assert.match(rates, /source: 'admin'/);
  assert.match(panels, /currencyExchangeRates/);
  assert.match(panels, /orderBy\(desc\(currencyExchangeRates\.validAt\)\)/);
  assert.match(dashboard, /ارزها و نرخ‌ها/);
  assert.match(dashboard, /createCurrency/);
  assert.match(dashboard, /createExchangeRate/);
  assert.match(dashboard, /data\.currencies\.filter\(currency=>currency\.enabled\)/);
  assert.match(panels, /innerJoin\(currencies, eq\(planPrices\.currencyCode, currencies\.code\)\)/);
  assert.match(panels, /eq\(currencies\.enabled, true\)/);
});


test('payment provider validation normalizes metadata and restricts currencies and provider types', () => {
  assert.deepEqual(parsePaymentProviderInput({
    code: ' ZarinPal ', title: 'زرین‌پال', market: 'domestic',
    providerType: 'gateway', supportedCurrencies: ['irr', 'irt'], network: '',
  }), {
    code: 'zarinpal', title: 'زرین‌پال', market: 'domestic',
    providerType: 'gateway', supportedCurrencies: ['IRR', 'IRT'], network: null,
  });
  assert.deepEqual(parsePaymentProviderInput({
    code: 'usdt-wallet', title: 'کیف پول تتر', market: 'crypto',
    providerType: 'blockchain', supportedCurrencies: ['USDT'], network: 'TRC20',
  }), {
    code: 'usdt-wallet', title: 'کیف پول تتر', market: 'crypto',
    providerType: 'blockchain', supportedCurrencies: ['USDT'], network: 'TRC20',
  });
  assert.deepEqual(parsePaymentProviderInput({
    code: 'daap-sandbox', title: 'درگاه آزمایشی داپ', market: 'domestic',
    providerType: 'sandbox', supportedCurrencies: ['IRR'], network: '',
  }), {
    code: 'daap-sandbox', title: 'درگاه آزمایشی داپ', market: 'domestic',
    providerType: 'sandbox', supportedCurrencies: ['IRR'], network: null,
  });
  for (const value of [
    { code: 'x', title: 'Gateway', market: 'domestic', providerType: 'gateway', supportedCurrencies: ['IRR'] },
    { code: 'gateway', title: 'x', market: 'domestic', providerType: 'gateway', supportedCurrencies: ['IRR'] },
    { code: 'gateway', title: 'Gateway', market: 'unknown', providerType: 'gateway', supportedCurrencies: ['IRR'] },
    { code: 'gateway', title: 'Gateway', market: 'domestic', providerType: 'redirect', supportedCurrencies: ['IRR'] },
    { code: 'gateway', title: 'Gateway', market: 'domestic', providerType: 'gateway', supportedCurrencies: [] },
    { code: 'gateway', title: 'Gateway', market: 'domestic', providerType: 'gateway', supportedCurrencies: ['IRR', 'IRR'] },
    { code: 'gateway', title: 'Gateway', market: 'domestic', providerType: 'gateway', supportedCurrencies: ['invalid code'] },
    { code: 'gateway', title: 'Gateway', market: 'domestic', providerType: 'gateway', supportedCurrencies: ['IRR'], network: 'n'.repeat(41) },
  ]) assert.equal(parsePaymentProviderInput(value), null);
  assert.equal(parsePaymentProviderInput(null), null);
});

test('payment provider catalog endpoints are admin-guarded and do not accept secret credentials', () => {
  const createRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/payment-providers/route.ts'), 'utf8');
  const updateRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/payment-providers/[id]/route.ts'), 'utf8');
  const panels = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  for (const route of [createRoute, updateRoute]) {
    assert.match(route, /getPanelActor\(\)/);
    assert.match(route, /isPanelAdmin\(\)/);
    assert.match(route, /writePanelAudit/);
  }
  assert.match(createRoute, /parsePaymentProviderInput/);
  assert.match(createRoute, /eq\(currencies\.enabled, true\)/);
  assert.match(createRoute, /enabled: false/);
  assert.match(createRoute, /publicConfig: \{\}/);
  assert.match(updateRoute, /typeof \(body as Record<string, unknown>\)\.enabled/);
  assert.match(panels, /paymentProviders/);
  assert.match(panels, /providers: providerRows/);
  assert.match(dashboard, /درگاه‌های پرداخت/);
  assert.match(dashboard, /createPaymentProvider/);
  assert.match(dashboard, /supportedCurrencies/);
  assert.match(dashboard, /کلید خصوصی، رمز درگاه و توکن/);
});


test('bulk import phone normalization supports Iranian digits and E.164 without guessing malformed values', () => {
  assert.equal(normalizeImportPhone('09121234567'), '+989121234567');
  assert.equal(normalizeImportPhone('۹۱۲۱۲۳۴۵۶۷'), '+989121234567');
  assert.equal(normalizeImportPhone('۰۰۹۸۹۱۲۱۲۳۴۵۶۷'), '+989121234567');
  assert.equal(normalizeImportPhone('+44 7911 123456'), '+447911123456');
  assert.equal(normalizeImportPhone('0912ABC4567'), null);
  assert.equal(normalizeImportPhone('12345'), null);
  assert.equal(normalizeImportPhone(null), null);
});

test('bulk import row validation detects invalid data and duplicate phones or emails inside a file', () => {
  const rows = validateBulkImportRows([
    { name: 'کاربر اول', mobile: '09121234567', email: 'one@example.com', rowNumber: 4 },
    { name: 'کاربر دوم', mobile: '۰۹۱۲۱۲۳۴۵۶۷', email: 'two@example.com', rowNumber: 8 },
    { name: 'کاربر سوم', mobile: '09351234567', email: 'one@example.com' },
    { name: 'الف', mobile: 'نامعتبر' },
    { name: 'کاربر چهارم', mobile: '09351234568', email: 'bad email' },
  ]);
  assert.equal(rows[0].status, 'ready');
  assert.equal(rows[0].phoneNumber, '+989121234567');
  assert.equal(rows[0].rowNumber, 4);
  assert.equal(rows[1].status, 'duplicate');
  assert.match(rows[1].issues.join(' '), /شماره موبایل در همین فایل تکراری است/);
  assert.equal(rows[2].status, 'duplicate');
  assert.match(rows[2].issues.join(' '), /ایمیل در همین فایل تکراری است/);
  assert.equal(rows[3].status, 'invalid');
  assert.equal(rows[4].status, 'invalid');
  assert.throws(() => validateBulkImportRows([]), /بین ۱ تا ۱۰۰۰/);
  assert.throws(() => validateBulkImportRows(Array(1001).fill({ name: 'کاربر', mobile: '09121234567' })), /بین ۱ تا ۱۰۰۰/);
});

test('XLSX ZIP preflight accepts a small archive and rejects unsafe paths or malformed ZIP bytes', () => {
  const safe = zipSync({
    'xl/workbook.xml': strToU8('<workbook/>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet/>'),
  });
  assert.doesNotThrow(() => validateXlsxZipArchive(safe));
  const traversal = zipSync({ '../outside.xml': strToU8('not allowed') });
  assert.throws(() => validateXlsxZipArchive(traversal), /مسیر یکی از فایل‌های داخلی/);
  assert.throws(() => validateXlsxZipArchive(strToU8('not a zip')), /فایل انتخاب‌شده/);
});

test('bulk import preview is admin-only and records aggregate counts without creating users or storing rows', () => {
  const route = fs.readFileSync(path.join(__dirname, '../app/api/admin/imports/preview/route.ts'), 'utf8');
  const panel = fs.readFileSync(path.join(__dirname, '../components/AdminBulkImport.tsx'), 'utf8');
  const adminPage = fs.readFileSync(path.join(__dirname, '../app/admin/page.tsx'), 'utf8');
  assert.match(route, /getPanelActor\(\)/);
  assert.match(route, /isPanelAdmin\(\)/);
  assert.match(route, /validateBulkImportRows/);
  assert.match(route, /status: 'previewed'/);
  assert.match(route, /createdCount: 0/);
  assert.match(route, /accountCreationImplemented: true/);
  assert.match(route, /canCreateAccounts/);
  assert.match(route, /writePanelAudit/);
  assert.doesNotMatch(route, /db\.insert\(user\)/);
  const reportBlock = route.slice(route.indexOf('const report ='), route.indexOf('const jobId'));
  assert.doesNotMatch(reportBlock, /phoneNumber|inputMobile|email|name|rows/);
  assert.doesNotMatch(route, /sendOTP|deliverWebhook/);
  assert.match(route, /isBulkInvitationConfigured/);
  assert.match(panel, /parseXlsxImportFile/);
  assert.match(panel, /\.xlsx/);
  assert.match(panel, /executeImport/);
  assert.match(adminPage, /readiness\.smsDeliveryConfigured/);
  assert.match(adminPage, /readiness\.emailDeliveryConfigured/);
});


test('forced password rotation validation enforces current password, minimum length and safe input', () => {
  assert.deepEqual(validatePasswordRotationPayload({
    currentPassword: 'temporary-password-2026',
    newPassword: 'a-strong-new-password-2026',
  }), {
    ok: true,
    value: {
      currentPassword: 'temporary-password-2026',
      newPassword: 'a-strong-new-password-2026',
    },
  });
  assert.equal(validatePasswordRotationPayload({
    currentPassword: 'temporary-password-2026',
    newPassword: 'temporary-password-2026',
  }).ok, false);
  assert.equal(validatePasswordRotationPayload({
    currentPassword: 'temporary-password-2026',
    newPassword: 'short',
  }).ok, false);
  assert.equal(validatePasswordRotationPayload({
    currentPassword: '',
    newPassword: 'a-strong-new-password-2026',
  }).ok, false);
  assert.equal(validatePasswordRotationPayload({
    currentPassword: 'temporary-password-2026',
    newPassword: 'new-password-with-control-\u0001-char',
  }).ok, false);
  assert.equal(validatePasswordRotationPayload({
    currentPassword: 'temporary-password-2026',
    newPassword: 'x'.repeat(129),
  }).ok, false);
  assert.equal(validatePasswordRotationPayload(null).ok, false);
  const firstOtpPassword = validatePasswordRotationPayload({
    newPassword: 'phone-verified-personal-password',
  }, false);
  assert.equal(firstOtpPassword.ok, true);
  if (firstOtpPassword.ok) {
    assert.deepEqual(firstOtpPassword.value, { newPassword: 'phone-verified-personal-password' });
  }
  assert.equal(validatePasswordRotationPayload({ newPassword: 'short' }, false).ok, false);
});

test('forced password rotation is server-owned, gates cloud access, and revokes other sessions', () => {
  const schema = fs.readFileSync(path.join(__dirname, '../lib/server/schema.ts'), 'utf8');
  const auth = fs.readFileSync(path.join(__dirname, '../lib/server/auth.ts'), 'utf8');
  const authorization = fs.readFileSync(path.join(__dirname, '../lib/server/authorization.ts'), 'utf8');
  const guards = fs.readFileSync(path.join(__dirname, '../lib/server/panel-guards.ts'), 'utf8');
  const route = fs.readFileSync(path.join(__dirname, '../app/api/account/password/force-change/route.ts'), 'utf8');
  const cloud = fs.readFileSync(path.join(__dirname, '../app/api/cloud/documents/route.ts'), 'utf8');
  const accountPage = fs.readFileSync(path.join(__dirname, '../app/account/page.tsx'), 'utf8');
  const adminPage = fs.readFileSync(path.join(__dirname, '../app/admin/page.tsx'), 'utf8');
  const migration = fs.readFileSync(path.join(__dirname, '../migrations/0002_force_password_change.sql'), 'utf8');
  const runner = fs.readFileSync(path.join(__dirname, '../scripts/migrate.mjs'), 'utf8');

  assert.match(schema, /mustChangePassword: boolean\('must_change_password'\)\.notNull\(\)\.default\(false\)/);
  assert.ok(schema.includes("contactEmail: text('contact_email')"));
  assert.ok(schema.includes("contactEmailUnique: uniqueIndex('user_contact_email_uq')"));
  assert.match(auth, /mustChangePassword:[\s\S]*?input: false/);
  assert.match(authorization, /isPasswordChangeRequired/);
  assert.match(authorization, /account\.mustChangePassword/);
  assert.match(guards, /account\.mustChangePassword/);
  assert.match(route, /auth\.api\.changePassword/);
  assert.match(route, /auth\.api\.setPassword/);
  assert.match(route, /authAccount\.providerId, 'credential'/);
  assert.match(authorization, /hasCredentialPassword/);
  assert.match(route, /revokeOtherSessions: true/);
  assert.match(route, /mustChangePassword: false/);
  assert.match(route, /account\.password_rotated/);
  assert.doesNotMatch(route, /console\.(log|error).*Password|password.*console\.(log|error)/i);
  assert.match(cloud, /PASSWORD_CHANGE_REQUIRED/);
  assert.match(accountPage, /ForcedPasswordChangePanel/);
  assert.match(adminPage, /ForcedPasswordChangePanel/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false/);
  assert.match(runner, /0002_force_password_change\.sql/);
});


test('bulk SMS invitation readiness requires database, auth, SMS webhook and a dedicated template', () => {
  const configured = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://daap:secret@db.example.com:5432/daap',
    BETTER_AUTH_SECRET: 'a'.repeat(48),
    BETTER_AUTH_URL: 'https://daap.example.com',
    BETTER_AUTH_TRUSTED_ORIGINS: 'https://admin.daap.example.com',
    DAAP_SMS_WEBHOOK_URL: 'https://sms.example.com/send',
    DAAP_SMS_WEBHOOK_TOKEN: 'provider-token',
    DAAP_SMS_IMPORT_TEMPLATE: 'daap-initial-invitation',
  };
  assert.equal(isBulkInvitationConfigured(configured), true);
  assert.equal(isBulkInvitationConfigured({ ...configured, DAAP_SMS_IMPORT_TEMPLATE: '' }), false);
  assert.equal(isBulkInvitationConfigured({ ...configured, DAAP_SMS_WEBHOOK_URL: 'http://sms.example.com/send' }), false);
  assert.equal(isBulkInvitationConfigured({ ...configured, DATABASE_URL: '' }), false);
});

test('bulk invitation execution is admin-only, bounded, OTP-based and forces a personal password', () => {
  const execute = fs.readFileSync(path.join(__dirname, '../app/api/admin/imports/execute/route.ts'), 'utf8');
  const invite = fs.readFileSync(path.join(__dirname, '../lib/server/bulk-import-invitations.ts'), 'utf8');
  const preview = fs.readFileSync(path.join(__dirname, '../app/api/admin/imports/preview/route.ts'), 'utf8');
  const schema = fs.readFileSync(path.join(__dirname, '../lib/server/schema.ts'), 'utf8');
  const runner = fs.readFileSync(path.join(__dirname, '../scripts/migrate.mjs'), 'utf8');
  const contactMigration = fs.readFileSync(path.join(__dirname, '../migrations/0003_user_contact_email.sql'), 'utf8');
  const passwordPanel = fs.readFileSync(path.join(__dirname, '../components/ForcedPasswordChangePanel.tsx'), 'utf8');

  assert.match(execute, /getPanelActor\(\)/);
  assert.match(execute, /isPanelAdmin\(\)/);
  assert.match(execute, /isTrustedRequest/);
  assert.match(execute, /bulk_user_import_enabled/);
  assert.match(execute, /MAX_EXECUTION_ROWS = 100/);
  assert.match(execute, /mustChangePassword: true/);
  assert.match(execute, /phoneNumberVerified: false/);
  assert.match(execute, /contactEmail/);
  assert.match(execute, /phoneOtpRequired: true/);
  assert.match(execute, /sendBulkInvitation/);
  assert.doesNotMatch(execute, /temporaryPassword|tempPassword|newPassword|randomBytes/);
  assert.match(invite, /DAAP_SMS_IMPORT_TEMPLATE/);
  assert.match(invite, /loginUrl/);
  assert.doesNotMatch(invite, /password:|code:/);
  assert.match(preview, /accountCreationImplemented: true/);
  assert.match(preview, /accountCreationFeatureEnabled && bulkInvitationConfigured/);
  assert.match(schema, /contactEmail: text\('contact_email'\)/);
  assert.match(contactMigration, /ADD COLUMN IF NOT EXISTS contact_email text/);
  assert.match(contactMigration, /CREATE UNIQUE INDEX IF NOT EXISTS user_contact_email_uq/);
  assert.match(execute, /emailVerified: true/);
  assert.ok(execute.includes('@phone.daap.invalid'));
  assert.ok(preview.includes('inArray(user.contactEmail, emails)'));
  assert.match(runner, /0003_user_contact_email\.sql/);
  assert.match(passwordPanel, /requiresCurrentPassword/);
  assert.match(passwordPanel, /loginIdentifier/);
});


test('admin import history reports SMS invitations and keeps imported login/contact emails distinct', () => {
  const panels = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  const importPanel = fs.readFileSync(path.join(__dirname, '../components/AdminBulkImport.tsx'), 'utf8');
  const schema = fs.readFileSync(path.join(__dirname, '../lib/server/schema.ts'), 'utf8');

  assert.ok(panels.includes('contactEmail: user.contactEmail'));
  assert.ok(panels.includes('phoneNumberVerified: user.phoneNumberVerified'));
  assert.ok(panels.includes('mustChangePassword: user.mustChangePassword'));
  assert.ok(panels.includes('report: bulkImportJobs.report'));
  assert.ok(dashboard.includes('contactEmail:string|null'));
  assert.ok(dashboard.includes('ایمیل تماس'));
  assert.ok(dashboard.includes('نیازمند تغییر رمز'));
  assert.ok(importPanel.includes('report: Record<string, unknown>'));
  assert.ok(importPanel.includes("reportNumber(item.report, 'invitedCount')"));
  assert.ok(importPanel.includes("reportNumber(item.report, 'invitationDeliveryFailures')"));
  assert.ok(importPanel.includes('دعوت ارسال‌شده'));
  assert.ok(importPanel.includes('ارسال ناموفق'));
  assert.ok(schema.includes("contactEmail: text('contact_email')"));
});

test('admin bulk-import toggle requires server readiness and uses the audited settings API', () => {
  const adminPage = fs.readFileSync(path.join(__dirname, '../app/admin/page.tsx'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  const importPanel = fs.readFileSync(path.join(__dirname, '../components/AdminBulkImport.tsx'), 'utf8');
  const settingsRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/settings/route.ts'), 'utf8');

  assert.ok(adminPage.includes("isBulkInvitationConfigured()"));
  assert.ok(adminPage.includes("bulkInvitationConfigured={isBulkInvitationConfigured()}"));
  assert.ok(dashboard.includes("bulkInvitationConfigured={bulkInvitationConfigured}"));
  assert.ok(dashboard.includes("bulkImportEnabled={data.settings.find"));
  assert.ok(importPanel.includes("key: 'bulk_user_import_enabled'"));
  assert.ok(importPanel.includes("fetch('/api/admin/settings'"));
  assert.ok(importPanel.includes("if (nextValue && !bulkInvitationConfigured)"));
  assert.ok(importPanel.includes("window.confirm("));
  assert.ok(importPanel.includes("featureEnabled ? 'توقف ورود گروهی' : 'فعال‌سازی ورود گروهی'"));
  assert.ok(settingsRoute.includes("isPanelAdmin()"));
  assert.ok(settingsRoute.includes("writePanelAudit"));
  assert.ok(settingsRoute.includes("systemSettings"));
});

test('calculator respects precedence and Persian digits', () => {
  assert.equal(evaluateExpression('۱۲۵ + ۷۵ × ۳'), 350);
  assert.equal(evaluateExpression('(۱۲۵ + ۷۵) × ۳'), 600);
  assert.equal(evaluateExpression('2^3^2'), 512);
  assert.equal(evaluateExpression('10 / 0'), null);
  assert.equal(formatCalculationResult(350), '۳۵۰');
});

test('last calculation in a note can be detected without changing its source text', () => {
  const detected = findCalculationInText('هزینه\n۱۲۵ + ۷۵ × ۳ =');
  assert.deepEqual(detected, { expression: '۱۲۵ + ۷۵ × ۳', result: 350 });
});

test('calendar formatter returns a selected-calendar date', () => {
  for (const calendar of ['persian', 'gregorian', 'islamic']) {
    const formatted = formatCalendarDate('2026-11-21', calendar);
    assert.ok(formatted.length > 3);
    assert.notEqual(formatted, '—');
  }
});

test('inline image tokens round-trip and remain separate from text', () => {
  const image = { id: 'img1', name: 'sample.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,AA==', widthPercent: 50 };
  const raw = `قبل ${imageToken(image.id)} بعد`;
  const parts = splitInlineContent(raw, [image]);
  assert.equal(parts.length, 3);
  assert.equal(composeInlineContent(parts), raw);
  assert.equal(plainTextFromInlineContent(raw), 'قبل بعد');
});


test('notebook paper styles include English two-line and three-line templates', () => {
  const ids = NOTEBOOK_PAGE_STYLES.map((style) => style.id);
  assert.ok(ids.includes('english-two-line'));
  assert.ok(ids.includes('english-three-line'));
  assert.equal(isNotebookPageStyle('ruled'), true);
  assert.equal(isNotebookPageStyle('english-two-line'), true);
  assert.equal(isNotebookPageStyle('english-three-line'), true);
  assert.equal(isNotebookPageStyle('not-a-style'), false);
});


test('screen paper color preference is validated and remains independent', () => {
  const values = new Map();
  global.window = {
    localStorage: {
      getItem: (key) => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, value),
    },
  };
  try {
    const storageKey = 'daftar-electronic-user-preferences';
    values.set(storageKey, JSON.stringify({ calendar: 'persian', paperColor: '#f0f7ff', homeTheme: 'mint', savedAt: '2026-11-21T00:00:00.000Z' }));
    assert.equal(getUserPreferences().paperColor, '#f0f7ff');
    assert.equal(getUserPreferences().homeTheme, 'mint');

    saveUserPreferences({ calendar: 'persian', paperColor: '#f0faf4', homeTheme: 'mint', savedAt: '2026-11-21T00:01:00.000Z' });
    assert.equal(getUserPreferences().paperColor, '#f0faf4');
    assert.equal(getUserPreferences().homeTheme, 'mint');

    values.set(storageKey, JSON.stringify({ calendar: 'persian', paperColor: 'not-a-color', savedAt: '2026-11-21T00:00:00.000Z' }));
    assert.equal(getUserPreferences().paperColor, '#fffefa');
  } finally {
    delete global.window;
  }
});


test('English handwriting guides use 12.7mm baseline spacing and the bookshelf displays two covered notebooks per row', () => {
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  const twoLineRules = [...css.matchAll(/\.paper-a4\[data-page-style="english-two-line"\] \{([\s\S]*?)\n\}/g)];
  const threeLineRules = [...css.matchAll(/\.paper-a4\[data-page-style="english-three-line"\] \{([\s\S]*?)\n\}/g)];
  const twoLine = twoLineRules.at(-1);
  const threeLine = threeLineRules.at(-1);
  assert.ok(twoLine && twoLine[1].includes('transparent 1px 48px') && twoLine[1].includes('background-size: 100% 64px'));
  assert.ok(threeLine && threeLine[1].includes('transparent 1px 24px') && threeLine[1].includes('transparent 25px 48px'));
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  assert.match(css, /\.library-home \.book-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 14px 12px; \}/);
  assert.match(css, /\.shell\.preview-desktop \.workspace\.library-home \{\s*grid-template-columns: minmax\(390px, 470px\) minmax\(0, 1fr\);/s);
  assert.match(css, /\.notebook-cover \{[\s\S]*?aspect-ratio: \.76 \/ 1;/);
  assert.match(app, /<span className=\"notebook-cover\">[\s\S]*?notebook-cover-center/);
  assert.match(css, /\.shell\.preview-mobile \.workspace\.library-home \.editor \{ display: none; \}/);
  assert.match(css, /\.library-home \.editor-empty \{[\s\S]*?min-height: 560px;/);
  assert.match(css, /@media print\s*\{\s*\.paper-a4\s*\{\s*background-color: #ffffff !important/s);
});

test('persistent storage explanation states when, why, and its limits in plain Persian', () => {
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  assert.match(app, /پس از ساخت اولین دفتر \(یا همین حالا، اگر قبلاً دفتر ساخته‌ای\)/);
  assert.match(app, /هنگام کمبود فضای دستگاه/);
  assert.match(app, /درخواست نگهداری/);
  assert.match(app, /این کار جای پشتیبان‌گیری را نمی‌گیرد/);
  assert.doesNotMatch(app, /درخواست حافظه پایدار|محافظت از دفترها/);
});

test('complete notebook covers are compact and centered on the bookshelf', () => {
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  assert.match(css, /\.library-home \.notebook-cover \{[\s\S]*?width: min\(100%, 108px\);[\s\S]*?max-width: 108px;[\s\S]*?aspect-ratio: \.76 \/ 1;[\s\S]*?margin-inline: auto;/);
  assert.match(css, /@media \(max-width: 850px\) \{[\s\S]*?\.library-home \.notebook-cover \{ width: min\(100%, 92px\)/);
  assert.match(css, /@media \(max-width: 390px\) \{[\s\S]*?\.library-home \.notebook-cover \{ width: min\(100%, 84px\)/);
});

test('mobile royal-blue theme, dark history controls and smaller active-book icon are present', () => {
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  assert.match(css, /@media\s*\(max-width:\s*850px\)[\s\S]*?background:\s*#061a38\s*!important/s);
  assert.match(css, /\.page-actions \.history-toolbar-button[\s\S]*?background:\s*linear-gradient\(145deg,\s*#174b80,\s*#071f44\)\s*!important/s);
  assert.match(css, /\.notebook-card\.selected \.notebook-cover-emblem[\s\S]*?color:\s*#075b35\s*!important/s);
  assert.match(app, /notebook-cover-center"><img className="notebook-cover-logo"/);
  assert.doesNotMatch(app, /notebook-cover-emblem"><NotebookIcon/);
  assert.match(css, /\.notebook-cover-center > \.notebook-cover-logo[\s\S]*?margin:0 auto 2px/);
});


test('mobile preview shell remains royal blue even when previewed on a wide desktop viewport', () => {
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  const marker = 'DAAP 0.4.9 — the mobile preview can be selected on a wide desktop viewport.';
  const patchAt = css.lastIndexOf(marker);
  assert.ok(patchAt >= 0, 'mobile preview theme override is present');
  const patch = css.slice(patchAt);
  assert.match(patch, /\.shell\.preview-mobile\s*\{[\s\S]*?background-color:\s*#061a38\s*!important;/);
  assert.match(patch, /\.shell\.preview-mobile\s*\{[\s\S]*?background-image:[\s\S]*?linear-gradient\(148deg,\s*#123d70/);
  assert.match(patch, /\.shell\.preview-mobile \.topbar,[\s\S]*?\.shell\.preview-mobile \.welcome,[\s\S]*?\{\s*background:\s*transparent\s*!important;/);
  assert.doesNotMatch(patch.match(/\.shell\.preview-mobile\s*\{([\s\S]*?)\n\}/)?.[1] || '', /background:\s*var\(--bg\)/);
});


test('digital ink recognition request preserves timed vector strokes and selected language', () => {
  const request = createInkRecognitionRequest({
    requestId: 'req-1', pageId: 'page-1', language: 'fa', preContext: 'متن قبلی',
    strokes: [
      { id: 's1', color: '#112233', width: 3, points: [{ x: 12.2, y: 21.8, t: 0 }, { x: 15.7, y: 26.1, t: 45 }] },
      { id: 's2', color: '#112233', width: 3, points: [{ x: 35, y: 42 }] },
    ],
  });
  assert.equal(request.language, 'fa');
  assert.deepEqual(request.writingArea, { width: 1000, height: 1414 });
  assert.equal(request.strokes.length, 2);
  assert.equal(request.lines.length, 1);
  assert.deepEqual(request.strokes[0].points, [{ x: 12, y: 22, t: 0 }, { x: 16, y: 26, t: 45 }]);
  assert.ok(request.strokes[1].points[0].t >= 45);
  assert.equal(request.preContext, 'متن قبلی');
});

test('digital ink recognition result validation rejects malformed or unrelated messages', () => {
  assert.equal(validateNativeInkResult({ type: 'daap:ink-recognition-result', requestId: 'r', pageId: 'p', language: 'en-US', text: 'hello', candidates: ['hello'] }), true);
  assert.equal(validateNativeInkResult({ type: 'daap:ink-recognition-result', requestId: 'r', pageId: 'p', language: 'xx', text: 'hello' }), false);
  assert.equal(validateNativeInkResult({ type: 'other', requestId: 'r', pageId: 'p', language: 'fa' }), false);
});

test('native handwriting model status accepts only supported languages and states', () => {
  assert.equal(validateNativeInkModelStatus({
    type: 'daap:ink-model-status', requestId: 'status-1', language: 'fa', state: 'ready',
  }), true);
  assert.equal(validateNativeInkModelStatus({
    type: 'daap:ink-model-status', requestId: 'status-2', language: 'en-US', state: 'downloading',
  }), true);
  assert.equal(validateNativeInkModelStatus({
    type: 'daap:ink-model-status', requestId: 'status-3', language: 'xx', state: 'ready',
  }), false);
  assert.equal(validateNativeInkModelStatus({
    type: 'daap:ink-model-status', requestId: 'status-4', language: 'fa', state: 'complete',
  }), false);
  assert.equal(requestInkModelStatus('status-5', 'fa'), false);
  assert.equal(downloadInkModel('download-1', 'en-US'), false);
});

test('ink timestamps remain optional to keep older locally saved pages readable', () => {
  const legacyPoint = { x: 12, y: 34, pressure: 0.5 };
  assert.equal(legacyPoint.t, undefined);
  const request = createInkRecognitionRequest({ requestId: 'r', pageId: 'p', language: 'en-US', strokes: [{ id: 's', color: '#112233', width: 2, points: [legacyPoint, { x: 20, y: 45 }] }] });
  assert.ok(request.strokes[0].points[1].t > request.strokes[0].points[0].t);
});


test('handwriting UI exposes language choice and keeps original ink separate from OCR text', () => {
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  assert.match(app, /زبان تشخیص/);
  assert.match(app, /option value=\"fa\"/);
  assert.match(app, /option value=\"en-US\"/);
  assert.match(app, /DAAPNativeInk/);
  assert.match(app, /ink-model-controls/);
  assert.match(app, /downloadInkModel/);
  assert.match(app, /validateNativeInkModelStatus/);
  assert.match(app, /transcriptionText: recognizedText/);
  assert.match(app, /inkStrokes: \[\.\.\.\(activePage\?\.inkStrokes \?\? \[\]\), stroke\]/);
  assert.match(app, /دست‌نوشته اصلی حفظ شد/);
});


test('browser, PWA and Android branding reuse the official original DAAP logo', () => {
  const layout = fs.readFileSync(path.join(__dirname, '../app/layout.tsx'), 'utf8');
  const manifest = fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  const gradle = fs.readFileSync(path.join(__dirname, '../native/android-app/app/build.gradle.kts'), 'utf8');
  const launcher = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
  assert.match(layout, /url: '\/daap-logo\.png'/);
  assert.match(layout, /apple: \[\{ url: '\/daap-logo\.png'/);
  assert.match(manifest, /"src": "\/daap-logo\.png"/);
  assert.match(worker, /precacheOptionalAsset\(cache, '\/daap-logo\.png'\)/);
  assert.match(worker, /daftar-shell-v28/);
  assert.doesNotMatch(worker, /icon-192\.png|icon-512\.png|apple-touch-icon\.png|\/icon\.svg/);
  assert.match(gradle, /public\/daap-logo\.png/);
  assert.match(launcher, /@mipmap\/daap_original_logo/);
  for (const legacyIcon of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon.svg']) {
    assert.equal(fs.existsSync(path.join(__dirname, '../public', legacyIcon)), false);
  }
});

test('Android bridge supports model status, explicit download and retryable failure events', () => {
  const bridge = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/java/ir/daap/app/DaapInkJavascriptBridge.kt'), 'utf8');
  assert.match(bridge, /"ink-model-status"/);
  assert.match(bridge, /"download-ink-model"/);
  assert.match(bridge, /downloadsInFlight/);
  assert.match(bridge, /"daap:ink-model-status"/);
  assert.match(bridge, /DownloadConditions\.Builder\(\)/);
  assert.match(bridge, /"error"/);
});


test('digital ink request separates distinct handwriting lines into single-line recognition areas', () => {
  const request = createInkRecognitionRequest({
    requestId: 'req-lines', pageId: 'page-lines', language: 'en-US',
    strokes: [
      { id: 'l1a', color: '#000000', width: 2, points: [{ x: 100, y: 100, t: 0 }, { x: 120, y: 110, t: 20 }] },
      { id: 'l1b', color: '#000000', width: 2, points: [{ x: 150, y: 105, t: 40 }, { x: 180, y: 112, t: 60 }] },
      { id: 'l2a', color: '#000000', width: 2, points: [{ x: 100, y: 260, t: 400 }, { x: 120, y: 270, t: 420 }] },
    ],
  });
  assert.equal(request.lines.length, 2);
  assert.equal(request.lines[0].strokes.length, 2);
  assert.equal(request.lines[1].strokes.length, 1);
  assert.ok(request.lines.every((line) => line.writingArea.height < 200));
});


test('selected handwriting recognition language is persisted with other user preferences', () => {
  const values = new Map();
  global.window = { localStorage: { getItem: (key) => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, value) } };
  try {
    saveUserPreferences({ calendar: 'persian', inkLanguage: 'en-US', savedAt: '2026-11-22T00:00:00.000Z' });
    assert.equal(getUserPreferences().inkLanguage, 'en-US');
    saveUserPreferences({ calendar: 'persian', paperColor: '#f0f7ff', savedAt: '2026-11-22T00:01:00.000Z' });
    assert.equal(getUserPreferences().inkLanguage, 'en-US');
  } finally { delete global.window; }
});


test('approved DAAP logo is used on notebook covers, the open notebook header, and branded site areas', () => {
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  const auth = fs.readFileSync(path.join(__dirname, '../components/LocalAuthGate.tsx'), 'utf8');
  const cloud = fs.readFileSync(path.join(__dirname, '../components/CloudAccountPanel.tsx'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '../app/admin/page.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../app/globals.css'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  const logo = fs.readFileSync(path.join(__dirname, '../public/daap-logo.png'));

  assert.match(app, /className="notebook-cover-logo" src="\/daap-logo\.png"/);
  assert.match(app, /className="editor-brand-logo"[\s\S]*?src="\/daap-logo\.png"/);
  assert.match(app, /className="brand-mark"[\s\S]*?src="\/daap-logo\.png"/);
  assert.match(auth, /src="\/daap-logo\.png"/);
  assert.match(cloud, /src="\/daap-logo\.png"/);
  assert.match(admin, /src="\/daap-logo\.png"/);
  assert.match(css, /\.notebook-cover-logo\s*\{/);
  assert.match(css, /\.editor-brand-logo\s*\{/);
  assert.match(sw, /daftar-shell-v28/);
  assert.match(sw, /url\.pathname === '\/daap-logo\.png'/);
  assert.deepEqual([...logo.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});


// Web Crypto is available natively in supported browsers and Node 22.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: require('node:crypto').webcrypto });
}
const {
  createLocalVaultKey,
  unlockLocalVaultKey,
  encryptLocalRecord,
  decryptLocalRecord,
} = require('../.test-build/local-crypto.js');

test('local vault key is wrapped and record encryption round-trips without exposing plaintext', async () => {
  const { key, envelope } = await createLocalVaultKey('correct horse battery');
  assert.equal(key.extractable, false);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.cipher, 'AES-256-GCM');
  const value = { title: 'دفتر آزمایشی', content: 'یادداشت خصوصی', strokes: [{ x: 12, y: 24 }] };
  const encrypted = await encryptLocalRecord(value, key, { store: 'pages', id: 'page-1' });
  assert.equal(encrypted.version, 1);
  assert.equal(JSON.stringify(encrypted).includes('یادداشت خصوصی'), false);
  const restored = await decryptLocalRecord(encrypted, key, { store: 'pages', id: 'page-1' });
  assert.deepEqual(restored, value);
});

test('local vault rejects an incorrect passphrase', async () => {
  const { envelope } = await createLocalVaultKey('correct horse battery');
  await assert.rejects(
    () => unlockLocalVaultKey('incorrect password', envelope),
    /عبارت بازیابی نادرست است/,
  );
});

test('local record encryption uses a fresh IV for every write', async () => {
  const { key } = await createLocalVaultKey('correct horse battery');
  const context = { store: 'pages', id: 'page-iv' };
  const first = await encryptLocalRecord({ value: 1 }, key, context);
  const second = await encryptLocalRecord({ value: 1 }, key, context);
  assert.notEqual(first.iv, second.iv);
});

test('local record authentication rejects tampering and cross-record substitution', async () => {
  const { key } = await createLocalVaultKey('correct horse battery');
  const context = { store: 'pages', id: 'page-bound' };
  const encrypted = await encryptLocalRecord({ content: 'متن محفوظ' }, key, context);
  await assert.rejects(
    () => decryptLocalRecord(encrypted, key, { store: 'pages', id: 'another-page' }),
    /بازیابی رکورد ممکن نیست/,
  );
  const tampered = { ...encrypted, ciphertext: encrypted.ciphertext.slice(0, -4) + 'AAAA' };
  await assert.rejects(
    () => decryptLocalRecord(tampered, key, context),
    /بازیابی رکورد ممکن نیست/,
  );
});

test('opening a notebook uses one cancellable page load and preserves a requested search-result page', () => {
  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  const openStart = app.indexOf('async function openNotebook(');
  const openEnd = app.indexOf('\n  async function closeNotebook()', openStart);
  assert.ok(openStart >= 0 && openEnd > openStart);
  const openNotebook = app.slice(openStart, openEnd);
  assert.match(openNotebook, /preferredPageIdRef\.current = preferredPageId/);
  assert.match(openNotebook, /activeNotebook\?\.id === notebook\.id/);
  assert.doesNotMatch(openNotebook, /if \(activeNotebook\?\.id !== notebook\.id\)[\s\S]*?listPages\(notebook\.id\)/);
  const loaderStart = app.indexOf('if (!activeNotebook) { setPages([]); setActivePage(null); return; }');
  const loaderEnd = app.indexOf('// Upgrade older plain-text pages', loaderStart);
  const loader = app.slice(loaderStart, loaderEnd);
  assert.match(loader, /let cancelled = false/);
  assert.match(loader, /if \(cancelled\) return/);
  assert.match(loader, /const preferredPageId = preferredPageIdRef\.current/);
});


test('interactive local account and admin panels are development-only and isolated from notebook storage', () => {
  const panel = fs.readFileSync(path.join(__dirname, '../components/InteractiveLocalPanel.tsx'), 'utf8');
  const accountLayout = fs.readFileSync(path.join(__dirname, '../app/account/layout.tsx'), 'utf8');
  const adminLayout = fs.readFileSync(path.join(__dirname, '../app/admin/layout.tsx'), 'utf8');
  assert.match(panel, /daap-local-panel-demo-v1/);
  assert.match(panel, /localStorage\.setItem/);
  assert.match(panel, /مدیریت کاربران آزمایشی/);
  assert.match(panel, /طرح‌ها/);
  assert.match(panel, /درخواست اشتراک/);
  assert.match(panel, /گزارش فعالیت/);
  assert.match(panel, /درگاه پرداخت متصل نیست/);
  assert.match(panel, /همگام‌سازی ابری/);
  assert.match(panel, /فقط در همین مرورگر ذخیره می‌شوند/);
  assert.match(accountLayout, /devPanelEnabled\(\)/);
  assert.match(accountLayout, /InteractiveLocalPanel panel="account"/);
  assert.match(adminLayout, /devPanelEnabled\(\)/);
  assert.match(adminLayout, /InteractiveLocalPanel panel="admin"/);
  assert.doesNotMatch(panel, /daftar-electronic-local/);
  assert.doesNotMatch(panel, /indexedDB\.deleteDatabase/);
});


test('sandbox payment validation strictly scopes test checkout inputs and amount precision', () => {
  const valid = {
    planId: 'a6ef12c8-a4ce-4c7b-9b61-73cd69392c1a',
    providerId: 'b6ef12c8-a4ce-4c7b-9b61-73cd69392c1a',
    requestId: 'c6ef12c8-a4ce-4c7b-9b61-73cd69392c1a',
    currencyCode: ' irr ',
  };
  assert.deepEqual(parseSandboxPaymentStartInput(valid), { ...valid, currencyCode: 'IRR' });
  assert.equal(parseSandboxPaymentStartInput({ ...valid, providerId: 'not-a-uuid' }), null);
  assert.equal(parseSandboxPaymentStartInput({ ...valid, currencyCode: 'IR R' }), null);
  assert.equal(parseSandboxPaymentStartInput(null), null);
  assert.equal(parseSandboxPaymentDecision({ result: 'approved' }), 'approved');
  assert.equal(parseSandboxPaymentDecision({ result: 'declined' }), 'declined');
  assert.equal(parseSandboxPaymentDecision({ result: 'succeeded' }), null);
  assert.equal(isPositiveDecimalAmount('1000000'), true);
  assert.equal(isPositiveDecimalAmount('12.500000'), true);
  assert.equal(isPositiveDecimalAmount('0.000001'), true);
  assert.equal(isPositiveDecimalAmount('0.000000'), false);
  assert.equal(isPositiveDecimalAmount('1.1234567'), false);
  assert.equal(isPositiveDecimalAmount('1e6'), false);

  const key1 = createSandboxPaymentIdempotencyKey('user-a', valid.requestId);
  assert.equal(key1, createSandboxPaymentIdempotencyKey('user-a', valid.requestId));
  assert.notEqual(key1, createSandboxPaymentIdempotencyKey('user-b', valid.requestId));
  assert.doesNotMatch(key1, /user-a|user-b/);
  assert.equal(isSandboxPaymentMetadata({ mode: 'sandbox', noFundsMoved: true }), true);
  assert.equal(isSandboxPaymentMetadata({ mode: 'sandbox', noFundsMoved: false }), false);
  assert.match(createSandboxPaymentReference(valid.requestId, 'approved'), /^SIMULATED-APPROVED-/);
  assert.match(createSandboxPaymentReference(valid.requestId, 'declined'), /^SIMULATED-DECLINED-/);
});

test('sandbox checkout and result endpoints are owner-scoped, origin-guarded and never invoke a gateway', () => {
  const start = fs.readFileSync(path.join(__dirname, '../app/api/account/payments/sandbox/route.ts'), 'utf8');
  const simulate = fs.readFileSync(path.join(__dirname, '../app/api/account/payments/sandbox/[id]/simulate/route.ts'), 'utf8');
  const adminPayment = fs.readFileSync(path.join(__dirname, '../app/api/admin/payments/[id]/route.ts'), 'utf8');
  const providerValidation = fs.readFileSync(path.join(__dirname, '../lib/server/payment-provider-validation.ts'), 'utf8');
  assert.match(start, /getPanelActor\(\)/);
  assert.match(start, /resolveTrustedOrigins\(\)/);
  assert.match(start, /eq\(paymentProviders\.providerType, 'sandbox'\)/);
  assert.match(start, /sandbox_payments_enabled/);
  assert.match(start, /createSandboxPaymentIdempotencyKey/);
  assert.match(start, /noFundsMoved: true/);
  assert.match(start, /payment\.sandbox_created/);
  assert.match(start, /tx\.insert\(auditLogs\)/);
  assert.match(start, /pg_advisory|for\('update'\)/);
  assert.doesNotMatch(start, /fetch\(/);
  assert.match(simulate, /eq\(paymentTransactions\.userId, actor\.id\)/);
  assert.match(simulate, /eq\(paymentTransactions\.status, 'pending'\)/);
  assert.match(simulate, /isSandboxPaymentMetadata/);
  assert.match(simulate, /noFundsMoved: true/);
  assert.match(simulate, /sandbox_approved/);
  assert.match(simulate, /sandbox_declined/);
  assert.doesNotMatch(simulate, /sandbox_payments_enabled/);
  assert.doesNotMatch(simulate, /status: decision === 'approved' \? 'active'/);
  assert.match(simulate, /اشتراک واقعی یا دسترسی پولی ایجاد نمی‌کند/);
  assert.doesNotMatch(simulate, /fetch\(/);
  assert.match(adminPayment, /isSandboxPaymentMetadata/);
  assert.match(adminPayment, /provider\.startsWith\('sandbox:'\)/);
  assert.match(adminPayment, /eq\(paymentTransactions\.status, 'pending'\)/);
  assert.match(providerValidation, /providerType !== 'sandbox'/);
  const sandboxAdminToggle = fs.readFileSync(path.join(__dirname, '../app/api/admin/sandbox-payments/route.ts'), 'utf8');
  assert.match(sandboxAdminToggle, /isPanelAdmin\(\)/);
  assert.match(sandboxAdminToggle, /resolveTrustedOrigins\(\)/);
  assert.match(sandboxAdminToggle, /sandbox_payments_enabled/);
  assert.match(sandboxAdminToggle, /noFundsMoved|هیچ دریافت یا انتقال وجه واقعی/);
  assert.match(start, /fractionalDigits > currency\.decimalPlaces/);
  const accountPanel = fs.readFileSync(path.join(__dirname, '../components/AccountDashboard.tsx'), 'utf8');
  const adminPanel = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');
  const panelData = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  assert.match(accountPanel, /sandboxPaymentsEnabled: boolean/);
  assert.match(accountPanel, /startSandboxPayment/);
  assert.match(accountPanel, /simulateSandboxPayment/);
  assert.match(accountPanel, /هیچ وجهی دریافت یا منتقل نمی‌کند/);
  assert.match(adminPanel, /sandbox_payments_enabled/);
  assert.match(adminPanel, /پرداخت آزمایشی \(بدون وجه واقعی\)/);
  assert.match(panelData, /eq\(paymentProviders\.providerType, 'sandbox'\)/);
  assert.match(panelData, /sandboxPaymentsEnabled: sandboxSetting\[0\]\?\.value === true/);
  assert.match(panelData, /isSandbox: sql<boolean>/);
  const adminSubscriptionRoute = fs.readFileSync(path.join(__dirname, '../app/api/admin/subscriptions/[id]/route.ts'), 'utf8');
  assert.match(adminSubscriptionRoute, /paymentProvider\?\.startsWith\('sandbox:'\)/);
  assert.match(adminSubscriptionRoute, /row\.status\.startsWith\('sandbox_'\)/);
  assert.match(adminSubscriptionRoute, /فقط درخواست‌های در انتظار قابل تغییر هستند/);
  const accountPrivacyText = accountPanel.slice(accountPanel.indexOf('حریم خصوصی و نگهداری اطلاعات'));
  assert.match(accountPrivacyText, /Vault از رمزگذاری استفاده می‌کند/);
  assert.match(accountPrivacyText, /نسخه‌های قدیمی نگهداری‌شده برای بازیابی/);
  assert.match(accountPrivacyText, /همگام‌سازی واقعی فعال نیست/);
  assert.doesNotMatch(accountPrivacyText, /رمزنگاری محتوای محلی و همگام‌سازی ابری هنوز پیاده‌سازی نشده‌اند/);
  assert.match(accountPanel, /sandbox_approved: 'تأیید آزمایشی · بدون اشتراک واقعی'/);
  assert.match(accountPanel, /x\.provider\.startsWith\('sandbox:'\) && x\.status==='pending'/);
  assert.doesNotMatch(accountPanel, /sandboxPaymentsEnabled && x\.provider/);
  assert.match(adminPanel, /isSandbox:boolean/);
  assert.match(adminPanel, /sandbox_approved:'تأیید آزمایشی · بدون دسترسی واقعی'/);
  assert.match(adminPanel, /x\.status==='pending'&&!x\.isSandbox/);
  assert.match(adminPanel, /تأیید آزمایشی · بدون وجه/);
  assert.match(adminPanel, /آزمایشی · '\+x\.provider\.slice\(8\)/);
  assert.match(panelData, /exists \(select 1 from payment_transactions/);
});

test('contact email migration terminates the unique index statement before recording migration', () => {
  const migration = fs.readFileSync(path.join(__dirname, '../migrations/0003_user_contact_email.sql'), 'utf8');
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS user_contact_email_uq[\s\S]*?ON "user" \(contact_email\);\s*INSERT INTO daap_schema_migrations/);
});


test('print and PDF HTML export preserves page size, Persian text, inline images and bounded handwriting', () => {
  const notebook = {
    id: 'book-1',
    title: 'دفتر <آزمایش>',
    subject: 'آزمون',
    color: '#123456',
    pageStyle: 'plain',
    paperSize: 'a5',
    createdAt: '2026-11-25T10:00:00.000Z',
    updatedAt: '2026-11-25T10:00:00.000Z',
  };
  const image = {
    id: 'image-1',
    name: 'تصویر <نمونه>.png',
    mimeType: 'image/png',
    dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    widthPercent: 140,
  };
  const page = {
    id: 'page-1',
    notebookId: notebook.id,
    pageNumber: 1,
    title: 'عنوان <۱>',
    content: 'متن فارسی <script>alert(1)</script>\nادامه متن\n[[[DAFTAR_IMAGE:image-1]]]\n[[[DAFTAR_IMAGE:missing-image]]]',
    createdAt: '2026-11-25T10:00:00.000Z',
    updatedAt: '2026-11-25T10:00:00.000Z',
    syncState: 'local-only',
    pageDate: '2026-11-25T10:00:00.000Z',
    subject: 'موضوع',
    teacher: 'نویسنده',
    fontSize: 18,
    textColor: '#123456',
    inkStrokes: [{
      id: 'stroke-1',
      color: '#ff0000',
      width: 4,
      points: [{ x: 1200, y: -10 }, { x: 500, y: 700 }],
    }],
    images: [image, {
      id: 'unsafe-image',
      name: 'remote.png',
      mimeType: 'image/png',
      dataUrl: 'https://example.invalid/remote.png',
      widthPercent: 50,
    }],
    transcriptionText: 'متن تشخیص‌شده',
    comment: 'یادداشت صفحه',
  };
  const secondPage = {
    ...page,
    id: 'page-2',
    pageNumber: 2,
    title: 'صفحه دوم',
    content: 'محتوای صفحه دوم',
    images: [],
    inkStrokes: [],
  };
  const html = createNotebookHtml(notebook, [page, secondPage], 'persian');

  assert.match(html, /@page\{size:148mm 210mm;margin:15mm\}/);
  assert.match(html, /page-style-plain/);
  assert.match(html, /دفتر &lt;آزمایش&gt;/);
  assert.match(html, /عنوان &lt;۱&gt;/);
  assert.match(html, /متن فارسی &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /ادامه متن/);
  assert.match(html, /data:image\/png;base64,iVBORw0KGgo=/);
  assert.match(html, /<figure class="inline-image" style="width:100%">/);
  assert.match(html, /width:100%/);
  assert.match(html, /تصویر &lt;نمونه&gt;\.png/);
  assert.doesNotMatch(html, /example\.invalid/);
  assert.match(html, /<path d="M1000\.0 0\.0\s*L500\.0 700\.0" fill="none" stroke="#ff0000" stroke-width="4"/);
  assert.match(html, /متن تشخیص‌شده/);
  assert.match(html, /یادداشت صفحه/);
  assert.match(html, /صفحه 1/);
  assert.match(html, /صفحه 2/);
  assert.match(html, /page-break-after:always/);
  assert.match(html, /background-color:#fff!important/);
});

test('export helpers reject remote images and bound malformed widths, font sizes and ink strokes', () => {
  assert.equal(isSafeEmbeddedImageDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeEmbeddedImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), true);
  assert.equal(isSafeEmbeddedImageDataUrl('https://example.invalid/image.png'), false);
  assert.equal(isSafeEmbeddedImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(normalizeExportImageWidth(150), 100);
  assert.equal(normalizeExportImageWidth(-20), 15);
  assert.equal(normalizeExportImageWidth(Number.NaN), 70);
  assert.equal(normalizeExportFontSize(50), 24);
  assert.equal(normalizeExportFontSize(Number.NaN), 14);
  const stroke = normalizeExportInkStroke({
    id: 'x',
    color: 'url(javascript:alert(1))',
    width: 999,
    points: [{ x: Number.NaN, y: -20 }, { x: 1400, y: 2000 }],
  });
  assert.equal(stroke.color, '#172b45');
  assert.equal(stroke.width, 32);
  assert.deepEqual(stroke.points.map((point) => [point.x, point.y]), [[0, 0], [1000, 1414]]);
  const malformed = normalizeExportInkStroke(null);
  assert.equal(malformed.color, '#172b45');
  assert.deepEqual(malformed.points, []);
});

test('empty rich editor content is exported as intentionally empty, not replaced by stale plain text', () => {
  const notebook = {
    id: 'book-2', title: 'Rich', subject: '', color: '#123456',
    createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z',
  };
  const page = {
    id: 'page-2', notebookId: 'book-2', pageNumber: 1, title: 'Empty rich',
    content: 'stale plain-text copy', richHtml: '',
    createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z',
    syncState: 'local-only',
  };
  const html = createNotebookHtml(notebook, [page]);
  assert.doesNotMatch(html, /stale plain-text copy/);

  const app = fs.readFileSync(path.join(__dirname, '../components/NotebookApp.tsx'), 'utf8');
  const docxExporter = fs.readFileSync(path.join(__dirname, '../lib/docx-export.ts'), 'utf8');
  const printStart = app.indexOf('async function printCurrentNotebook()');
  const printEnd = app.indexOf('function pointFromEvent', printStart);
  const printFunction = app.slice(printStart, printEnd);
  const wordStart = app.indexOf('async function exportCurrentDocx()');
  const wordEnd = app.indexOf('async function printCurrentNotebook()', wordStart);
  const wordFunction = app.slice(wordStart, wordEnd);
  assert.ok(printStart >= 0 && printEnd > printStart);
  assert.ok(printFunction.indexOf('window.open') < printFunction.indexOf('await flushPage'));
  assert.match(printFunction, /await listPages\(activeNotebook\.id\)/);
  assert.match(printFunction, /await Promise\.all\(imageReady\)/);
  assert.match(printFunction, /document\.fonts\?\.ready/);
  assert.match(wordFunction, /await flushPage/);
  assert.match(wordFunction, /await listPages\(activeNotebook\.id\)/);
  assert.match(docxExporter, /normalizeExportInkStroke/);
  assert.match(docxExporter, /w:type="page"/);
});


test('PWA service worker keeps the offline fallback mandatory and optional assets non-blocking', () => {
  const worker = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  const registration = fs.readFileSync(path.join(__dirname, '../app/ServiceWorkerRegister.tsx'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8'));
  const installStart = worker.indexOf("self.addEventListener('install'");
  const activateStart = worker.indexOf("self.addEventListener('activate'");
  const fetchStart = worker.indexOf("self.addEventListener('fetch'");
  const installSection = worker.slice(installStart, activateStart);
  const fetchSection = worker.slice(fetchStart);

  assert.match(worker, /const CACHE_NAME = 'daftar-shell-v28'/);
  assert.ok(worker.includes("const PRIVATE_PAGE_PREFIXES = ['/account', '/admin'];"));
  assert.match(worker, /function isPrivatePagePath\(pathname\)/);
  assert.match(installSection, /await cache\.add\(OFFLINE_FALLBACK\)/);
  assert.match(installSection, /precacheOptionalAsset\(cache, '\/daap-logo\.png'\)/);
  assert.match(installSection, /precacheOptionalAsset\(cache, '\/vendor\/jszip\.min\.js'\)/);
  assert.doesNotMatch(installSection, /await cache\.add\('\/vendor\/jszip\.min\.js'\)/);
  assert.match(worker, /async function precacheOptionalAsset/);
  assert.match(worker, /await cache\.put\(assetUrl, response\.clone\(\)\)/);
  assert.match(worker, /await self\.skipWaiting\(\)/);
  assert.match(worker, /await self\.clients\.claim\(\)/);
  assert.match(worker, /key\.startsWith\(CACHE_PREFIX\) && key !== CACHE_NAME/);

  assert.match(fetchSection, /if \(request\.mode === 'navigate'\)/);
  const navigationStart = fetchSection.indexOf("if (request.mode === 'navigate')");
  const assetsStart = fetchSection.indexOf('// Cache same-origin app assets', navigationStart);
  const navigationSection = fetchSection.slice(navigationStart, assetsStart);
  const privateStart = navigationSection.indexOf('if (isPrivatePagePath(url.pathname))');
  const publicMarker = [
    'event.respondWith((async () => {',
    '      const cache = await caches.open(CACHE_NAME);',
    '      try {',
    '        const response = await fetch(request);',
  ].join(String.fromCharCode(10));
  const publicStart = navigationSection.indexOf(publicMarker, privateStart);
  const privateSection = navigationSection.slice(privateStart, publicStart);
  assert.ok(privateStart >= 0 && publicStart > privateStart);
  assert.ok(privateSection.includes("fetch(request, { cache: 'no-store' })"));
  assert.ok(privateSection.includes('cache.match(OFFLINE_FALLBACK)'));
  assert.equal(privateSection.includes('cache.put('), false);
  assert.equal(privateSection.includes('cache.match(request)'), false);
  assert.equal(privateSection.includes('cache.match(APP_ROOT)'), false);
  assert.match(fetchSection, /const response = await fetch\(request\)/);
  assert.match(fetchSection, /cache\.match\(request\)[\s\S]*cache\.match\(APP_ROOT\)[\s\S]*cache\.match\(OFFLINE_FALLBACK\)/);
  assert.match(fetchSection, /url\.searchParams\.has\('_rsc'\)/);
  assert.match(fetchSection, /url\.pathname\.startsWith\('\/_next\/static\/'\)/);

  assert.match(registration, /process\.env\.NODE_ENV === 'development'/);
  assert.match(registration, /registration\.unregister\(\)/);
  assert.match(registration, /register\('\/sw\.js', \{ scope: '\/', updateViaCache: 'none' \}\)/);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.icons.length, 1);
  assert.equal(manifest.icons[0].src, '/daap-logo.png');
  assert.equal(manifest.icons[0].sizes, '318x311');
});

test('PWA install guide explains first online cache fill and device-local storage boundary', () => {
  const guide = fs.readFileSync(path.join(__dirname, '../docs/INSTALL-PWA-FA.md'), 'utf8');
  const worker = fs.readFileSync(path.join(__dirname, '../public/sw.js'), 'utf8');
  assert.match(guide, /اولین بارگذاری آنلاین/);
  assert.match(guide, /IndexedDB/);
  assert.match(guide, /همگام‌سازی ابری ایجاد نمی‌کند/);
  assert.match(worker, /OFFLINE_FALLBACK = '\/offline\.html'/);
});


test('Android host restricts the native OCR bridge to the configured trusted HTTPS main frame', () => {
  const activity = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/java/ir/daap/app/MainActivity.kt'), 'utf8');
  const bridge = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/java/ir/daap/app/DaapInkJavascriptBridge.kt'), 'utf8');
  const manifest = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/AndroidManifest.xml'), 'utf8');
  const appGradle = fs.readFileSync(path.join(__dirname, '../native/android-app/app/build.gradle.kts'), 'utf8');
  const settingsGradle = fs.readFileSync(path.join(__dirname, '../native/android-app/settings.gradle.kts'), 'utf8');

  assert.match(activity, /validateStartUrl\(BuildConfig\.DAAP_START_URL\)/);
  const splashStyles = fs.readFileSync(path.join(__dirname, '../native/android-app/app/src/main/res/values-v31/styles.xml'), 'utf8');
  assert.match(activity, /setTheme\(R\.style\.AppTheme\)/);
  assert.match(splashStyles, /android:windowSplashScreenAnimatedIcon/);
  assert.doesNotMatch(splashStyles, /android:postSplashScreenTheme/);
  assert.match(activity, /scheme\.equals\("https"/);
  assert.match(activity, /host\.endsWith\("\.invalid"\)/);
  assert.match(activity, /uri\.userInfo != null/);
  assert.match(activity, /WebViewFeature\.WEB_MESSAGE_LISTENER/);
  assert.match(activity, /WebViewCompat\.addWebMessageListener/);
  assert.match(activity, /setOf\(trustedOriginRule\)/);
  assert.match(activity, /sourceOrigin, isMainFrame/);
  assert.match(activity, /allowFileAccess = false/);
  assert.match(activity, /allowContentAccess = false/);
  assert.match(activity, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(activity, /setAcceptThirdPartyCookies\(webView, false\)/);
  assert.match(activity, /webView\.webChromeClient = object : WebChromeClient\(\)/);
  assert.match(activity, /override fun onShowFileChooser/);
  assert.match(activity, /FileChooserParams\.parseResult\(resultCode, data\)/);
  assert.match(activity, /FLAG_GRANT_READ_URI_PERMISSION/);
  assert.match(activity, /CATEGORY_OPENABLE/);
  assert.match(activity, /fileChooserParams\.isCaptureEnabled/);
  assert.match(activity, /MODE_OPEN_MULTIPLE/);
  assert.match(activity, /isReadableExternalContentUri/);
  assert.match(activity, /uri\.scheme\.equals\("content"/);
  assert.match(activity, /authority\.startsWith\("\$packageName\."\)/);
  assert.match(activity, /contentResolver\.openFileDescriptor\(uri, "r"\)/);
  assert.match(activity, /WebChromeClient\.FileChooserParams\.parseResult\(resultCode, data\)/);
  assert.match(activity, /isSameOrigin\(activeUri, trustedUri\)/);
  assert.match(activity, /request\.deny\(\)/);
  assert.match(activity, /fileChooserCallback\?\.onReceiveValue\(null\)/);
  assert.doesNotMatch(activity, /\.addJavascriptInterface\s*\(/);

  assert.match(bridge, /sourceOrigin: Uri, isMainFrame: Boolean/);
  assert.match(bridge, /!isMainFrame \|\| !isSameOrigin\(sourceOrigin, trustedOrigin\)/);
  assert.match(bridge, /MAX_MESSAGE_CHARS = 2_000_000/);
  assert.match(bridge, /MAX_LINES = 80/);
  assert.match(bridge, /MAX_STROKES = 1_200/);
  assert.match(bridge, /MAX_POINTS = 25_000/);
  assert.match(bridge, /MAX_POINT_TIME_MS = 3_600_000L/);
  assert.match(bridge, /language == "fa" \|\| language == "en-US"/);
  assert.match(bridge, /areaWidth in 1\.0\.\.1000\.0/);
  assert.match(bridge, /x in 0\.0\.\.1000\.0/);
  assert.match(bridge, /fun close\(\)/);
  assert.doesNotMatch(bridge, /@JavascriptInterface/);

  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android\.permission\.INTERNET/);
  assert.doesNotMatch(manifest, /READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|MANAGE_EXTERNAL_STORAGE/);
  assert.match(appGradle, /id\("com\.android\.application"\)/);
  assert.match(bridge, /package ir\.daap\.app/);
  assert.match(appGradle, /minSdk = 24/);
  assert.match(appGradle, /compileSdk = 36/);
  assert.match(appGradle, /targetSdk = 36/);
  assert.match(appGradle, /com\.google\.mlkit:digital-ink-recognition:19\.0\.0/);
  assert.match(appGradle, /androidx\.webkit:webkit:1\.18\.0/);
  assert.match(settingsGradle, /include\(":app"\)/);
});

test('Android build workflow only accepts HTTPS site URLs and publishes a debug APK artifact', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/android-build.yml'), 'utf8');
  const docs = fs.readFileSync(path.join(__dirname, '../native/README-FA.md'), 'utf8');
  const ignore = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8');
  assert.match(workflow, /daap_start_url:/);
  assert.match(workflow, /parsed\.scheme != "https"/);
  assert.match(workflow, /parsed\.username or parsed\.password/);
  assert.match(workflow, /gradle --no-daemon --stacktrace :app:assembleDebug/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /app-debug\.apk/);
  assert.match(docs, /Samsung A07/);
  assert.match(docs, /فایل APK خروجی فقط برای بررسی کامپایل/);
  assert.match(docs, /daapStartUrl/);
  assert.match(ignore, /\.gradle\//);
  assert.match(ignore, /local\.properties/);
  assert.match(ignore, /\*\.apk/);
});

test('account dashboard supports secure password change or first password creation', () => {
  const accountPage = fs.readFileSync(path.join(__dirname, '../app/account/page.tsx'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AccountDashboard.tsx'), 'utf8');
  const setPasswordRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/password/set/route.ts'), 'utf8');
  assert.match(accountPage, /hasCredentialPassword/);
  assert.match(accountPage, /hasPassword=\{hasPassword\}/);
  assert.match(dashboard, /hasPassword = true/);
  assert.match(dashboard, /hasPassword\?: boolean/);
  assert.match(dashboard, /authClient\.changePassword/);
  assert.match(dashboard, /revokeOtherSessions: true/);
  assert.match(dashboard, /current-password/);
  assert.match(dashboard, /new-password/);
  assert.match(dashboard, /تکرار رمز جدید/);
  assert.match(dashboard, /\/api\/account\/password\/set/);
  assert.match(setPasswordRoute, /resolveTrustedOrigins/);
  assert.match(setPasswordRoute, /getAuth\(\)/);
  assert.match(setPasswordRoute, /auth\.api\.setPassword/);
  assert.match(setPasswordRoute, /auth\.api\.revokeOtherSessions/);
  assert.match(setPasswordRoute, /eq\(authAccount\.providerId, 'credential'\)/);
  assert.match(setPasswordRoute, /mustChangePassword/);
  assert.match(setPasswordRoute, /validatePasswordRotationPayload/);
  assert.match(setPasswordRoute, /auditLogs/);
  assert.match(setPasswordRoute, /Cache-Control/);
});

test('account session management lists safe session metadata and revokes only owner-owned other sessions', () => {
  const listRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/sessions/route.ts'), 'utf8');
  const revokeRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/sessions/[id]/route.ts'), 'utf8');
  const revokeOthersRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/sessions/revoke-others/route.ts'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../components/AccountDashboard.tsx'), 'utf8');

  assert.match(listRoute, /auth\.api\.getSession/);
  assert.match(listRoute, /eq\(authSession\.userId, current\.user\.id\)/);
  assert.match(listRoute, /gt\(authSession\.expiresAt/);
  assert.match(listRoute, /isCurrent/);
  assert.match(listRoute, /Cache-Control/);
  assert.doesNotMatch(listRoute, /token:\s*authSession\.token/);

  assert.match(revokeRoute, /resolveTrustedOrigins/);
  assert.match(revokeRoute, /eq\(authSession\.userId, current\.user\.id\)/);
  assert.match(revokeRoute, /current\.session\.id/);
  assert.match(revokeRoute, /auth\.api\.revokeSession/);
  assert.match(revokeRoute, /session\.revoked/);
  assert.match(revokeRoute, /Cache-Control/);

  assert.match(revokeOthersRoute, /resolveTrustedOrigins/);
  assert.match(revokeOthersRoute, /auth\.api\.revokeOtherSessions/);
  assert.match(revokeOthersRoute, /session\.other_sessions_revoked/);

  assert.match(dashboard, /نشست‌های ورود/);
  assert.match(dashboard, /loadSessions/);
  assert.match(dashboard, /revokeAccountSession/);
  assert.match(dashboard, /revokeOtherAccountSessions/);
  assert.match(dashboard, /\/api\/account\/sessions/);
  assert.match(dashboard, /خروج از همه دستگاه‌های دیگر/);
  assert.match(dashboard, /نشست فعلی/);
});


test('session revocation still reports success when the audit log write is unavailable', () => {
  const revokeRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/sessions/[id]/route.ts'), 'utf8');
  const revokeOthersRoute = fs.readFileSync(path.join(__dirname, '../app/api/account/sessions/revoke-others/route.ts'), 'utf8');
  assert.match(revokeRoute, /auditRecorded/);
  assert.match(revokeOthersRoute, /auditRecorded/);
  assert.match(revokeRoute, /نشست لغو شد، اما ثبت گزارش امنیتی کامل نشد/);
  assert.match(revokeOthersRoute, /نشست‌های دیگر لغو شدند، اما ثبت گزارش امنیتی کامل نشد/);
});

test('new Better Auth sessions create safe security audit entries for the admin panel', () => {
  const auth = fs.readFileSync(path.join(__dirname, '../lib/server/auth.ts'), 'utf8');
  const panelData = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  const adminPanel = fs.readFileSync(path.join(__dirname, '../components/AdminDashboard.tsx'), 'utf8');

  assert.match(auth, /createAuthMiddleware/);
  assert.match(auth, /ctx\.context\.newSession/);
  assert.match(auth, /action: 'session\.created'/);
  assert.match(auth, /entityId: createdSession\.session\.id/);
  assert.match(auth, /metadata: \{ authPath \}/);
  assert.match(auth, /Sign-in must remain available if audit storage is temporarily unavailable/);
  assert.doesNotMatch(auth, /createdSession\.session\.token/);
  assert.match(panelData, /actorName: user\.name/);
  assert.match(panelData, /leftJoin\(user, eq\(auditLogs\.actorUserId, user\.id\)\)/);
  assert.match(adminPanel, /ورود موفق و ایجاد نشست/);
  assert.match(adminPanel, /لغو نشست یک دستگاه/);
  assert.match(adminPanel, /توکن ورود و شناسه‌های محرمانه نشست نمایش داده نمی‌شوند/);
  assert.match(adminPanel, /setAuditFilter\('sessions'\)/);
});

test('VPS deployment bundle keeps PostgreSQL private and configures HTTPS reverse proxy', () => {
  const dockerfile = fs.readFileSync(path.join(__dirname, '../Dockerfile'), 'utf8');
  const compose = fs.readFileSync(path.join(__dirname, '../deploy/compose.yml'), 'utf8');
  const caddy = fs.readFileSync(path.join(__dirname, '../deploy/Caddyfile'), 'utf8');
  const example = fs.readFileSync(path.join(__dirname, '../deploy/env.production.example'), 'utf8');
  const ignore = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8');

  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /npm run db:migrate && exec npm run start/);
  assert.match(compose, /image: postgres:16-alpine/);
  assert.match(compose, /DATABASE_SSL: "disable"/);
  assert.match(compose, /BETTER_AUTH_SECRET:/);
  assert.match(compose, /condition: service_healthy/);
  assert.match(compose, /443:443/);
  assert.doesNotMatch(compose, /5432:5432/);
  assert.match(caddy, /reverse_proxy app:3000/);
  assert.match(example, /POSTGRES_PASSWORD=/);
  assert.match(example, /BETTER_AUTH_SECRET=/);
  assert.match(ignore, /deploy\/env\.production/);
});


test('VPS PostgreSQL backups are encrypted, retained safely, and restored only with explicit confirmation', () => {
  const backup = fs.readFileSync(path.join(__dirname, '../deploy/backup.sh'), 'utf8');
  const restore = fs.readFileSync(path.join(__dirname, '../deploy/restore.sh'), 'utf8');
  const backupExample = fs.readFileSync(path.join(__dirname, '../deploy/backup.env.example'), 'utf8');
  const deploymentGuide = fs.readFileSync(path.join(__dirname, '../deploy/README-FA.md'), 'utf8');
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8');
  const ignore = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8');

  assert.match(backup, /set -Eeuo pipefail/);
  assert.match(backup, /umask 077/);
  assert.match(backup, /pg_dump --format=custom/);
  assert.match(backup, /age --encrypt --recipient/);
  assert.match(backup, /age-encryption\.org\/v1/);
  assert.match(backup, /-mtime.*DAAP_BACKUP_KEEP_DAYS/);
  assert.doesNotMatch(backup, /PGPASSWORD/);
  assert.match(backup, /DAAP_BACKUP_RCLONE_REMOTE/);
  assert.match(backup, /rclone copyto --immutable/);
  assert.match(backup, /rclone check/);
  assert.match(backup, /local encrypted backup exists, but off-site upload failed/);

  assert.match(restore, /DAAP_RESTORE_CONFIRM/);
  assert.match(restore, /OVERWRITE_DAAP_DATABASE/);
  assert.match(restore, /deploy\/backup\.sh/);
  assert.match(restore, /compose stop app/);
  assert.match(restore, /age --decrypt --identity/);
  assert.match(restore, /--single-transaction/);
  assert.match(restore, /compose start app/);

  assert.match(backupExample, /DAAP_BACKUP_AGE_RECIPIENT=age1/);
  assert.match(backupExample, /DAAP_BACKUP_KEEP_DAYS=14/);
  assert.match(backupExample, /DAAP_BACKUP_RCLONE_REMOTE=/);
  assert.doesNotMatch(backupExample, /AGE-SECRET-KEY/);
  assert.match(deploymentGuide, /کلید خصوصی/);
  assert.match(deploymentGuide, /خارج از سرور/);
  assert.match(deploymentGuide, /rclone config/);
  assert.match(deploymentGuide, /DAAP_BACKUP_RCLONE_REMOTE/);
  assert.match(deploymentGuide, /Lifecycle/);
  assert.match(workflow, /bash -n deploy\/preflight\.sh deploy\/backup\.sh deploy\/restore\.sh/);
  assert.match(ignore, /deploy\/backup\.env/);
  assert.match(ignore, /\/backups\//);
});


test('public health route exposes only generic dependency state and Docker waits for app readiness', () => {
  const health = fs.readFileSync(path.join(__dirname, '../app/api/health/route.ts'), 'utf8');
  const compose = fs.readFileSync(path.join(__dirname, '../deploy/compose.yml'), 'utf8');
  const caddy = fs.readFileSync(path.join(__dirname, '../deploy/Caddyfile'), 'utf8');

  assert.match(health, /getPool\(\)\.query\('SELECT 1'\)/);
  assert.match(health, /status: 'ok'/);
  assert.match(health, /database: 'connected'/);
  assert.match(health, /status: 'unavailable'/);
  assert.match(health, /status: 503/);
  assert.match(health, /Cache-Control/);
  assert.doesNotMatch(health, /emailDelivery|smsDelivery|authReady|needs_auth_configuration|needs_provider_configuration/);

  assert.match(compose, /fetch\('http:\/\/127\.0\.0\.1:3000\/api\/health'\)/);
  assert.match(compose, /start_period: 90s/);
  assert.match(compose, /condition: service_healthy/);

  assert.match(caddy, /Strict-Transport-Security "max-age=31536000"/);
  assert.match(caddy, /X-Content-Type-Options "nosniff"/);
  assert.match(caddy, /Referrer-Policy "strict-origin-when-cross-origin"/);
  assert.match(caddy, /X-Frame-Options "SAMEORIGIN"/);
});


test('production deployment targets the selected DAAP app subdomain without inventing a separate API host', () => {
  const envExample = fs.readFileSync(path.join(__dirname, '../deploy/env.production.example'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '../deploy/README-FA.md'), 'utf8');
  const compose = fs.readFileSync(path.join(__dirname, '../deploy/compose.yml'), 'utf8');

  assert.match(envExample, /^DAAP_DOMAIN=app\.daap1\.com$/m);
  assert.match(guide, /\`daap1\.com\`/);
  assert.match(guide, /\`app\.daap1\.com\`/);
  assert.match(guide, /app\.daap1\.com\/api\/\*/);
  assert.match(guide, /زیردامنه جداگانه.*api\.daap1\.com.*پیکربندی نشده/);
  assert.match(compose, /BETTER_AUTH_URL: https:\/\/\$\{DAAP_DOMAIN/);
});


test('production preflight validates secrets, DNS, Docker, webhooks and compose without printing secret values', () => {
  const preflight = fs.readFileSync(path.join(__dirname, '../deploy/preflight.sh'), 'utf8');
  const guide = fs.readFileSync(path.join(__dirname, '../deploy/README-FA.md'), 'utf8');
  const workflow = fs.readFileSync(path.join(__dirname, '../.github/workflows/ci.yml'), 'utf8');

  assert.match(preflight, /chmod 600 deploy\/env\.production/);
  assert.match(preflight, /POSTGRES_PASSWORD/);
  assert.match(preflight, /BETTER_AUTH_SECRET/);
  assert.match(preflight, /64-character hexadecimal secret/);
  assert.match(preflight, /db_password.*auth_secret/);
  assert.match(preflight, /getent ahostsv4/);
  assert.match(preflight, /docker info/);
  assert.match(preflight, /docker compose.*config --quiet/);
  assert.match(preflight, /validate_optional_webhook/);
  assert.match(preflight, /must use HTTPS/);
  assert.doesNotMatch(preflight, /printf[^\n]*\$(db_password|auth_secret)/);

  assert.match(guide, /بررسی اجباری پیش از استقرار/);
  assert.match(guide, /bash deploy\/preflight\.sh/);
  assert.match(workflow, /bash -n deploy\/preflight\.sh deploy\/backup\.sh deploy\/restore\.sh/);
});


test('state-changing routes require an exact configured trusted Origin', () => {
  const { hasTrustedRequestOrigin } = require('../.test-build/server/request-security.js');
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    BETTER_AUTH_TRUSTED_ORIGINS: process.env.BETTER_AUTH_TRUSTED_ORIGINS,
  };

  try {
    process.env.NODE_ENV = 'production';
    process.env.BETTER_AUTH_URL = 'https://app.daap1.com';
    process.env.BETTER_AUTH_TRUSTED_ORIGINS = 'https://staff.daap1.com';

    const requestWithOrigin = (origin) => new Request('https://app.daap1.com/api/admin/settings', {
      method: 'PATCH',
      headers: origin === undefined ? {} : { Origin: origin },
    });

    assert.equal(hasTrustedRequestOrigin(requestWithOrigin('https://app.daap1.com')), true);
    assert.equal(hasTrustedRequestOrigin(requestWithOrigin('https://staff.daap1.com')), true);
    assert.equal(hasTrustedRequestOrigin(requestWithOrigin('https://app.daap1.com.evil.test')), false);
    assert.equal(hasTrustedRequestOrigin(requestWithOrigin('https://app.daap1.com/extra')), false);
    assert.equal(hasTrustedRequestOrigin(requestWithOrigin(undefined)), false);
    assert.equal(hasTrustedRequestOrigin(requestWithOrigin('not-a-url')), false);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('cloud document API requires a registered device key for every authenticated request', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app/api/cloud/documents/route.ts'), 'utf8');
  assert.match(source, /x-daap-device-key/);
  assert.match(source, /FROM user_devices/);
  assert.match(source, /revoked_at IS NULL/);
  assert.match(source, /ACTIVE_SUBSCRIPTION_REQUIRED/);
  assert.match(source, /ends_at > now\(\)/);
  assert.match(source, /status = 'active'/);
  const client = fs.readFileSync(path.join(__dirname, '../lib/local-cloud-sync.ts'), 'utf8');
  assert.match(client, /registerCurrentDevice/);
  assert.match(client, /X-DAAP-Device-Key/);
});

test('free trial subscriptions auto-activate once and expire by their configured duration', () => {
  const route = fs.readFileSync(path.join(__dirname, '../app/api/account/subscriptions/route.ts'), 'utf8');
  assert.match(route, /subscription\.trial_activated/);
  assert.match(route, /plan\.tier\.toLowerCase\(\) === 'free'/);
  assert.match(route, /priorTrial/);
  assert.match(route, /isNotNull\(subscriptions\.startsAt\)/);
  assert.match(route, /startsAt: isFreeTrial \? now : null/);
  assert.match(route, /endsAt,/);
  assert.match(route, /status: isFreeTrial \? 'active' : 'pending'/);
  const panels = fs.readFileSync(path.join(__dirname, '../lib/server/panels.ts'), 'utf8');
  assert.match(panels, /status === 'active'.*endsAt/);
  assert.match(panels, /'expired'/);
  assert.match(panels, /hasUsedFreeTrial: freeTrialRows\.length > 0/);
  const accountPanel = fs.readFileSync(path.join(__dirname, '../components/AccountDashboard.tsx'), 'utf8');
  assert.match(accountPanel, /data\.hasUsedFreeTrial/);
});

test('admin role changes cannot remove the last active administrator concurrently', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app/api/admin/users/[id]/route.ts'), 'utf8');
  assert.match(source, /pg_advisory_xact_lock\(hashtext\('daap-admin-active-role-guard'\)\)/);
  assert.match(source, /\.for\('update'\)/);
  assert.match(source, /activeAdmins\.length <= 1/);
  assert.match(source, /await tx\.insert\(auditLogs\)/);
  assert.match(source, /db\.transaction\(async \(tx\)/);
});

test('all state-changing API routes enforce trusted-origin checks', () => {
  const sharedGuardRoutes = [
    '../app/api/admin/settings/route.ts',
    '../app/api/admin/users/[id]/route.ts',
    '../app/api/admin/organizations/[id]/route.ts',
    '../app/api/admin/plans/route.ts',
    '../app/api/admin/plans/[id]/route.ts',
    '../app/api/admin/plans/[id]/prices/route.ts',
    '../app/api/admin/currencies/route.ts',
    '../app/api/admin/currencies/[code]/route.ts',
    '../app/api/admin/currency-rates/route.ts',
    '../app/api/admin/payment-providers/route.ts',
    '../app/api/admin/payment-providers/[id]/route.ts',
    '../app/api/admin/payments/[id]/route.ts',
    '../app/api/admin/subscriptions/[id]/route.ts',
    '../app/api/admin/imports/preview/route.ts',
    '../app/api/account/password/force-change/route.ts',
    '../app/api/account/profile/route.ts',
    '../app/api/account/subscriptions/route.ts',
    '../app/api/account/devices/route.ts',
    '../app/api/account/devices/[id]/route.ts',
  ];

  for (const route of sharedGuardRoutes) {
    const source = fs.readFileSync(path.join(__dirname, route), 'utf8');
    assert.ok(source.includes("from '@/lib/server/request-security'"), route + ' must import shared request security');
    assert.ok(source.includes('hasTrustedRequestOrigin(request)'), route + ' must validate Origin before changing state');
  }

  const existingGuardRoutes = [
    '../app/api/account/password/set/route.ts',
    '../app/api/account/payments/sandbox/route.ts',
    '../app/api/account/payments/sandbox/[id]/simulate/route.ts',
    '../app/api/account/sessions/[id]/route.ts',
    '../app/api/account/sessions/revoke-others/route.ts',
    '../app/api/admin/imports/execute/route.ts',
    '../app/api/admin/sandbox-payments/route.ts',
    '../app/api/cloud/documents/route.ts',
  ];

  for (const route of existingGuardRoutes) {
    const source = fs.readFileSync(path.join(__dirname, route), 'utf8');
    assert.match(
      source,
      /isTrustedRequest\(request\)|isTrustedOrigin\(request\)|trustedOrigins\.includes\(origin\)/,
      route + ' must enforce a configured trusted Origin',
    );
  }
});
