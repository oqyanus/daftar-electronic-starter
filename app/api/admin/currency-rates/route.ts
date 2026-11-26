import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies, currencyExchangeRates } from '@/lib/server/schema';
import { parseExchangeRateInput } from '@/lib/server/finance-validation';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const input = parseExchangeRateInput(await request.json());
    if (!input) return NextResponse.json({ error: 'ارز مبنا، ارز مقصد یا نرخ تبدیل معتبر نیست.' }, { status: 400 });

    const db = getDb();
    const enabledCurrencies = await db.select({ code: currencies.code })
      .from(currencies)
      .where(eq(currencies.enabled, true));
    const available = new Set(enabledCurrencies.map((item) => item.code));
    if (!available.has(input.baseCurrencyCode) || !available.has(input.quoteCurrencyCode)) {
      return NextResponse.json({ error: 'هر دو ارز باید در فهرست ارزهای فعال باشند.' }, { status: 400 });
    }

    const id = randomUUID();
    const validAt = new Date();
    await db.transaction(async (tx) => {
      await tx.update(currencyExchangeRates)
        .set({ enabled: false })
        .where(and(
          eq(currencyExchangeRates.baseCurrencyCode, input.baseCurrencyCode),
          eq(currencyExchangeRates.quoteCurrencyCode, input.quoteCurrencyCode),
          eq(currencyExchangeRates.enabled, true),
        ));
      await tx.insert(currencyExchangeRates).values({
        id,
        baseCurrencyCode: input.baseCurrencyCode,
        quoteCurrencyCode: input.quoteCurrencyCode,
        rate: input.rate,
        source: 'admin',
        validAt,
        enabled: true,
      });
    });

    await writePanelAudit(actor.id, 'currency_exchange_rate.created', 'currency_exchange_rate', id, {
      baseCurrencyCode: input.baseCurrencyCode,
      quoteCurrencyCode: input.quoteCurrencyCode,
      rate: input.rate,
      source: 'admin',
    });
    return NextResponse.json({ message: 'نرخ تبدیل ثبت شد؛ نسخه قبلی این مسیر در تاریخچه باقی ماند.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'ثبت نرخ تبدیل انجام نشد.' }, { status: 503 });
  }
}
