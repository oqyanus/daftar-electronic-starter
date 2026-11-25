import { and, eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { getAuth } from './auth';
import { getDb } from './db';
import { account, user } from './schema';

export async function getCurrentCloudSession() {
  const auth = getAuth();
  return auth.api.getSession({ headers: await headers() });
}

export async function isPasswordChangeRequired(userId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ mustChangePassword: user.mustChangePassword })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return rows[0]?.mustChangePassword === true;
}

export async function hasCredentialPassword(userId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'credential')))
    .limit(1);
  return rows.length > 0;
}

export async function isCurrentUserAdmin(): Promise<boolean> {
  const current = await getCurrentCloudSession();
  if (!current?.user?.id) return false;

  const rows = await getDb()
    .select({ role: user.role, banned: user.banned, mustChangePassword: user.mustChangePassword })
    .from(user)
    .where(eq(user.id, current.user.id))
    .limit(1);

  const account = rows[0];
  if (!account || account.banned || account.mustChangePassword) return false;

  const roles = String(account.role || 'user')
    .split(',')
    .map((role) => role.trim());

  return roles.includes('admin');
}