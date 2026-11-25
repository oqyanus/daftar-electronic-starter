import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies } from '@/lib/server/schema';
import { parseCurrencyInput } from '@/lib/server/finance-validation';

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const input = parseCurrencyInput(await request.json());
    if (!input) return NextResponse.json({ error: 'کد، نام، نماد یا تعداد اعشار ارز معتبر نیست.' }, { status: 400 });

    await getDb().insert(currencies).values({
      ...input,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await writePanelAudit(actor.id, 'currency.created', 'currency', input.code, {
      kind: input.kind,
      decimalPlaces: input.decimalPlaces,
    });
    return NextResponse.json({ message: 'ارز جدید ثبت شد.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'ثبت ارز انجام نشد؛ کد ارز ممکن است تکراری باشد.' }, { status: 409 });
  }
}
