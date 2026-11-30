import process from 'node:process';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '.env.local' });

const identifier = process.argv[2]?.trim() || '';
const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
const isPhone = /^\+[1-9]\d{7,14}$/.test(identifier);

if (!isEmail && !isPhone) {
  console.error('Usage: npm run admin:promote -- <verified-email-or-phone-E164>');
  process.exit(1);
}

if (process.env.DAAP_ALLOW_ADMIN_BOOTSTRAP !== 'true') {
  console.error('Bootstrap blocked. Set DAAP_ALLOW_ADMIN_BOOTSTRAP=true for this one-time operation.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not configured.');
  process.exit(1);
}

function isStagingTestAuthEnabled() {
  if (process.env.DAAP_ENVIRONMENT !== 'staging' || process.env.DAAP_ENABLE_TEST_AUTH !== 'true') return false;
  const phones = (process.env.DAAP_TEST_PHONE_NUMBERS || '').split(',').map((value) => value.trim())
    .filter((value) => /^\\+[1-9]\\d{7,14}$/.test(value));
  try {
    const databaseName = decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.replace(/^\\//, ''));
    return databaseName === 'daap_staging' && phones.length >= 2;
  } catch {
    return false;
  }
}

const stagingTestAuth = isStagingTestAuthEnabled();

const ssl = (process.env.DATABASE_SSL || 'require').toLowerCase() === 'disable'
  ? false
  : { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' };

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl,
  max: 1,
  connectionTimeoutMillis: 10000,
});

const client = await pool.connect();
let transactionOpen = false;

try {
  await client.query('BEGIN');
  transactionOpen = true;

  // Serialize bootstrap attempts, including attempts from separate processes.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('daap-admin-bootstrap-v1'))");

  const existingAdmin = await client.query(
    `SELECT id FROM "user"
     WHERE role = 'admin'
        OR role LIKE 'admin,%'
        OR role LIKE '%,admin,%'
        OR role LIKE '%,admin'
     LIMIT 1`,
  );
  if (existingAdmin.rowCount > 0) {
    throw new Error('ADMIN_ALREADY_EXISTS: bootstrap is one-time only.');
  }

  const target = isEmail
    ? await client.query(
      `SELECT id, email, email_verified, banned
       FROM "user"
       WHERE lower(email) = $1
       FOR UPDATE`,
      [identifier.toLowerCase()],
    )
    : await client.query(
      `SELECT id, phone_number, phone_number_verified, banned
       FROM "user"
       WHERE phone_number = $1
       FOR UPDATE`,
      [identifier],
    );

  if (target.rowCount !== 1) {
    throw new Error('TARGET_ACCOUNT_NOT_FOUND_OR_NOT_UNIQUE');
  }
  if (isEmail && target.rows[0].email_verified !== true && !stagingTestAuth) {
    throw new Error('TARGET_EMAIL_NOT_VERIFIED');
  }
  if (isPhone && target.rows[0].phone_number_verified !== true) {
    throw new Error('TARGET_PHONE_NOT_VERIFIED');
  }
  if (target.rows[0].banned === true) {
    throw new Error('TARGET_ACCOUNT_IS_BANNED');
  }

  const userId = target.rows[0].id;
  await client.query(
    `UPDATE "user" SET role = 'admin', email_verified = CASE WHEN $2 THEN true ELSE email_verified END, updated_at = now() WHERE id = $1`,
    [userId, isEmail && stagingTestAuth],
  );

  const metadata = isEmail
    ? { method: 'one_time_cli_bootstrap_email', email: target.rows[0].email }
    : { method: 'one_time_cli_bootstrap_phone', phoneLastFour: identifier.slice(-4) };

  await client.query(
    `INSERT INTO audit_logs
       (id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
     VALUES ($1, NULL, $2, $3, $4, $5::jsonb, now())`,
    [
      randomUUID(),
      'admin.bootstrap',
      'user',
      userId,
      JSON.stringify(metadata),
    ],
  );

  await client.query('COMMIT');
  transactionOpen = false;
  console.log('Initial administrator successfully created. Bootstrap permission was used only for this process.');
} catch (error) {
  if (transactionOpen) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
  }
  console.error('Administrator bootstrap failed:', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
