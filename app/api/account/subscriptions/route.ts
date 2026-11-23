import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { planPrices, subscriptionPlans, subscriptions } from '@/lib/server/schema';

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const body = await request.json();
    if (typeof body.planId !== 'string' || typeof body.currencyCode !== 'string') return NextResponse.json({ error: 'طرح و ارز را انتخاب کنید.' }, { status: 400 });
    const db = getDb();
    const [plan] = await db.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, body.planId), eq(subscriptionPlans.enabled, true))).limit(1);
    if (!plan) return NextResponse.json({ error: 'طرح انتخاب‌شده فعال نیست.' }, { status: 404 });
    const [price] = await db.select().from(planPrices).where(and(eq(planPrices.planId, plan.id), eq(planPrices.currencyCode, body.currencyCode), eq(planPrices.enabled, true))).limit(1);
    if (!price && !plan.isNegotiable) return NextResponse.json({ error: 'برای این طرح و ارز، قیمت فعالی تعریف نشده است.' }, { status: 400 });
    const existing = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.userId, actor.id), inArray(subscriptions.status, ['pending', 'active']))).limit(1);
    if (existing.length) return NextResponse.json({ error: 'برای این حساب یک اشتراک فعال یا در انتظار بررسی وجود دارد.' }, { status: 409 });
    await db.insert(subscriptions).values({ id: randomUUID(), userId: actor.id, planId: plan.id, status: 'pending', currencyCode: body.currencyCode, amount: String(price?.amount ?? 0) });
    return NextResponse.json({ message: 'درخواست اشتراک ثبت شد و پس از بررسی مدیریت تعیین تکلیف می‌شود.' }, { status: 201 });
  } catch { return NextResponse.json({ error: 'ثبت درخواست اشتراک انجام نشد.' }, { status: 503 }); }
}