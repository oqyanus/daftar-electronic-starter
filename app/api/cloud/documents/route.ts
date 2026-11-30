import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { getPool } from '@/lib/server/db';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import {
  decodeCloudDocumentCursor,
  encodeCloudDocumentCursor,
  MAX_CLOUD_DOCUMENT_BYTES,
  MAX_CLOUD_DOCUMENT_RESPONSE_BYTES,
  parseCloudDocumentPageSize,
  validateCloudDocumentInput,
} from '@/lib/server/cloud-documents';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_REQUEST_BYTES = MAX_CLOUD_DOCUMENT_BYTES + 16 * 1024;

type AuthResult =
  | { ok: true; userId: string }
  | { ok: false; response: Response };

function jsonError(code: string, status: number): Response {
  return Response.json({ error: code }, { status, headers: noStore });
}

function isTrustedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && resolveTrustedOrigins().includes(parsed.origin);
  } catch {
    return false;
  }
}

function isSafeReadOrigin(request: NextRequest): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && resolveTrustedOrigins().includes(parsed.origin);
  } catch {
    return false;
  }
}

async function authenticate(request: NextRequest): Promise<AuthResult> {
  if (!isCloudAuthConfigured()) {
    return { ok: false, response: jsonError('CLOUD_AUTH_NOT_CONFIGURED', 503) };
  }
  try {
    const session = await getAuth().api.getSession({ headers: request.headers });
    const user = session?.user as { id?: unknown; banned?: unknown } | undefined;
    if (user?.banned === true) {
      return { ok: false, response: jsonError('ACCOUNT_SUSPENDED', 403) };
    }
    if (typeof user?.id !== 'string' || !user.id) {
      return { ok: false, response: jsonError('AUTHENTICATION_REQUIRED', 401) };
    }
    const account = await getPool().query(
      'SELECT banned, must_change_password AS "mustChangePassword" FROM "user" WHERE id = $1 LIMIT 1',
      [user.id],
    );
    if (!account.rows.length) {
      return { ok: false, response: jsonError('AUTHENTICATION_REQUIRED', 401) };
    }
    if (account.rows[0].banned === true) {
      return { ok: false, response: jsonError('ACCOUNT_SUSPENDED', 403) };
    }
    if (account.rows[0].mustChangePassword === true) {
      return { ok: false, response: jsonError('PASSWORD_CHANGE_REQUIRED', 403) };
    }

    const activeSubscription = await getPool().query(
      `SELECT id FROM subscriptions
       WHERE user_id = $1
         AND status = 'active'
         AND (starts_at IS NULL OR starts_at <= now())
         AND (ends_at IS NULL OR ends_at > now())
       ORDER BY starts_at DESC NULLS LAST, created_at DESC
       LIMIT 1`,
      [user.id],
    );
    if (!activeSubscription.rows.length) {
      return { ok: false, response: jsonError('ACTIVE_SUBSCRIPTION_REQUIRED', 403) };
    }

    const deviceKey = request.headers.get('x-daap-device-key') || '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deviceKey)) {
      return { ok: false, response: jsonError('DEVICE_REGISTRATION_REQUIRED', 403) };
    }
    const device = await getPool().query(
      `SELECT id FROM user_devices
       WHERE user_id = $1 AND device_key = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [user.id, deviceKey],
    );
    if (!device.rows.length) {
      return { ok: false, response: jsonError('DEVICE_REVOKED_OR_NOT_REGISTERED', 403) };
    }

    return { ok: true, userId: user.id };
  } catch {
    return { ok: false, response: jsonError('CLOUD_AUTH_UNAVAILABLE', 503) };
  }
}

function dateCursorFromRow(row: { id: string; serverUpdatedAt: string }): string {
  return encodeCloudDocumentCursor({ id: row.id, serverUpdatedAt: row.serverUpdatedAt });
}

export async function GET(request: NextRequest) {
  if (!isSafeReadOrigin(request)) return jsonError('REQUEST_ORIGIN_NOT_ALLOWED', 403);

  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const limit = parseCloudDocumentPageSize(url.searchParams.get('limit'));
  if (limit === null) return jsonError('CLOUD_DOCUMENT_LIMIT_INVALID', 400);

  const rawCursor = url.searchParams.get('cursor');
  const cursor = rawCursor === null ? null : decodeCloudDocumentCursor(rawCursor);
  if (rawCursor !== null && !cursor) return jsonError('CLOUD_DOCUMENT_CURSOR_INVALID', 400);

  try {
    const query = await getPool().query(
      `WITH candidates AS (
         SELECT id,
                client_document_id AS "clientDocumentId",
                encrypted_payload AS "encryptedPayload",
                encryption_version AS "encryptionVersion",
                schema_version AS "schemaVersion",
                client_updated_at::text AS "clientUpdatedAt",
                server_updated_at::text AS "serverUpdatedAt",
                deleted_at::text AS "deletedAt"
         FROM cloud_documents
         WHERE user_id = $1
           AND ($2::timestamptz IS NULL OR (server_updated_at, id) > ($2::timestamptz, $3::text))
         ORDER BY server_updated_at ASC, id ASC
         LIMIT $4
       ),
       sized AS (
         SELECT candidates.*,
                SUM(octet_length("encryptedPayload")) OVER (ORDER BY "serverUpdatedAt", id) AS "pageBytes",
                ROW_NUMBER() OVER (ORDER BY "serverUpdatedAt", id) AS "pageRow"
         FROM candidates
       )
       SELECT id, "clientDocumentId", "encryptedPayload", "encryptionVersion",
              "schemaVersion", "clientUpdatedAt", "serverUpdatedAt", "deletedAt"
       FROM sized
       WHERE "pageBytes" <= $5 OR "pageRow" = 1
       ORDER BY "serverUpdatedAt" ASC, id ASC`,
      [auth.userId, cursor?.serverUpdatedAt ?? null, cursor?.id ?? null, limit, MAX_CLOUD_DOCUMENT_RESPONSE_BYTES],
    );
    const rows = query.rows as Array<{
      id: string;
      clientDocumentId: string;
      encryptedPayload: string;
      encryptionVersion: number;
      schemaVersion: number;
      clientUpdatedAt: string;
      serverUpdatedAt: string;
      deletedAt: string | null;
    }>;

    const last = rows.length ? rows[rows.length - 1] : null;
    let nextCursor: string | null = null;
    if (last) {
      const more = await getPool().query(
        `SELECT EXISTS (
           SELECT 1 FROM cloud_documents
           WHERE user_id = $1 AND (server_updated_at, id) > ($2::timestamptz, $3::text)
         ) AS more`,
        [auth.userId, last.serverUpdatedAt, last.id],
      );
      if (more.rows[0]?.more === true) nextCursor = dateCursorFromRow(last);
    }
    const items = rows.map(({ id: _id, ...item }) => item);
    // Persist the latest processed row even when this is the final page.
    const checkpointCursor = last ? dateCursorFromRow(last) : rawCursor;
    return Response.json(
      { items, nextCursor, checkpointCursor },
      { headers: noStore },
    );
  } catch {
    console.error('DAAP cloud document read failed.');
    return jsonError('CLOUD_DOCUMENT_READ_FAILED', 503);
  }
}

export async function PUT(request: NextRequest) {
  if (!isTrustedOrigin(request)) return jsonError('REQUEST_ORIGIN_NOT_ALLOWED', 403);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return jsonError('JSON_CONTENT_TYPE_REQUIRED', 415);
  }

  const auth = await authenticate(request);
  if (!auth.ok) return auth.response;

  const contentLength = request.headers.get('content-length');
  if (contentLength && Number.isFinite(Number(contentLength)) && Number(contentLength) > MAX_REQUEST_BYTES) {
    return jsonError('CLOUD_DOCUMENT_PAYLOAD_TOO_LARGE', 413);
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonError('REQUEST_BODY_UNREADABLE', 400);
  }
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_REQUEST_BYTES) {
    return jsonError('CLOUD_DOCUMENT_PAYLOAD_TOO_LARGE', 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonError('JSON_BODY_INVALID', 400);
  }

  let document;
  try {
    document = validateCloudDocumentInput(body);
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : 'CLOUD_DOCUMENT_VALIDATION_FAILED';
    return jsonError(code, 400);
  }

  try {
    const values = [
      auth.userId,
      document.clientDocumentId,
      document.encryptedPayload,
      document.encryptionVersion,
      document.schemaVersion,
      document.clientUpdatedAt,
      document.deletedAt,
    ];

    const result = document.baseServerUpdatedAt === null
      ? await getPool().query(
          `INSERT INTO cloud_documents
             (id, user_id, client_document_id, encrypted_payload, encryption_version,
              schema_version, client_updated_at, deleted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8::timestamptz)
           ON CONFLICT (user_id, client_document_id) DO NOTHING
           RETURNING id, client_document_id AS "clientDocumentId",
                     server_updated_at::text AS "serverUpdatedAt",
                     deleted_at::text AS "deletedAt"`,
          [randomUUID(), ...values],
        )
      : await getPool().query(
          `UPDATE cloud_documents
           SET encrypted_payload = $3,
               encryption_version = $4,
               schema_version = $5,
               client_updated_at = $6::timestamptz,
               deleted_at = $7::timestamptz,
               server_updated_at = GREATEST(clock_timestamp(), server_updated_at + INTERVAL '1 microsecond')
           WHERE user_id = $1
             AND client_document_id = $2
             AND server_updated_at = $8::timestamptz
           RETURNING id, client_document_id AS "clientDocumentId",
                     server_updated_at::text AS "serverUpdatedAt",
                     deleted_at::text AS "deletedAt"`,
          [...values, document.baseServerUpdatedAt],
        );

    if (result.rowCount !== 1 || !result.rows[0]) {
      return jsonError('CLOUD_DOCUMENT_VERSION_CONFLICT', 409);
    }

    const row = result.rows[0] as { id: string; clientDocumentId: string; serverUpdatedAt: string; deletedAt: string | null };
    return Response.json(
      {
        clientDocumentId: row.clientDocumentId,
        serverUpdatedAt: row.serverUpdatedAt,
        deletedAt: row.deletedAt,
        cursor: dateCursorFromRow(row),
      },
      { status: 200, headers: noStore },
    );
  } catch {
    console.error('DAAP cloud document write failed.');
    return jsonError('CLOUD_DOCUMENT_WRITE_FAILED', 503);
  }
}
