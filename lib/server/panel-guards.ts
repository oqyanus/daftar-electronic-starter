import { randomUUID } from 'node:crypto';
import { getCurrentCloudSession, isCurrentUserAdmin } from './authorization';
import { getDb } from './db';
import { auditLogs } from './schema';

export async function getPanelActor() {
  const current = await getCurrentCloudSession();
  return current?.user?.id ? { id: current.user.id } : null;
}

export async function isPanelAdmin() {
  return isCurrentUserAdmin();
}

export async function writePanelAudit(actorUserId: string, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await getDb().insert(auditLogs).values({ id: randomUUID(), actorUserId, action, entityType, entityId, metadata });
}