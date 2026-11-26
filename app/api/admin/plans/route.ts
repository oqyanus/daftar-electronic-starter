import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies, planPrices, subscriptionPlans } from '@/lib/server/schema';
import { parsePlanPriceInput } from '@/lib/server/plan-pricing';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'اطلاعات طرح معتبر نیست.' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const code = typeof input.code === 'string' ? input.code.trim() : '';
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const tier = typeof input.tier === 'string' ? input.tier.trim() : '';
    const price = parsePlanPriceInput(input);

    if (!/^[a-z0-9-]{2,40}$/.test(code) || title.length < 2 || title.length > 100
      || !tier || tier.length > 40 || !price) {
      return NextResponse.json({ error: 'کد، عنوان، سطح یا قیمت طرح معتبر نیست.' }, { status: 400 });
    }

    const parseDuration = (value: unknown): number | null | undefined => {
      if (value === null || value === undefined || value === '') return null;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3650) return undefined;
      return value;
    };
    const durationDays = parseDuration(input.durationDays);
    const durationMonths = parseDuration(input.durationMonths);
    if (durationDays === undefined || durationMonths === undefined
      || (durationDays !== null && durationMonths !== null)) {
      return NextResponse.json({ error: 'مدت طرح نامعتبر است؛ فقط روز یا ماه را تعیین کنید.' }, { status: 400 });
    }

    const trialDays = input.trialDays === undefined ? 0 : input.trialDays;
    const sortOrder = input.sortOrder === undefined ? 0 : input.sortOrder;
    const isNegotiable = input.isNegotiable === undefined ? false : input.isNegotiable;
    if (typeof trialDays !== 'number' || !Number.isInteger(trialDays) || trialDays < 0 || trialDays > 365
      || typeof sortOrder !== 'number' || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000
      || typeof isNegotiable !== 'boolean') {
      return NextResponse.json({ error: 'تنظیمات مدت آزمایشی، ترتیب یا قیمت توافقی معتبر نیست.' }, { status: 400 });
    }

    const features = input.features === undefined ? [] : input.features;
    if (!Array.isArray(features) || features.length > 30
      || features.some((item) => typeof item !== 'string' || item.trim().length > 160)) {
      return NextResponse.json({ error: 'فهرست امکانات طرح معتبر نیست.' }, { status: 400 });
    }

    const db = getDb();
    const [currency] = await db.select({ code: currencies.code })
      .from(currencies)
      .where(and(eq(currencies.code, price.currencyCode), eq(currencies.enabled, true)))
      .limit(1);
    if (!currency) return NextResponse.json({ error: 'ارز انتخاب‌شده تعریف نشده یا غیرفعال است.' }, { status: 400 });

    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.insert(subscriptionPlans).values({
        id, code, tier, title, durationDays, durationMonths, trialDays,
        features: features.map((item) => (item as string).trim()).filter(Boolean),
        isNegotiable, enabled: true, sortOrder,
      });
      await tx.insert(planPrices).values({
        id: randomUUID(), planId: id, currencyCode: price.currencyCode, amount: price.amount, enabled: true,
      });
    });

    await writePanelAudit(actor.id, 'subscription_plan.created', 'subscription_plan', id, {
      code, currencyCode: price.currencyCode, amount: price.amount,
    });
    return NextResponse.json({ message: 'طرح و قیمت آن ثبت شد.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'ثبت طرح انجام نشد؛ کد طرح ممکن است تکراری باشد.' }, { status: 503 });
  }
}
