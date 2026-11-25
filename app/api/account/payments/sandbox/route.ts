import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import {
  auditLogs,
  currencies,
  paymentProviders,
  paymentTransactions,
  planPrices,
  subscriptionPlans,
  subscriptions,
  systemSettings,
  user,
} from '@/lib/server/schema';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import {
  createSandboxPaymentIdempotencyKey,
  isPositiveDecimalAmount,
  isSandboxPaymentMetadata,
  parseSandboxPaymentStartInput,
} from '@/lib/server/sandbox-payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REQUEST_BYTES = 4096;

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

function duplicateResponse(payment: {
  id: string;
  subscriptionId: string | null;
  status: string;
}) {
  return NextResponse.json({
    message: 'این درخواست آزمایشی قبلاً ثبت شده است؛ همان تراکنش قبلی نمایش داده می‌شود.',
    paymentId: payment.id,
    subscriptionId: payment.subscriptionId,
    status: payment.status,
    testOnly: true,
    noFundsMoved: true,
  });
}

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    if (!isTrustedRequest(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });

    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413 });
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413 });
    }

    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 }); }
    const input = parseSandboxPaymentStartInput(body);
    if (!input) return NextResponse.json({ error: 'شناسه طرح، ارز، ارائه‌دهنده یا شناسه درخواست معتبر نیست.' }, { status: 400 });

    const db = getDb();
    const idempotencyKey = createSandboxPaymentIdempotencyKey(actor.id, input.requestId);

    // A retry returns its original sandbox payment even if the admin has since
    // disabled the sandbox switch or provider.
    const [prior] = await db.select({
      id: paymentTransactions.id,
      userId: paymentTransactions.userId,
      subscriptionId: paymentTransactions.subscriptionId,
      status: paymentTransactions.status,
      metadata: paymentTransactions.metadata,
    }).from(paymentTransactions)
      .where(eq(paymentTransactions.idempotencyKey, idempotencyKey))
      .limit(1);
    if (prior) {
      if (prior.userId !== actor.id || !isSandboxPaymentMetadata(prior.metadata)) {
        return NextResponse.json({ error: 'شناسه درخواست قبلاً برای عملیات دیگری استفاده شده است.' }, { status: 409 });
      }
      return duplicateResponse(prior);
    }

    const [setting] = await db.select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, 'sandbox_payments_enabled'))
      .limit(1);
    if (setting?.value !== true) {
      return NextResponse.json({ error: 'پرداخت آزمایشی هنوز توسط مدیریت فعال نشده است.' }, { status: 403 });
    }

    const [provider] = await db.select({
      id: paymentProviders.id,
      code: paymentProviders.code,
      providerType: paymentProviders.providerType,
      supportedCurrencies: paymentProviders.supportedCurrencies,
    }).from(paymentProviders)
      .where(and(
        eq(paymentProviders.id, input.providerId),
        eq(paymentProviders.enabled, true),
        eq(paymentProviders.providerType, 'sandbox'),
      ))
      .limit(1);
    if (!provider) return NextResponse.json({ error: 'درگاه آزمایشی فعال و معتبری انتخاب نشده است.' }, { status: 400 });
    if (!Array.isArray(provider.supportedCurrencies)
      || !provider.supportedCurrencies.includes(input.currencyCode)) {
      return NextResponse.json({ error: 'این درگاه آزمایشی از ارز انتخاب‌شده پشتیبانی نمی‌کند.' }, { status: 400 });
    }

    const [currency] = await db.select({ code: currencies.code, decimalPlaces: currencies.decimalPlaces })
      .from(currencies)
      .where(and(eq(currencies.code, input.currencyCode), eq(currencies.enabled, true)))
      .limit(1);
    if (!currency) return NextResponse.json({ error: 'ارز انتخاب‌شده فعال نیست.' }, { status: 400 });

    const [plan] = await db.select({
      id: subscriptionPlans.id,
      durationDays: subscriptionPlans.durationDays,
      durationMonths: subscriptionPlans.durationMonths,
      trialDays: subscriptionPlans.trialDays,
    }).from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.id, input.planId), eq(subscriptionPlans.enabled, true)))
      .limit(1);
    if (!plan) return NextResponse.json({ error: 'طرح انتخاب‌شده فعال نیست.' }, { status: 404 });

    const [price] = await db.select({
      amount: planPrices.amount,
    }).from(planPrices)
      .where(and(
        eq(planPrices.planId, plan.id),
        eq(planPrices.currencyCode, input.currencyCode),
        eq(planPrices.enabled, true),
      ))
      .limit(1);
    const amount = String(price?.amount ?? '');
    if (!isPositiveDecimalAmount(amount)) {
      return NextResponse.json({ error: 'برای این طرح و ارز، قیمت مثبت و معتبری ثبت نشده است؛ طرح رایگان یا توافقی از مسیر پرداخت آزمایشی عبور نمی‌کند.' }, { status: 400 });
    }
    const fractionalDigits = amount.split('.')[1]?.length ?? 0;
    if (fractionalDigits > currency.decimalPlaces) {
      return NextResponse.json({ error: 'تعداد رقم‌های اعشار قیمت از دقت مجاز این ارز بیشتر است.' }, { status: 400 });
    }

    const paymentId = randomUUID();
    const subscriptionId = randomUUID();
    const now = new Date();
    let created = false;
    let resolvedPaymentId: string = paymentId;
    let resolvedSubscriptionId: string | null = subscriptionId;
    let paymentStatus = 'pending';

    try {
      await db.transaction(async (tx) => {
        // Serialize subscription creation for this account to avoid two parallel
        // requests creating multiple pending subscriptions with different keys.
        await tx.select({ id: user.id }).from(user)
          .where(eq(user.id, actor.id))
          .for('update');

        const [existingPayment] = await tx.select({
          id: paymentTransactions.id,
          userId: paymentTransactions.userId,
          subscriptionId: paymentTransactions.subscriptionId,
          status: paymentTransactions.status,
          metadata: paymentTransactions.metadata,
        }).from(paymentTransactions)
          .where(eq(paymentTransactions.idempotencyKey, idempotencyKey))
          .limit(1);
        if (existingPayment) {
          if (existingPayment.userId !== actor.id || !isSandboxPaymentMetadata(existingPayment.metadata)) {
            throw new Error('SANDBOX_IDEMPOTENCY_CONFLICT');
          }
          resolvedPaymentId = existingPayment.id;
          resolvedSubscriptionId = existingPayment.subscriptionId;
          paymentStatus = existingPayment.status;
          return;
        }

        const [existingSubscription] = await tx.select({ id: subscriptions.id })
          .from(subscriptions)
          .where(and(
            eq(subscriptions.userId, actor.id),
            inArray(subscriptions.status, ['pending', 'active']),
          ))
          .limit(1);
        if (existingSubscription) throw new Error('SUBSCRIPTION_ALREADY_EXISTS');

        await tx.insert(subscriptions).values({
          id: subscriptionId,
          userId: actor.id,
          planId: plan.id,
          status: 'pending',
          currencyCode: input.currencyCode,
          amount,
          createdAt: now,
          updatedAt: now,
        });

        const inserted = await tx.insert(paymentTransactions).values({
          id: paymentId,
          userId: actor.id,
          subscriptionId,
          provider: `sandbox:${provider.code}`,
          currencyCode: input.currencyCode,
          amount,
          status: 'pending',
          idempotencyKey,
          providerReference: null,
          metadata: {
            mode: 'sandbox',
            noFundsMoved: true,
            simulatedResult: null,
            testOnly: true,
          },
          createdAt: now,
          updatedAt: now,
        }).onConflictDoNothing({ target: paymentTransactions.idempotencyKey })
          .returning({ id: paymentTransactions.id });
        if (!inserted.length) throw new Error('SANDBOX_IDEMPOTENCY_CONFLICT');
        await tx.insert(auditLogs).values({
          id: randomUUID(),
          actorUserId: actor.id,
          action: 'payment.sandbox_created',
          entityType: 'payment',
          entityId: paymentId,
          metadata: {
            sandbox: true,
            noFundsMoved: true,
            providerCode: provider.code,
            currencyCode: input.currencyCode,
          },
          createdAt: now,
        });
        created = true;
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'SUBSCRIPTION_ALREADY_EXISTS') {
        return NextResponse.json({ error: 'برای این حساب یک اشتراک فعال یا در انتظار وجود دارد.' }, { status: 409 });
      }
      if (code === 'SANDBOX_IDEMPOTENCY_CONFLICT') {
        const [existingPayment] = await db.select({
          id: paymentTransactions.id,
          userId: paymentTransactions.userId,
          subscriptionId: paymentTransactions.subscriptionId,
          status: paymentTransactions.status,
          metadata: paymentTransactions.metadata,
        }).from(paymentTransactions)
          .where(eq(paymentTransactions.idempotencyKey, idempotencyKey))
          .limit(1);
        if (existingPayment?.userId === actor.id && isSandboxPaymentMetadata(existingPayment.metadata)) {
          return duplicateResponse(existingPayment);
        }
        return NextResponse.json({ error: 'این درخواست قبلاً پردازش شده است؛ شناسه تازه‌ای بسازید.' }, { status: 409 });
      }
      throw error;
    }

    return NextResponse.json({
      message: 'تراکنش آزمایشی ساخته شد. هیچ پولی دریافت یا منتقل نشده است؛ نتیجه را فقط برای آزمون رابط انتخاب کنید.',
      paymentId: resolvedPaymentId,
      subscriptionId: resolvedSubscriptionId,
      status: paymentStatus,
      testOnly: true,
      noFundsMoved: true,
    }, { status: created ? 201 : 200 });
  } catch {
    return NextResponse.json({ error: 'ایجاد تراکنش آزمایشی انجام نشد.' }, { status: 503 });
  }
}
