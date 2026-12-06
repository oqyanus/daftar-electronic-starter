import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { userDevices } from '@/lib/server/schema';

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const { id } = await context.params;
    const rows = await getDb().update(userDevices).set({ revokedAt: new Date() }).where(and(eq(userDevices.id, id), eq(userDevices.userId, actor.id), isNull(userDevices.revokedAt))).returning({ id: userDevices.id });
    if (!rows.length) return NextResponse.json({ error: 'دستگاه پیدا نشد یا قبلاً لغو شده است.' }, { status: 404 });
    return NextResponse.json({ message: 'دسترسی همگام‌سازی دستگاه لغو شد.' });
  } catch { return NextResponse.json({ error: 'لغو دستگاه انجام نشد.' }, { status: 503 }); }
}