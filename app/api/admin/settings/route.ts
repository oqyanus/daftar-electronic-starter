import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { systemSettings } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const body = await request.json(); const key = typeof body.key==='string'?body.key.trim():'';
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{1,63}$/.test(key) || /(secret|token|password|private|api.?key)/i.test(key)) return NextResponse.json({ error: 'کلید تنظیم نامعتبر است.' }, { status: 400 });
    const value = body.value; const serialized = JSON.stringify(value);
    if (serialized===undefined || serialized.length>4000) return NextResponse.json({ error: 'مقدار تنظیم بیش از حد بزرگ یا نامعتبر است.' }, { status: 400 });
    const db = getDb();
    await db.insert(systemSettings).values({ key, value, updatedBy:actor.id, updatedAt:new Date() }).onConflictDoUpdate({ target:systemSettings.key, set:{ value, updatedBy:actor.id, updatedAt:new Date() } });
    await writePanelAudit(actor.id, 'system_setting.updated', 'system_setting', key);
    return NextResponse.json({ message: 'تنظیم ذخیره شد.' });
  } catch { return NextResponse.json({ error: 'ذخیره تنظیم انجام نشد.' }, { status: 503 }); }
}