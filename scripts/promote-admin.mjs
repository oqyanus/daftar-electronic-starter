import process from 'node:process';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '.env.local' });

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run admin:promote -- admin@example.com');
  process.exit(1);
}

if (process.env.DAAP_ALLOW_ADMIN_BOOTSTRAP !== 'true') {
  console.error('Bootstrap blocked. Set DAAP_ALLOW_ADMIN_BOOTSTRAP=true locally for this one-time operation.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not configured in .env.local.');
  process.exit(1);
}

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

  const target = await client.query(
    `SELECT id, email, email_verified, banned
     FROM "user"
     WHERE lower(email) = $1
     FOR UPDATE`,
    [email],
  );

  if (target.rowCount !== 1) {
    throw new Error('TARGET_ACCOUNT_NOT_FOUND_OR_NOT_UNIQUE');
  }
  if (target.rows[0].email_verified !== true) {
    throw new Error('TARGET_EMAIL_NOT_VERIFIED');
  }
  if (target.rows[0].banned === true) {
    throw new Error('TARGET_ACCOUNT_IS_BANNED');
  }

  const userId = target.rows[0].id;
  await client.query(
    `UPDATE "user" SET role = 'admin', updated_at = now() WHERE id = $1`,
    [userId],
  );

  await client.query(
    `INSERT INTO audit_logs
       (id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
     VALUES ($1, NULL, $2, $3, $4, $5::jsonb, now())`,
    [
      randomUUID(),
      'admin.bootstrap',
      'user',
      userId,
      JSON.stringify({ method: 'one_time_cli_bootstrap', email }),
    ],
  );

  await client.query('COMMIT');
  transactionOpen = false;
  console.log('Initial administrator successfully created. Disable DAAP_ALLOW_ADMIN_BOOTSTRAP immediately.');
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