import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { currencies } from '@/lib/server/schema';
import { parseCurrencyInput } from '@/lib/server/finance-validation';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const input = parseCurrencyInput(await request.json());
    if (!input) return NextResponse.json({ error: 'کد، نام، نماد یا تعداد اعشار ارز معتبر نیست.' }, { status: 400 });

    const rows = await getDb().insert(currencies).values({
      ...input,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).onConflictDoNothing({ target: currencies.code }).returning({ code: currencies.code });
    if (!rows.length) return NextResponse.json({ error: 'این کد ارز قبلاً ثبت شده است.' }, { status: 409 });

    await writePanelAudit(actor.id, 'currency.created', 'currency', input.code, {
      kind: input.kind,
      decimalPlaces: input.decimalPlaces,
    });
    return NextResponse.json({ message: 'ارز جدید ثبت شد.' }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'ثبت ارز انجام نشد.' }, { status: 503 });
  }
}
