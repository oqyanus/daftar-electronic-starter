import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { planPrices, subscriptionPlans } from '@/lib/server/schema';

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const body = await request.json();
    const code = typeof body.code==='string'?body.code.trim():''; const title = typeof body.title==='string'?body.title.trim():''; const tier = typeof body.tier==='string'?body.tier.trim():'';
    const amount = Number(body.amount); const currencyCode = typeof body.currencyCode==='string'?body.currencyCode.trim().toUpperCase():'';
    if (!/^[a-z0-9-]{2,40}$/.test(code) || title.length<2 || title.length>100 || !tier || tier.length>40 || !currencyCode || !Number.isFinite(amount) || amount<0) return NextResponse.json({ error: 'اطلاعات طرح معتبر نیست.' }, { status: 400 });
    const durationDays = Number.isInteger(body.durationDays)&&body.durationDays>0?body.durationDays:null; const durationMonths = Number.isInteger(body.durationMonths)&&body.durationMonths>0?body.durationMonths:null;
    if (durationDays && durationMonths) return NextResponse.json({ error: 'مدت را فقط بر حسب روز یا ماه وارد کنید.' }, { status: 400 });
    const db = getDb(); const id = randomUUID(); const features = Array.isArray(body.features)?body.features.filter((x:unknown): x is string => typeof x==='string').slice(0,30):[];
    await db.transaction(async tx => {
      await tx.insert(subscriptionPlans).values({ id, code, tier, title, durationDays, durationMonths, features, enabled:true, sortOrder:0 });
      await tx.insert(planPrices).values({ id:randomUUID(), planId:id, currencyCode, amount:String(amount), enabled:true });
    });
    await writePanelAudit(actor.id, 'subscription_plan.created', 'subscription_plan', id, { code, currencyCode, amount });
    return NextResponse.json({ message: 'طرح و قیمت آن ثبت شد.' }, { status: 201 });
  } catch { return NextResponse.json({ error: 'ثبت طرح انجام نشد؛ کد طرح یا ارز ممکن است تکراری یا تعریف‌نشده باشد.' }, { status: 503 }); }
}