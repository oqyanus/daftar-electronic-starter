const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CloudDocumentValidationError,
  decodeCloudDocumentCursor,
  encodeCloudDocumentCursor,
  parseCloudDocumentPageSize,
  validateCloudDocumentInput,
  validateEncryptedCloudPayload,
  DEFAULT_CLOUD_DOCUMENT_PAGE_SIZE,
  MAX_CLOUD_DOCUMENT_PAGE_SIZE,
  MAX_CLOUD_DOCUMENT_BYTES,
} = require('../.test-build/server/cloud-documents.js');

const validEnvelope = JSON.stringify({
  version: 1,
  cipher: 'AES-256-GCM',
  iv: Buffer.alloc(12, 7).toString('base64'),
  ciphertext: Buffer.alloc(48, 9).toString('base64'),
});

const validInput = {
  clientDocumentId: 'page-01:alpha',
  encryptedPayload: validEnvelope,
  encryptionVersion: 1,
  schemaVersion: 1,
  clientUpdatedAt: '2026-11-25T12:00:00.000Z',
  baseServerUpdatedAt: null,
  deletedAt: null,
};

function expectCode(fn, code) {
  assert.throws(fn, (error) => error instanceof CloudDocumentValidationError && error.code === code);
}

test('encrypted cloud payload accepts only the versioned AES-256-GCM envelope shape', () => {
  assert.equal(validateEncryptedCloudPayload(validEnvelope), validEnvelope);
  expectCode(() => validateEncryptedCloudPayload('{"title":"plain notebook text"}'), 'CLOUD_DOCUMENT_ENVELOPE_UNSUPPORTED');
  expectCode(() => validateEncryptedCloudPayload(JSON.stringify({
    version: 1, cipher: 'AES-256-GCM', iv: Buffer.alloc(8).toString('base64'),
    ciphertext: Buffer.alloc(48).toString('base64'),
  })), 'CLOUD_DOCUMENT_ENVELOPE_INVALID');
  expectCode(() => validateEncryptedCloudPayload(JSON.stringify({
    version: 2, cipher: 'AES-256-GCM', iv: Buffer.alloc(12).toString('base64'),
    ciphertext: Buffer.alloc(48).toString('base64'),
  })), 'CLOUD_DOCUMENT_ENVELOPE_UNSUPPORTED');
  expectCode(() => validateEncryptedCloudPayload(JSON.stringify({
    version: 1, cipher: 'AES-256-GCM', iv: Buffer.alloc(12).toString('base64'),
    ciphertext: Buffer.alloc(8).toString('base64'),
  })), 'CLOUD_DOCUMENT_ENVELOPE_INVALID');
});

test('cloud document input validates identity, dates, versions and explicit base server version', () => {
  const result = validateCloudDocumentInput(validInput);
  assert.equal(result.clientDocumentId, validInput.clientDocumentId);
  assert.equal(result.encryptionVersion, 1);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.baseServerUpdatedAt, null);
  assert.equal(result.deletedAt, null);

  expectCode(() => validateCloudDocumentInput({ ...validInput, clientDocumentId: '../other-user' }), 'CLOUD_DOCUMENT_ID_INVALID');
  const { baseServerUpdatedAt, ...missingBase } = validInput;
  expectCode(() => validateCloudDocumentInput(missingBase), 'CLOUD_DOCUMENT_BASE_VERSION_REQUIRED');
  expectCode(() => validateCloudDocumentInput({ ...validInput, clientUpdatedAt: 'not-a-date' }), 'CLOUD_DOCUMENT_CLIENT_DATE_INVALID');
  expectCode(() => validateCloudDocumentInput({ ...validInput, baseServerUpdatedAt: 'yesterday-ish' }), 'CLOUD_DOCUMENT_BASE_VERSION_INVALID');
  expectCode(() => validateCloudDocumentInput({ ...validInput, deletedAt: 'invalid' }), 'CLOUD_DOCUMENT_DELETION_DATE_INVALID');
  expectCode(() => validateCloudDocumentInput({ ...validInput, encryptionVersion: 99 }), 'CLOUD_DOCUMENT_VERSION_UNSUPPORTED');
  expectCode(() => validateCloudDocumentInput({ ...validInput, schemaVersion: 99 }), 'CLOUD_DOCUMENT_VERSION_UNSUPPORTED');
});

test('cloud documents preserve tombstones, normalize client dates and retain server microseconds', () => {
  const serverVersion = '2026-11-25 11:59:00.123456+00';
  const input = validateCloudDocumentInput({
    ...validInput,
    clientUpdatedAt: '2026-11-25T12:00:00+00:00',
    baseServerUpdatedAt: serverVersion,
    deletedAt: '2026-11-25T12:01:00.000Z',
  });
  assert.equal(input.clientUpdatedAt, '2026-11-25T12:00:00.000Z');
  assert.equal(input.baseServerUpdatedAt, serverVersion);
  assert.equal(input.deletedAt, '2026-11-25T12:01:00.000Z');
});

test('encrypted cloud payload has a strict maximum byte size', () => {
  const oversized = 'x'.repeat(MAX_CLOUD_DOCUMENT_BYTES + 1);
  expectCode(() => validateEncryptedCloudPayload(oversized), 'CLOUD_DOCUMENT_PAYLOAD_TOO_LARGE_OR_INVALID');
});

test('cloud document page size defaults safely and rejects invalid or excessive values', () => {
  assert.equal(parseCloudDocumentPageSize(null), DEFAULT_CLOUD_DOCUMENT_PAGE_SIZE);
  assert.equal(parseCloudDocumentPageSize(''), DEFAULT_CLOUD_DOCUMENT_PAGE_SIZE);
  assert.equal(parseCloudDocumentPageSize('1'), 1);
  assert.equal(parseCloudDocumentPageSize(String(MAX_CLOUD_DOCUMENT_PAGE_SIZE)), MAX_CLOUD_DOCUMENT_PAGE_SIZE);
  assert.equal(parseCloudDocumentPageSize('0'), null);
  assert.equal(parseCloudDocumentPageSize('101'), null);
  assert.equal(parseCloudDocumentPageSize('1.5'), null);
  assert.equal(parseCloudDocumentPageSize('-1'), null);
  assert.equal(parseCloudDocumentPageSize('abc'), null);
});

test('cloud sync cursor round-trips stable server timestamp and UUID', () => {
  const value = { serverUpdatedAt: '2026-11-25 12:00:00.123456+00', id: '8d4c1f18-27c0-4d4d-8e1b-d4f8996bc214' };
  const encoded = encodeCloudDocumentCursor(value);
  assert.deepEqual(decodeCloudDocumentCursor(encoded), value);
  assert.equal(decodeCloudDocumentCursor('not-a-cursor'), null);
  assert.equal(decodeCloudDocumentCursor(''), null);
  assert.equal(decodeCloudDocumentCursor('a'.repeat(1025)), null);
  assert.throws(() => encodeCloudDocumentCursor({ serverUpdatedAt: 'invalid', id: value.id }), /CURSOR_INVALID/);
});

test('cloud documents API scopes reads and writes to the authenticated owner and uses optimistic concurrency', () => {
  const route = fs.readFileSync(path.join(__dirname, '../app/api/cloud/documents/route.ts'), 'utf8');
  assert.match(route, /getAuth\(\)\.api\.getSession/);
  assert.match(route, /WHERE user_id = \$1/);
  assert.match(route, /AND client_document_id = \$2/);
  assert.match(route, /AND server_updated_at = \$8::timestamptz/);
  assert.match(route, /GREATEST\(clock_timestamp\(\), server_updated_at \+ INTERVAL '1 microsecond'\)/);
  assert.match(route, /ON CONFLICT \(user_id, client_document_id\) DO NOTHING/);
  assert.match(route, /REQUEST_ORIGIN_NOT_ALLOWED/);
  assert.match(route, /MAX_CLOUD_DOCUMENT_RESPONSE_BYTES/);
  assert.match(route, /checkpointCursor/);
  assert.match(route, /SUM\(octet_length\("encryptedPayload"\)\)/);
  assert.match(route, /validateCloudDocumentInput\(body\)/);
  assert.doesNotMatch(route, /DELETE FROM cloud_documents/i);
});
