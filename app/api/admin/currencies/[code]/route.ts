import { and, eq, or } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies, currencyExchangeRates } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ code: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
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
    if (code === 'IRR' && !enabled) {
      return NextResponse.json({ error: 'ریال (IRR) ارز پایه داپ است و غیرفعال نمی‌شود.' }, { status: 400 });
    }

    const db = getDb();
    let exists = false;
    await db.transaction(async (tx) => {
      const rows = await tx.update(currencies)
        .set({ enabled, updatedAt: new Date() })
        .where(eq(currencies.code, code))
        .returning({ code: currencies.code });
      exists = rows.length > 0;
      if (!exists) return;

      // A disabled currency must not leave stale conversion rates usable.
      if (!enabled) {
        await tx.update(currencyExchangeRates)
          .set({ enabled: false })
          .where(and(
            or(
              eq(currencyExchangeRates.baseCurrencyCode, code),
              eq(currencyExchangeRates.quoteCurrencyCode, code),
            ),
            eq(currencyExchangeRates.enabled, true),
          ));
      }
    });
    if (!exists) return NextResponse.json({ error: 'ارز پیدا نشد.' }, { status: 404 });

    await writePanelAudit(actor.id, enabled ? 'currency.enabled' : 'currency.disabled', 'currency', code);
    return NextResponse.json({ message: enabled ? 'ارز فعال شد.' : 'ارز غیرفعال شد؛ نرخ‌های تبدیل مرتبط نیز غیرفعال شدند.' });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت ارز انجام نشد.' }, { status: 503 });
  }
}
