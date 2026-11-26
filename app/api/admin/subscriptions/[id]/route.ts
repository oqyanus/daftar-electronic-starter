import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { paymentTransactions, subscriptionPlans, subscriptions } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'شناسه اشتراک معتبر نیست.' }, { status: 400 });
    }
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || !['active', 'rejected', 'cancelled'].includes(String((body as Record<string, unknown>).status))) {
      return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    }
    const nextStatus = (body as { status: 'active' | 'rejected' | 'cancelled' }).status;
    const db = getDb();
    const [row] = await db.select({
      id: subscriptions.id,
      status: subscriptions.status,
      durationDays: subscriptionPlans.durationDays,
      durationMonths: subscriptionPlans.durationMonths,
      paymentProvider: paymentTransactions.provider,
    }).from(subscriptions)
      .leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .leftJoin(paymentTransactions, eq(paymentTransactions.subscriptionId, subscriptions.id))
      .where(eq(subscriptions.id, id))
      .limit(1);
    if (!row) return NextResponse.json({ error: 'اشتراک پیدا نشد.' }, { status: 404 });
    if (row.paymentProvider?.startsWith('sandbox:') || row.status.startsWith('sandbox_')) {
      return NextResponse.json({ error: 'تراکنش آزمایشی فقط از مسیر شبیه‌سازی خودش تعیین تکلیف می‌شود و اشتراک واقعی ایجاد نمی‌کند.' }, { status: 403 });
    }
    if (row.status !== 'pending') {
      return NextResponse.json({ error: 'فقط درخواست‌های در انتظار قابل تغییر هستند.' }, { status: 409 });
    }

    const now = new Date();
    let endsAt: Date | null = null;
    if (nextStatus === 'active') {
      if ((row.durationDays ?? 0) > 0) {
        endsAt = new Date(now.getTime() + row.durationDays! * 86400000);
      } else if ((row.durationMonths ?? 0) > 0) {
        endsAt = new Date(now);
        endsAt.setMonth(endsAt.getMonth() + row.durationMonths!);
      }
    }
    const updated = await db.update(subscriptions)
      .set({
        status: nextStatus,
        startsAt: nextStatus === 'active' ? now : null,
        endsAt: nextStatus === 'active' ? endsAt : null,
        updatedAt: now,
      })
      .where(and(eq(subscriptions.id, id), eq(subscriptions.status, 'pending')))
      .returning({ id: subscriptions.id });
    if (!updated.length) return NextResponse.json({ error: 'وضعیت اشتراک هم‌زمان تغییر کرده است؛ فهرست را تازه‌سازی کنید.' }, { status: 409 });
    await writePanelAudit(actor.id, 'subscription.status_changed', 'subscription', id, { from: row.status, to: nextStatus });
    return NextResponse.json({ message: nextStatus === 'active' ? 'اشتراک فعال شد.' : 'درخواست اشتراک تعیین تکلیف شد.' });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت اشتراک انجام نشد.' }, { status: 503 });
  }
}
