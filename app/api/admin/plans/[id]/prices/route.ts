import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies, planPrices, subscriptionPlans } from '@/lib/server/schema';
import { parsePlanPriceInput } from '@/lib/server/plan-pricing';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const { id } = await context.params;
    const parsed = parsePlanPriceInput(await request.json());
    if (!parsed) {
      return NextResponse.json({ error: 'کد ارز یا مبلغ معتبر نیست. مبلغ حداکثر ۱۴ رقم صحیح و ۶ رقم اعشار دارد.' }, { status: 400 });
    }

    const db = getDb();
    const [plan] = await db.select({ id: subscriptionPlans.id })
      .from(subscriptionPlans).where(eq(subscriptionPlans.id, id)).limit(1);
    if (!plan) return NextResponse.json({ error: 'طرح پیدا نشد.' }, { status: 404 });

    const [currency] = await db.select({ code: currencies.code })
      .from(currencies)
      .where(and(eq(currencies.code, parsed.currencyCode), eq(currencies.enabled, true)))
      .limit(1);
    if (!currency) return NextResponse.json({ error: 'ارز انتخاب‌شده تعریف نشده یا غیرفعال است.' }, { status: 400 });

    await db.insert(planPrices).values({
      id: randomUUID(),
      planId: id,
      currencyCode: parsed.currencyCode,
      amount: parsed.amount,
      enabled: true,
      updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: [planPrices.planId, planPrices.currencyCode],
      set: { amount: parsed.amount, enabled: true, updatedAt: new Date() },
    });

    await writePanelAudit(actor.id, 'subscription_plan.price_updated', 'subscription_plan', id, {
      currencyCode: parsed.currencyCode,
      amount: parsed.amount,
    });
    return NextResponse.json({ message: 'قیمت طرح برای این ارز ذخیره شد.' });
  } catch {
    return NextResponse.json({ error: 'ذخیره قیمت انجام نشد.' }, { status: 503 });
  }
}
