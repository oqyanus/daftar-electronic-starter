import { getPool, isDatabaseConfigured } from '@/lib/server/db';
import { isCloudAuthConfigured } from '@/lib/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isDatabaseConfigured()) {
    return Response.json({ app: 'DAAP', cloud: 'not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    await getPool().query('SELECT 1');
    return Response.json({ app: 'DAAP', cloud: isCloudAuthConfigured() ? 'ready' : 'needs_auth_configuration', database: 'connected' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ app: 'DAAP', cloud: 'unavailable', database: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
