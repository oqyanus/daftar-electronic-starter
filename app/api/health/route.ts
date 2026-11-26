import { getPool } from '@/lib/server/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
  try {
    await getPool().query('SELECT 1');
    return Response.json(
      { app: 'DAAP', status: 'ok', database: 'connected' },
      { headers: noStore },
    );
  } catch {
    // Keep the public health response intentionally generic. Configuration and
    // provider readiness details must not be exposed by an unauthenticated route.
    return Response.json(
      { app: 'DAAP', status: 'unavailable' },
      { status: 503, headers: noStore },
    );
  }
}
