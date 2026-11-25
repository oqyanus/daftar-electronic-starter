import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getCurrentCloudSession, isCurrentUserAdmin } from './authorization';
import { getDb } from './db';
import { auditLogs, user } from './schema';

export async function getPanelActor() {
  const current = await getCurrentCloudSession();
  if (!current?.user?.id) return null;
  const rows = await getDb()
    .select({ mustChangePassword: user.mustChangePassword, banned: user.banned })
    .from(user)
    .where(eq(user.id, current.user.id))
    .limit(1);
  const account = rows[0];
  if (!account || account.banned || account.mustChangePassword) return null;
  return { id: current.user.id };
}

export async function isPanelAdmin() {
  return isCurrentUserAdmin();
}

export async function writePanelAudit(actorUserId: string, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await getDb().insert(auditLogs).values({ id: randomUUID(), actorUserId, action, entityType, entityId, metadata });
}