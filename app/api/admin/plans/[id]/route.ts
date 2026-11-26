import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { subscriptionPlans } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const { id } = await context.params;
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'اطلاعات طرح معتبر نیست.' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const has = (key: string) => Object.prototype.hasOwnProperty.call(input, key);
    const update: Partial<typeof subscriptionPlans.$inferInsert> = { updatedAt: new Date() };

    if (has('enabled')) {
      if (typeof input.enabled !== 'boolean') return NextResponse.json({ error: 'وضعیت طرح نامعتبر است.' }, { status: 400 });
      update.enabled = input.enabled;
    }
    if (has('title')) {
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      if (title.length < 2 || title.length > 100) return NextResponse.json({ error: 'عنوان باید بین ۲ تا ۱۰۰ نویسه باشد.' }, { status: 400 });
      update.title = title;
    }
    if (has('tier')) {
      const tier = typeof input.tier === 'string' ? input.tier.trim() : '';
      if (!tier || tier.length > 40) return NextResponse.json({ error: 'سطح طرح معتبر نیست.' }, { status: 400 });
      update.tier = tier;
    }
    if (has('durationDays') || has('durationMonths')) {
      const parseDuration = (value: unknown): number | null | undefined => {
        if (value === null || value === '') return null;
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 3650) return undefined;
        return value;
      };
      const days = has('durationDays') ? parseDuration(input.durationDays) : null;
      const months = has('durationMonths') ? parseDuration(input.durationMonths) : null;
      if (days === undefined || months === undefined || (days !== null && months !== null)) {
        return NextResponse.json({ error: 'مدت طرح نامعتبر است؛ فقط روز یا ماه را تعیین کنید.' }, { status: 400 });
      }
      update.durationDays = days;
      update.durationMonths = months;
    }
    if (has('trialDays')) {
      if (typeof input.trialDays !== 'number' || !Number.isInteger(input.trialDays) || input.trialDays < 0 || input.trialDays > 365) {
        return NextResponse.json({ error: 'مدت آزمایشی باید بین صفر تا ۳۶۵ روز باشد.' }, { status: 400 });
      }
      update.trialDays = input.trialDays;
    }
    if (has('features')) {
      if (!Array.isArray(input.features) || input.features.length > 30
        || input.features.some((item) => typeof item !== 'string' || item.trim().length > 160)) {
        return NextResponse.json({ error: 'فهرست امکانات طرح معتبر نیست.' }, { status: 400 });
      }
      update.features = input.features.map((item) => (item as string).trim()).filter(Boolean);
    }
    if (has('isNegotiable')) {
      if (typeof input.isNegotiable !== 'boolean') return NextResponse.json({ error: 'وضعیت قیمت توافقی معتبر نیست.' }, { status: 400 });
      update.isNegotiable = input.isNegotiable;
    }
    if (has('sortOrder')) {
      if (typeof input.sortOrder !== 'number' || !Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 100000) {
        return NextResponse.json({ error: 'ترتیب نمایش طرح معتبر نیست.' }, { status: 400 });
      }
      update.sortOrder = input.sortOrder;
    }

    const changedFields = Object.keys(update).filter((key) => key !== 'updatedAt');
    if (changedFields.length === 0) return NextResponse.json({ error: 'هیچ تغییری برای ذخیره ارسال نشده است.' }, { status: 400 });

    const rows = await getDb().update(subscriptionPlans)
      .set(update)
      .where(eq(subscriptionPlans.id, id))
      .returning({ id: subscriptionPlans.id });
    if (!rows.length) return NextResponse.json({ error: 'طرح پیدا نشد.' }, { status: 404 });

    await writePanelAudit(actor.id, 'subscription_plan.updated', 'subscription_plan', id, { fields: changedFields });
    return NextResponse.json({ message: changedFields.length === 1 && changedFields[0] === 'enabled'
      ? (input.enabled ? 'طرح فعال شد.' : 'طرح غیرفعال شد.')
      : 'مشخصات طرح ذخیره شد.' });
  } catch {
    return NextResponse.json({ error: 'ذخیره تغییرات طرح انجام نشد.' }, { status: 503 });
  }
}
