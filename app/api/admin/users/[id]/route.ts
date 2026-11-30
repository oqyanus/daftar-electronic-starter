import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { auditLogs, user } from '@/lib/server/schema';
import { hasTrustedRequestOrigin } from '@/lib/server/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'نوع محتوای درخواست باید JSON باشد.' }, { status: 415, headers: noStore });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > 4_096) {
    return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4_096) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400, headers: noStore });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'اطلاعات کاربر معتبر نیست.' }, { status: 400, headers: noStore });
  }

  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401, headers: noStore });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403, headers: noStore });

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: 'شناسه کاربر معتبر نیست.' }, { status: 400, headers: noStore });
    if (id === actor.id) {
      return NextResponse.json({ error: 'مدیر نمی‌تواند نقش یا وضعیت حساب خودش را از این بخش تغییر دهد.' }, { status: 400, headers: noStore });
    }

    const input = body as Record<string, unknown>;
    const hasBanned = Object.prototype.hasOwnProperty.call(input, 'banned');
    const hasRole = Object.prototype.hasOwnProperty.call(input, 'role');
    if ((hasBanned && typeof input.banned !== 'boolean')
      || (hasRole && input.role !== 'admin' && input.role !== 'user')
      || (!hasBanned && !hasRole)) {
      return NextResponse.json({ error: 'تغییر نقش یا وضعیت کاربر معتبر نیست.' }, { status: 400, headers: noStore });
    }

    const db = getDb();
    const result = await db.transaction(async (tx) => {
      // Serialize every role/status mutation and re-check the actor within
      // the same transaction so a concurrently demoted admin cannot continue.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('daap-admin-active-role-guard'))`);
      const [currentActor] = await tx.select({
        role: user.role,
        banned: user.banned,
        mustChangePassword: user.mustChangePassword,
      }).from(user).where(eq(user.id, actor.id)).for('update').limit(1);
      const actorRoles = String(currentActor?.role || 'user').split(',').map((value) => value.trim());
      if (!currentActor || currentActor.banned || currentActor.mustChangePassword || !actorRoles.includes('admin')) {
        return { status: 403, error: 'دسترسی مدیریت این حساب دیگر فعال نیست.' } as const;
      }

      const [target] = await tx.select({
        id: user.id,
        role: user.role,
        banned: user.banned,
      }).from(user).where(eq(user.id, id)).for('update').limit(1);
      if (!target) return { status: 404, error: 'کاربر پیدا نشد.' } as const;

      const targetIsActiveAdmin = !target.banned
        && String(target.role || 'user').split(',').map((value) => value.trim()).includes('admin');
      const removesAdminAccess = (hasRole && input.role === 'user') || (hasBanned && input.banned === true);
      if (targetIsActiveAdmin && removesAdminAccess) {
        const allUsers = await tx.select({ role: user.role, banned: user.banned }).from(user);
        const activeAdmins = allUsers.filter((item) =>
          !item.banned && String(item.role || 'user').split(',').map((value) => value.trim()).includes('admin'),
        );
        if (activeAdmins.length <= 1) {
          return { status: 409, error: 'آخرین مدیر فعال سامانه قابل حذف یا مسدودسازی نیست.' } as const;
        }
      }

      const update: Partial<typeof user.$inferInsert> = { updatedAt: new Date() };
      if (hasBanned) {
        update.banned = input.banned as boolean;
        update.banReason = input.banned ? 'تعلیق توسط مدیریت DAAP' : null;
        update.banExpires = null;
      }
      if (hasRole) update.role = input.role as string;

      await tx.update(user).set(update).where(eq(user.id, id));
      const metadata: Record<string, unknown> = {};
      if (hasBanned) metadata.banned = input.banned;
      if (hasRole) metadata.role = input.role;
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorUserId: actor.id,
        action: 'user.updated',
        entityType: 'user',
        entityId: id,
        metadata,
        createdAt: new Date(),
      });

      return { status: 200, message: 'کاربر به‌روزرسانی شد.' } as const;
    });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status, headers: noStore });
    }
    return NextResponse.json({ message: result.message }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'به‌روزرسانی کاربر انجام نشد.' }, { status: 503, headers: noStore });
  }
}
