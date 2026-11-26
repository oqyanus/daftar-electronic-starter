import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { paymentProviders } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const { id } = await context.params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'شناسه ارائه‌دهنده معتبر نیست.' }, { status: 400 });
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof (body as Record<string, unknown>).enabled !== 'boolean') {
      return NextResponse.json({ error: 'وضعیت ارائه‌دهنده معتبر نیست.' }, { status: 400 });
    }
    const enabled = (body as { enabled: boolean }).enabled;
    const rows = await getDb().update(paymentProviders)
      .set({ enabled, updatedAt: new Date() })
      .where(eq(paymentProviders.id, id))
      .returning({ id: paymentProviders.id, code: paymentProviders.code });
    if (!rows.length) return NextResponse.json({ error: 'ارائه‌دهنده پرداخت پیدا نشد.' }, { status: 404 });

    await writePanelAudit(actor.id, enabled ? 'payment_provider.enabled' : 'payment_provider.disabled', 'payment_provider', id, {
      code: rows[0].code,
      catalogEnabled: enabled,
    });
    return NextResponse.json({
      message: enabled
        ? 'ارائه‌دهنده در فهرست مجاز شد؛ این وضعیت به‌تنهایی اتصال یا پذیرش پرداخت واقعی را فعال نمی‌کند.'
        : 'ارائه‌دهنده از فهرست انتخاب خارج شد.',
    });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت ارائه‌دهنده انجام نشد.' }, { status: 503 });
  }
}
