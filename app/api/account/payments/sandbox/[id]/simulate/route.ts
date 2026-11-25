import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { auditLogs, paymentTransactions, subscriptionPlans, subscriptions, systemSettings } from '@/lib/server/schema';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import {
  createSandboxPaymentReference,
  isSandboxPaymentMetadata,
  parseSandboxPaymentDecision,
} from '@/lib/server/sandbox-payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isTrustedRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.origin === origin && resolveTrustedOrigins().includes(parsed.origin);
  } catch {
    return false;
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    if (!isTrustedRequest(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });

    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'شناسه تراکنش معتبر نیست.' }, { status: 400 });
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 1024) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413 });
    }
    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 }); }
    const decision = parseSandboxPaymentDecision(body);
    if (!decision) return NextResponse.json({ error: 'نتیجه شبیه‌سازی باید تأیید یا رد باشد.' }, { status: 400 });

    const db = getDb();
    const [setting] = await db.select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, 'sandbox_payments_enabled'))
      .limit(1);
    if (setting?.value !== true) {
      return NextResponse.json({ error: 'حالت پرداخت آزمایشی غیرفعال شده است.' }, { status: 403 });
    }

    const [payment] = await db.select({
      id: paymentTransactions.id,
      subscriptionId: paymentTransactions.subscriptionId,
      status: paymentTransactions.status,
      provider: paymentTransactions.provider,
      metadata: paymentTransactions.metadata,
    }).from(paymentTransactions)
      .where(and(eq(paymentTransactions.id, id), eq(paymentTransactions.userId, actor.id)))
      .limit(1);
    if (!payment) return NextResponse.json({ error: 'تراکنش پیدا نشد.' }, { status: 404 });
    if (!payment.provider.startsWith('sandbox:') || !isSandboxPaymentMetadata(payment.metadata)) {
      return NextResponse.json({ error: 'این مسیر فقط برای تراکنش آزمایشی داپ است.' }, { status: 403 });
    }
    if (payment.status !== 'pending' || !payment.subscriptionId) {
      return NextResponse.json({ error: 'این تراکنش قبلاً تعیین تکلیف شده یا اشتراک مرتبط ندارد.' }, { status: 409 });
    }

    const [subscription] = await db.select({
      id: subscriptions.id,
      status: subscriptions.status,
      planId: subscriptions.planId,
      durationDays: subscriptionPlans.durationDays,
      durationMonths: subscriptionPlans.durationMonths,
      trialDays: subscriptionPlans.trialDays,
    }).from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(and(
        eq(subscriptions.id, payment.subscriptionId),
        eq(subscriptions.userId, actor.id),
      ))
      .limit(1);
    if (!subscription || subscription.status !== 'pending') {
      return NextResponse.json({ error: 'اشتراک مرتبط در وضعیت انتظار نیست.' }, { status: 409 });
    }

    const now = new Date();
    let endsAt: Date | null = null;
    if (decision === 'approved') {
      if ((subscription.durationDays ?? 0) > 0) {
        endsAt = new Date(now.getTime() + subscription.durationDays! * 24 * 60 * 60 * 1000);
      } else if ((subscription.durationMonths ?? 0) > 0) {
        endsAt = new Date(now);
        endsAt.setMonth(endsAt.getMonth() + subscription.durationMonths!);
      } else if ((subscription.trialDays ?? 0) > 0) {
        endsAt = new Date(now.getTime() + subscription.trialDays! * 24 * 60 * 60 * 1000);
      }
    }

    const nextMetadata = {
      ...payment.metadata,
      mode: 'sandbox',
      noFundsMoved: true,
      testOnly: true,
      simulatedResult: decision,
      simulatedAt: now.toISOString(),
    };
    const nextPaymentStatus = decision === 'approved' ? 'succeeded' : 'failed';
    const nextSubscriptionStatus = decision === 'approved' ? 'active' : 'cancelled';

    await db.transaction(async (tx) => {
      const updatedPayment = await tx.update(paymentTransactions)
        .set({
          status: nextPaymentStatus,
          providerReference: createSandboxPaymentReference(id, decision),
          metadata: nextMetadata,
          updatedAt: now,
        })
        .where(and(
          eq(paymentTransactions.id, id),
          eq(paymentTransactions.userId, actor.id),
          eq(paymentTransactions.status, 'pending'),
        ))
        .returning({ id: paymentTransactions.id });
      if (!updatedPayment.length) throw new Error('SANDBOX_PAYMENT_ALREADY_PROCESSED');

      const updatedSubscription = await tx.update(subscriptions)
        .set({
          status: nextSubscriptionStatus,
          startsAt: decision === 'approved' ? now : null,
          endsAt: decision === 'approved' ? endsAt : null,
          updatedAt: now,
        })
        .where(and(
          eq(subscriptions.id, payment.subscriptionId!),
          eq(subscriptions.userId, actor.id),
          eq(subscriptions.status, 'pending'),
        ))
        .returning({ id: subscriptions.id });
      if (!updatedSubscription.length) throw new Error('SANDBOX_SUBSCRIPTION_ALREADY_PROCESSED');

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorUserId: actor.id,
        action: decision === 'approved' ? 'payment.sandbox_approved' : 'payment.sandbox_declined',
        entityType: 'payment',
        entityId: id,
        metadata: {
          sandbox: true,
          noFundsMoved: true,
          subscriptionId: payment.subscriptionId,
          result: decision,
        },
        createdAt: now,
      });
    });

    return NextResponse.json({
      message: decision === 'approved'
        ? 'نتیجه آزمایشی «تأیید» ثبت شد؛ اشتراک در محیط آزمایشی فعال شد و هیچ وجهی جابه‌جا نشده است.'
        : 'نتیجه آزمایشی «رد» ثبت شد؛ درخواست اشتراک لغو شد و هیچ وجهی جابه‌جا نشده است.',
      paymentStatus: nextPaymentStatus,
      subscriptionStatus: nextSubscriptionStatus,
      testOnly: true,
      noFundsMoved: true,
    });
  } catch (error) {
    if (error instanceof Error
      && (error.message === 'SANDBOX_PAYMENT_ALREADY_PROCESSED'
        || error.message === 'SANDBOX_SUBSCRIPTION_ALREADY_PROCESSED')) {
      return NextResponse.json({ error: 'این تراکنش هم‌زمان تعیین تکلیف شده است؛ صفحه را تازه‌سازی کنید.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'ثبت نتیجه آزمایشی انجام نشد.' }, { status: 503 });
  }
}
