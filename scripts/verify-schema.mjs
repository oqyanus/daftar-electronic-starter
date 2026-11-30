import process from 'node:process';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is required for schema verification.');
  process.exit(1);
}

const ssl = (process.env.DATABASE_SSL || 'require').toLowerCase() === 'disable'
  ? false
  : { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' };

const pool = new pg.Pool({ connectionString, ssl, max: 1, connectionTimeoutMillis: 10000 });

const expectedTables = [
  'user', 'session', 'account', 'verification',
  'organizations', 'organization_memberships',
  'currencies', 'currency_exchange_rates', 'payment_providers',
  'subscription_plans', 'plan_prices', 'subscriptions',
  'payment_transactions', 'user_devices', 'cloud_documents',
  'audit_logs', 'bulk_import_jobs', 'system_settings',
];

const expectedColumns = {
  user: ['must_change_password', 'contact_email'],
  user_devices: ['device_key', 'revoked_at'],
  cloud_documents: ['encrypted_payload', 'server_updated_at'],
  payment_transactions: ['provider', 'status', 'amount'],
};

try {
  const tableResult = await pool.query(
    'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = ANY($2::text[])',
    ['public', expectedTables],
  );
  const actualTables = new Set(tableResult.rows.map((row) => row.table_name));
  const missingTables = expectedTables.filter((name) => !actualTables.has(name));
  if (missingTables.length) throw new Error('Missing PostgreSQL tables: ' + missingTables.join(', '));

  for (const [table, columns] of Object.entries(expectedColumns)) {
    const result = await pool.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND column_name = ANY($3::text[])',
      ['public', table, columns],
    );
    const present = new Set(result.rows.map((row) => row.column_name));
    const missing = columns.filter((name) => !present.has(name));
    if (missing.length) throw new Error('Missing columns in ' + table + ': ' + missing.join(', '));
  }

  const plans = await pool.query('SELECT count(*)::int AS count FROM subscription_plans');
  const currencies = await pool.query('SELECT count(*)::int AS count FROM currencies');
  const freeTrial = await pool.query(
    "SELECT tier, duration_days, trial_days FROM subscription_plans WHERE code = 'free-5d' LIMIT 1",
  );
  if (plans.rows[0].count < 1 || currencies.rows[0].count < 1) {
    throw new Error('Initial plan and currency seed data is missing.');
  }
  if (!freeTrial.rows.length || freeTrial.rows[0].tier !== 'free'
    || Number(freeTrial.rows[0].duration_days) !== 5 || Number(freeTrial.rows[0].trial_days) !== 5) {
    throw new Error('The one-time five-day free trial plan is missing or misconfigured.');
  }

  console.log('POSTGRES_SCHEMA_VERIFIED');
  console.log('TABLES=' + expectedTables.length);
  console.log('SEEDED_PLANS=' + plans.rows[0].count);
  console.log('SEEDED_CURRENCIES=' + currencies.rows[0].count);
  console.log('FREE_TRIAL_PLAN=free-5d (5 days)');
} catch (error) {
  console.error('PostgreSQL schema verification failed:', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
  process.exitCode = 1;
} finally {
  await pool.end();
}
