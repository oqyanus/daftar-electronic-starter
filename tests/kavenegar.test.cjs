const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizeKavenegarReceptor,
  sendKavenegarOtp,
} = require('../.test-build/server/kavenegar.js');

test('normalizes E.164 phone numbers to Kavenegar international 00 prefix', () => {
  assert.equal(normalizeKavenegarReceptor('+989121234567'), '00989121234567');
  assert.equal(normalizeKavenegarReceptor('09 1212-34567'), '09121234567');
});

test('rejects malformed phone numbers before making a provider request', async () => {
  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: 'not-a-phone',
      token: '123456',
      template: 'daaplogin',
    }, async () => {
      throw new Error('fetch must not be called');
    }),
    /DAAP_SMS_PHONE_INVALID/,
  );
});

test('sends OTP through Kavenegar VerifyLookup over HTTPS using form data', async () => {
  let capturedUrl = '';
  let capturedInit;

  await sendKavenegarOtp({
    apiKey: 'test-api-key-123456',
    receptor: '09121234567',
    token: '493821',
    template: 'daaplogin',
  }, async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return {
      ok: true,
      json: async () => ({ return: { status: 200, message: 'OK' }, entries: [] }),
    };
  });

  assert.equal(
    capturedUrl,
    'https://api.kavenegar.com/v1/test-api-key-123456/verify/lookup.json',
  );
  assert.equal(capturedInit.method, 'POST');
  assert.match(capturedInit.headers['Content-Type'], /application\/x-www-form-urlencoded/);
  const form = new URLSearchParams(capturedInit.body);
  assert.equal(form.get('receptor'), '09121234567');
  assert.equal(form.get('token'), '493821');
  assert.equal(form.get('template'), 'daaplogin');
});

test('does not accept an unapproved-style template name or expose provider response details', async () => {
  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: '09121234567',
      token: '493821',
      template: 'DAAP_LOGIN',
    }, async () => {
      throw new Error('fetch must not be called');
    }),
    /DAAP_SMS_KAVENEGAR_TEMPLATE_INVALID/,
  );

  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: '09121234567',
      token: '493821',
      template: 'daaplogin',
    }, async () => ({
      ok: true,
      json: async () => ({ return: { status: 424, message: 'private provider response' } }),
    })),
    (error) => {
      assert.equal(error.message, 'DAAP_SMS_KAVENEGAR_REJECTED');
      assert.equal(error.message.includes('private provider response'), false);
      return true;
    },
  );
});

test('reports the HTTP status without exposing the provider response body', async () => {
  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: '09121234567',
      token: '493821',
      template: 'daaplogin',
    }, async () => ({
      ok: false,
      status: 429,
      json: async () => ({ return: { status: 429, message: 'private provider response' } }),
    })),
    (error) => {
      assert.equal(error.message, 'DAAP_SMS_KAVENEGAR_HTTP_FAILED_429');
      assert.equal(error.message.includes('private provider response'), false);
      return true;
    },
  );
});

test('fails closed when Kavenegar cannot be reached or returns invalid JSON', async () => {
  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: '09121234567',
      token: '493821',
      template: 'daaplogin',
    }, async () => {
      throw new Error('network failure');
    }),
    /DAAP_SMS_KAVENEGAR_UNREACHABLE/,
  );

  await assert.rejects(
    () => sendKavenegarOtp({
      apiKey: 'test-api-key-123456',
      receptor: '09121234567',
      token: '493821',
      template: 'daaplogin',
    }, async () => ({
      ok: true,
      json: async () => { throw new Error('invalid json'); },
    })),
    /DAAP_SMS_KAVENEGAR_BAD_RESPONSE/,
  );
});
