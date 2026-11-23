import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { user } from '@/lib/server/schema';

export async function PATCH(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const body = await request.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 100) return NextResponse.json({ error: 'نام باید بین ۲ تا ۱۰۰ نویسه باشد.' }, { status: 400 });
    await getDb().update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, actor.id));
    return NextResponse.json({ message: 'مشخصات حساب ذخیره شد.' });
  } catch { return NextResponse.json({ error: 'ذخیره مشخصات انجام نشد.' }, { status: 503 }); }
}