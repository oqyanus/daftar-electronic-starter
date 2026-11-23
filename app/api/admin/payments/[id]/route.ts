import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { paymentTransactions } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['succeeded','failed'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const [row] = await db.select({ id: paymentTransactions.id, status: paymentTransactions.status }).from(paymentTransactions).where(eq(paymentTransactions.id,id)).limit(1);
    if (!row) return NextResponse.json({ error: 'تراکنش پیدا نشد.' }, { status: 404 });
    await db.update(paymentTransactions).set({ status: body.status, updatedAt: new Date() }).where(eq(paymentTransactions.id,id));
    await writePanelAudit(actor.id, 'payment.status_changed', 'payment', id, { from: row.status, to: body.status, manual: true });
    return NextResponse.json({ message: 'وضعیت تراکنش ثبت شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت پرداخت انجام نشد.' }, { status: 503 }); }
}