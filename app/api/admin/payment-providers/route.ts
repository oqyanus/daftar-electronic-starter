import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies, paymentProviders } from '@/lib/server/schema';
import { parsePaymentProviderInput } from '@/lib/server/payment-provider-validation';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const input = parsePaymentProviderInput(await request.json());
    if (!input) return NextResponse.json({ error: 'مشخصات ارائه‌دهنده پرداخت معتبر نیست.' }, { status: 400 });

    const db = getDb();
    const rows = await db.select({ code: currencies.code })
      .from(currencies)
      .where(eq(currencies.enabled, true));
    const activeCodes = new Set(rows.map((currency) => currency.code));
    if (input.supportedCurrencies.some((code) => !activeCodes.has(code))) {
      return NextResponse.json({ error: 'همه ارزهای پشتیبانی‌شده باید فعال و در فهرست ارزها ثبت شده باشند.' }, { status: 400 });
    }

    const inserted = await db.insert(paymentProviders).values({
      id: randomUUID(),
      code: input.code,
      title: input.title,
      market: input.market,
      providerType: input.providerType,
      supportedCurrencies: input.supportedCurrencies,
      network: input.network,
      enabled: false,
      publicConfig: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    }).onConflictDoNothing({ target: paymentProviders.code }).returning({ id: paymentProviders.id });
    if (!inserted.length) return NextResponse.json({ error: 'این کد ارائه‌دهنده قبلاً ثبت شده است.' }, { status: 409 });

    await writePanelAudit(actor.id, 'payment_provider.created', 'payment_provider', inserted[0].id, {
      code: input.code,
      market: input.market,
      providerType: input.providerType,
      supportedCurrencies: input.supportedCurrencies,
    });
    return NextResponse.json({ message: 'ارائه‌دهنده پرداخت ثبت شد؛ تا اتصال و آزمون فنی، غیرفعال باقی می‌ماند.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'ثبت ارائه‌دهنده پرداخت انجام نشد.' }, { status: 503 });
  }
}
