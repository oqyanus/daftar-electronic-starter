import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { subscriptionPlans, subscriptions } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['active','rejected','cancelled'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const [row] = await db.select({ id: subscriptions.id, status: subscriptions.status, planId: subscriptions.planId, durationDays: subscriptionPlans.durationDays, durationMonths: subscriptionPlans.durationMonths }).from(subscriptions).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).where(eq(subscriptions.id, id)).limit(1);
    if (!row) return NextResponse.json({ error: 'اشتراک پیدا نشد.' }, { status: 404 });
    const now = new Date(); let endsAt: Date | null = null;
    if (body.status === 'active') { if (row.durationDays) endsAt = new Date(now.getTime()+row.durationDays*86400000); else if (row.durationMonths) { endsAt = new Date(now); endsAt.setMonth(endsAt.getMonth()+row.durationMonths); } }
    await db.update(subscriptions).set({ status: body.status, startsAt: body.status==='active'?now:null, endsAt: body.status==='active'?endsAt:null, updatedAt: now }).where(eq(subscriptions.id,id));
    await writePanelAudit(actor.id, 'subscription.status_changed', 'subscription', id, { from: row.status, to: body.status });
    return NextResponse.json({ message: body.status==='active'?'اشتراک فعال شد.':'درخواست اشتراک تعیین تکلیف شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت اشتراک انجام نشد.' }, { status: 503 }); }
}