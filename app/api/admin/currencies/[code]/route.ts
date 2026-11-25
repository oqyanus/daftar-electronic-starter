import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const { code: rawCode } = await context.params;
    const code = rawCode.trim().toUpperCase();
    if (!/^[A-Z]{3,8}$/.test(code)) return NextResponse.json({ error: 'کد ارز معتبر نیست.' }, { status: 400 });
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof (body as Record<string, unknown>).enabled !== 'boolean') {
      return NextResponse.json({ error: 'وضعیت ارز معتبر نیست.' }, { status: 400 });
    }
    const enabled = (body as { enabled: boolean }).enabled;
    const rows = await getDb().update(currencies)
      .set({ enabled, updatedAt: new Date() })
      .where(eq(currencies.code, code))
      .returning({ code: currencies.code });
    if (!rows.length) return NextResponse.json({ error: 'ارز پیدا نشد.' }, { status: 404 });

    await writePanelAudit(actor.id, enabled ? 'currency.enabled' : 'currency.disabled', 'currency', code);
    return NextResponse.json({ message: enabled ? 'ارز فعال شد.' : 'ارز غیرفعال شد.' });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت ارز انجام نشد.' }, { status: 503 });
  }
}
