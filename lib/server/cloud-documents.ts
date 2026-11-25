import { Buffer } from 'node:buffer';

export const MAX_CLOUD_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const MAX_CLOUD_DOCUMENT_RESPONSE_BYTES = 8 * 1024 * 1024;
export const DEFAULT_CLOUD_DOCUMENT_PAGE_SIZE = 50;
export const MAX_CLOUD_DOCUMENT_PAGE_SIZE = 100;

export class CloudDocumentValidationError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'CloudDocumentValidationError';
    this.code = code;
  }
}

export type ValidCloudDocumentInput = {
  clientDocumentId: string;
  encryptedPayload: string;
  encryptionVersion: 1;
  schemaVersion: 1;
  clientUpdatedAt: string;
  baseServerUpdatedAt: string | null;
  deletedAt: string | null;
};

export type CloudDocumentCursor = {
  serverUpdatedAt: string;
  id: string;
};

const CLIENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SERVER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function validatedDateString(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 80) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function normalizedDate(value: unknown): string | null {
  const validated = validatedDateString(value);
  if (!validated) return null;
  return new Date(Date.parse(validated)).toISOString();
}

function decodeCanonicalBase64(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_CLOUD_DOCUMENT_BYTES * 4 / 3) + 8) return null;
  if (!BASE64_PATTERN.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.toString('base64') === value ? bytes : null;
}

/**
 * The server accepts only a versioned AES-GCM envelope.
 * It cannot verify encryption without the user's key; encryption must happen client-side.
 */
export function validateEncryptedCloudPayload(value: unknown): string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_CLOUD_DOCUMENT_BYTES) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_PAYLOAD_TOO_LARGE_OR_INVALID');
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(value);
  } catch {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_PAYLOAD_NOT_ENCRYPTED_ENVELOPE');
  }

  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_PAYLOAD_NOT_ENCRYPTED_ENVELOPE');
  }

  const record = envelope as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.length !== 4
    || keys[0] !== 'cipher'
    || keys[1] !== 'ciphertext'
    || keys[2] !== 'iv'
    || keys[3] !== 'version'
    || record.version !== 1
    || record.cipher !== 'AES-256-GCM'
  ) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_ENVELOPE_UNSUPPORTED');
  }

  const iv = decodeCanonicalBase64(record.iv);
  const ciphertext = decodeCanonicalBase64(record.ciphertext);
  if (!iv || iv.byteLength !== 12 || !ciphertext || ciphertext.byteLength < 16) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_ENVELOPE_INVALID');
  }

  return value;
}

export function validateCloudDocumentInput(value: unknown): ValidCloudDocumentInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_BODY_INVALID');
  }

  const input = value as Record<string, unknown>;
  const clientDocumentId = input.clientDocumentId;
  if (typeof clientDocumentId !== 'string' || !CLIENT_ID_PATTERN.test(clientDocumentId)) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_ID_INVALID');
  }

  const encryptedPayload = validateEncryptedCloudPayload(input.encryptedPayload);
  const clientUpdatedAt = normalizedDate(input.clientUpdatedAt);
  if (!clientUpdatedAt) throw new CloudDocumentValidationError('CLOUD_DOCUMENT_CLIENT_DATE_INVALID');

  if (!Object.prototype.hasOwnProperty.call(input, 'baseServerUpdatedAt')) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_BASE_VERSION_REQUIRED');
  }
  let baseServerUpdatedAt: string | null = null;
  if (input.baseServerUpdatedAt !== null) {
    // Preserve database timestamp precision; PostgreSQL may return microseconds.
    baseServerUpdatedAt = validatedDateString(input.baseServerUpdatedAt);
    if (!baseServerUpdatedAt) throw new CloudDocumentValidationError('CLOUD_DOCUMENT_BASE_VERSION_INVALID');
  }

  let deletedAt: string | null = null;
  if (input.deletedAt !== undefined && input.deletedAt !== null) {
    deletedAt = normalizedDate(input.deletedAt);
    if (!deletedAt) throw new CloudDocumentValidationError('CLOUD_DOCUMENT_DELETION_DATE_INVALID');
  }

  const encryptionVersion = input.encryptionVersion ?? 1;
  const schemaVersion = input.schemaVersion ?? 1;
  if (encryptionVersion !== 1 || schemaVersion !== 1) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_VERSION_UNSUPPORTED');
  }

  return {
    clientDocumentId,
    encryptedPayload,
    encryptionVersion: 1,
    schemaVersion: 1,
    clientUpdatedAt,
    baseServerUpdatedAt,
    deletedAt,
  };
}

export function parseCloudDocumentPageSize(value: string | null): number | null {
  if (value === null || value === '') return DEFAULT_CLOUD_DOCUMENT_PAGE_SIZE;
  if (!/^\d{1,3}$/.test(value)) return null;
  const parsed = Number(value);
  if (parsed < 1 || parsed > MAX_CLOUD_DOCUMENT_PAGE_SIZE) return null;
  return parsed;
}

export function encodeCloudDocumentCursor(cursor: CloudDocumentCursor): string {
  if (!normalizedDate(cursor.serverUpdatedAt) || !SERVER_ID_PATTERN.test(cursor.id)) {
    throw new CloudDocumentValidationError('CLOUD_DOCUMENT_CURSOR_INVALID');
  }
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCloudDocumentCursor(value: string): CloudDocumentCursor | null {
  if (!value || value.length > 1024 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (
      typeof decoded.serverUpdatedAt !== 'string'
      || !normalizedDate(decoded.serverUpdatedAt)
      || typeof decoded.id !== 'string'
      || !SERVER_ID_PATTERN.test(decoded.id)
    ) return null;
    return { serverUpdatedAt: decoded.serverUpdatedAt, id: decoded.id };
  } catch {
    return null;
  }
}
