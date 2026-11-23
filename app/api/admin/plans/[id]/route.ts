import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { subscriptionPlans } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'وضعیت طرح نامعتبر است.' }, { status: 400 });
    const rows = await getDb().update(subscriptionPlans).set({ enabled: body.enabled, updatedAt: new Date() }).where(eq(subscriptionPlans.id, id)).returning({ id: subscriptionPlans.id });
    if (!rows.length) return NextResponse.json({ error: 'طرح پیدا نشد.' }, { status: 404 });
    await writePanelAudit(actor.id, 'subscription_plan.status_changed', 'subscription_plan', id, { enabled: body.enabled });
    return NextResponse.json({ message: body.enabled ? 'طرح فعال شد.' : 'طرح غیرفعال شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت طرح انجام نشد.' }, { status: 503 }); }
}