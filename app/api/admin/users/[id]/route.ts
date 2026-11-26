import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { user } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params;
    if (id === actor.id) return NextResponse.json({ error: 'مدیر نمی‌تواند نقش یا وضعیت حساب خودش را از این بخش تغییر دهد.' }, { status: 400 });
    const body = await request.json();
    const update: Partial<typeof user.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.banned === 'boolean') { update.banned = body.banned; update.banReason = body.banned ? 'تعلیق توسط مدیریت DAAP' : null; update.banExpires = null; }
    if (body.role === 'admin' || body.role === 'user') update.role = body.role;
    if (Object.keys(update).length === 1) return NextResponse.json({ error: 'تغییر معتبری ارسال نشده است.' }, { status: 400 });
    const db = getDb();
    const [target] = await db.select({ id: user.id, role: user.role }).from(user).where(eq(user.id, id)).limit(1);
    if (!target) return NextResponse.json({ error: 'کاربر پیدا نشد.' }, { status: 404 });
    if (body.role === 'user' && target.role.split(',').map(x=>x.trim()).includes('admin')) {
      const admins = await db.select({ id: user.id, role: user.role }).from(user);
      if (admins.filter(x=>x.role.split(',').map(v=>v.trim()).includes('admin')).length <= 1) return NextResponse.json({ error: 'آخرین مدیر سامانه قابل حذف نیست.' }, { status: 409 });
    }
    await db.update(user).set(update).where(eq(user.id, id));
    await writePanelAudit(actor.id, 'user.updated', 'user', id, { banned: update.banned, role: update.role });
    return NextResponse.json({ message: 'کاربر به‌روزرسانی شد.' });
  } catch { return NextResponse.json({ error: 'به‌روزرسانی کاربر انجام نشد.' }, { status: 503 }); }
}