import { Pool } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { schema as daapSchema } from './schema';

type DaapSchema = typeof daapSchema;
const globalForDaap = globalThis as unknown as {
  daapPool?: Pool;
  daapDb?: NodePgDatabase<DaapSchema>;
};

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPool(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('DAAP_DATABASE_NOT_CONFIGURED');
  if (!globalForDaap.daapPool) {
    const sslMode = (process.env.DATABASE_SSL || 'require').toLowerCase();
    const ssl = sslMode === 'disable'
      ? false
      : { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' };
    globalForDaap.daapPool = new Pool({
      connectionString,
      ssl,
      max: Number(process.env.DATABASE_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: process.env.NODE_ENV !== 'production',
    });
    globalForDaap.daapPool.on('error', (error) => {
      console.error('DAAP PostgreSQL pool error:', error.message);
    });
  }
  return globalForDaap.daapPool;
}

export function getDb(): NodePgDatabase<DaapSchema> {
  if (!globalForDaap.daapDb) globalForDaap.daapDb = drizzle(getPool(), { schema: daapSchema });
  return globalForDaap.daapDb;
}
