import { getPool } from '@/lib/server/db';
import { getCloudConfigStatus } from '@/lib/server/cloud-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

function readiness(status: ReturnType<typeof getCloudConfigStatus>) {
  return {
    auth: status.authReady,
    emailDelivery: status.emailDeliveryConfigured,
    smsDelivery: status.smsDeliveryConfigured,
  };
}

export async function GET() {
  const config = getCloudConfigStatus();
  if (!config.databaseConfigured) {
    return Response.json(
      { app: 'DAAP', cloud: 'not_configured', readiness: readiness(config) },
      { status: 503, headers: noStore },
    );
  }

  try {
    await getPool().query('SELECT 1');
    const cloud = !config.authReady
      ? 'needs_auth_configuration'
      : !config.messagingReady
        ? 'needs_provider_configuration'
        : 'ready';

    return Response.json(
      {
        app: 'DAAP',
        cloud,
        database: 'connected',
        readiness: readiness(config),
      },
      { headers: noStore },
    );
  } catch {
    return Response.json(
      { app: 'DAAP', cloud: 'unavailable', database: 'unavailable', readiness: readiness(config) },
      { status: 503, headers: noStore },
    );
  }
}
