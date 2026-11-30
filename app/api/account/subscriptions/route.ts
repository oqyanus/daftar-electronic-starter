import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { auditLogs, currencies, planPrices, subscriptionPlans, subscriptions } from '@/lib/server/schema';
import { hasTrustedRequestOrigin } from '@/lib/server/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 2_048;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{12}$/i;

function calculateEndAt(plan: { durationDays: number | null; durationMonths: number | null; trialDays: number }, startsAt: Date): Date | null {
  const end = new Date(startsAt);
  if ((plan.durationDays ?? 0) > 0) {
    end.setTime(startsAt.getTime() + plan.durationDays! * 86_400_000);
    return end;
  }
  if ((plan.durationMonths ?? 0) > 0) {
    end.setMonth(end.getMonth() + plan.durationMonths!);
    return end;
  }
  if (plan.trialDays > 0) {
    end.setTime(startsAt.getTime() + plan.trialDays * 86_400_000);
    return end;
  }
  return null;
}

export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'نوع محتوای درخواست باید JSON باشد.' }, { status: 415, headers: noStore });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400, headers: noStore });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'طرح و ارز را انتخاب کنید.' }, { status: 400, headers: noStore });
  }
  const input = body as Record<string, unknown>;
  const planId = typeof input.planId === 'string' ? input.planId.trim() : '';
  const currencyCode = typeof input.currencyCode === 'string' ? input.currencyCode.trim().toUpperCase() : '';
  if (!UUID_PATTERN.test(planId) || !/^[A-Z]{3,8}$/.test(currencyCode)) {
    return NextResponse.json({ error: 'شناسه طرح یا کد ارز معتبر نیست.' }, { status: 400, headers: noStore });
  }

  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });

    const db = getDb();
    const result = await db.transaction(async (tx) => {
      // Serialize subscription requests for this account to prevent duplicate
      // active/pending subscriptions and repeated free trials.
      await tx.execute(sql`SELECT id FROM "user" WHERE id = ${actor.id} FOR UPDATE`);
      const now = new Date();

      const [plan] = await tx.select()
        .from(subscriptionPlans)
        .where(and(eq(subscriptionPlans.id, planId), eq(subscriptionPlans.enabled, true)))
        .limit(1);
      if (!plan) return { status: 404, error: 'طرح انتخاب‌شده فعال نیست.' } as const;

      const [currency] = await tx.select({ code: currencies.code })
        .from(currencies)
        .where(and(eq(currencies.code, currencyCode), eq(currencies.enabled, true)))
        .limit(1);
      if (!currency) return { status: 400, error: 'ارز انتخاب‌شده فعال نیست.' } as const;

      const [price] = await tx.select()
        .from(planPrices)
        .where(and(eq(planPrices.planId, plan.id), eq(planPrices.currencyCode, currencyCode), eq(planPrices.enabled, true)))
        .limit(1);
      if (!price && !plan.isNegotiable) {
        return { status: 400, error: 'برای این طرح و ارز، قیمت فعالی تعریف نشده است.' } as const;
      }

      const existing = await tx.select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(
          eq(subscriptions.userId, actor.id),
          or(
            eq(subscriptions.status, 'pending'),
            and(eq(subscriptions.status, 'active'), or(isNull(subscriptions.endsAt), gt(subscriptions.endsAt, now))),
          ),
        ))
        .limit(1);
      if (existing.length) {
        return { status: 409, error: 'برای این حساب یک اشتراک فعال یا در انتظار بررسی وجود دارد.' } as const;
      }

      const isFreeTrial = plan.tier.toLowerCase() === 'free'
        && !plan.isNegotiable
        && price !== undefined
        && Number(price.amount) === 0;
      if (isFreeTrial) {
        const [priorTrial] = await tx.select({ id: subscriptions.id })
          .from(subscriptions)
          .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
          .where(and(eq(subscriptions.userId, actor.id), eq(subscriptionPlans.tier, 'free'), isNotNull(subscriptions.startsAt)))
          .limit(1);
        if (priorTrial) {
          return { status: 409, error: 'دوره آزمایشی رایگان این حساب قبلاً استفاده شده است.' } as const;
        }
      }

      const subscriptionId = randomUUID();
      const endsAt = isFreeTrial ? calculateEndAt(plan, now) : null;
      if (isFreeTrial && !endsAt) {
        return { status: 400, error: 'مدت دوره آزمایشی رایگان در تنظیمات طرح معتبر نیست.' } as const;
      }

      await tx.insert(subscriptions).values({
        id: subscriptionId,
        userId: actor.id,
        planId: plan.id,
        status: isFreeTrial ? 'active' : 'pending',
        currencyCode,
        amount: String(price?.amount ?? 0),
        startsAt: isFreeTrial ? now : null,
        endsAt,
        updatedAt: now,
      });
      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorUserId: actor.id,
        action: isFreeTrial ? 'subscription.trial_activated' : 'subscription.requested',
        entityType: 'subscription',
        entityId: subscriptionId,
        metadata: { planId: plan.id, currencyCode, endsAt: endsAt?.toISOString() ?? null },
        createdAt: now,
      });

      return isFreeTrial
        ? { status: 201, message: 'دوره آزمایشی رایگان فعال شد و تاریخ پایان آن در حساب شما ثبت شد.' } as const
        : { status: 201, message: 'درخواست اشتراک ثبت شد و پس از بررسی مدیریت تعیین تکلیف می‌شود.' } as const;
    });

    if (result.status !== 201) {
      return NextResponse.json({ error: result.error }, { status: result.status, headers: noStore });
    }
    return NextResponse.json({ message: result.message }, { status: 201, headers: noStore });
  } catch {
    return NextResponse.json({ error: 'ثبت درخواست اشتراک انجام نشد.' }, { status: 503, headers: noStore });
  }
}
