import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { paymentTransactions } from '@/lib/server/schema';
import { isSandboxPaymentMetadata } from '@/lib/server/sandbox-payments';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'شناسه تراکنش معتبر نیست.' }, { status: 400 });
    }
    const body: unknown = await request.json();
    if (!body || typeof body !== 'object' || !['succeeded', 'failed'].includes(String((body as Record<string, unknown>).status))) {
      return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    }
    const nextStatus = (body as { status: 'succeeded' | 'failed' }).status;
    const db = getDb();
    const [row] = await db.select({
      id: paymentTransactions.id,
      status: paymentTransactions.status,
      provider: paymentTransactions.provider,
      metadata: paymentTransactions.metadata,
    }).from(paymentTransactions)
      .where(eq(paymentTransactions.id, id))
      .limit(1);
    if (!row) return NextResponse.json({ error: 'تراکنش پیدا نشد.' }, { status: 404 });
    if (row.provider.startsWith('sandbox:') || isSandboxPaymentMetadata(row.metadata)) {
      return NextResponse.json({ error: 'تراکنش آزمایشی فقط از مسیر شبیه‌سازی مخصوص خودش تعیین تکلیف می‌شود.' }, { status: 403 });
    }
    if (row.status !== 'pending') return NextResponse.json({ error: 'این تراکنش قبلاً تعیین تکلیف شده است.' }, { status: 409 });

    const updated = await db.update(paymentTransactions)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(and(eq(paymentTransactions.id, id), eq(paymentTransactions.status, 'pending')))
      .returning({ id: paymentTransactions.id });
    if (!updated.length) return NextResponse.json({ error: 'وضعیت تراکنش هم‌زمان تغییر کرده است؛ فهرست را تازه‌سازی کنید.' }, { status: 409 });

    await writePanelAudit(actor.id, 'payment.status_changed', 'payment', id, {
      from: row.status,
      to: nextStatus,
      manual: true,
    });
    return NextResponse.json({ message: 'وضعیت تراکنش ثبت شد.' });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت پرداخت انجام نشد.' }, { status: 503 });
  }
}
