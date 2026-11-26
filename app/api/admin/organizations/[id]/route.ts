import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { organizations } from '@/lib/server/schema';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['active','suspended'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const rows = await db.update(organizations).set({ status: body.status, updatedAt: new Date() }).where(eq(organizations.id,id)).returning({ id: organizations.id });
    if (!rows.length) return NextResponse.json({ error: 'سازمان پیدا نشد.' }, { status: 404 });
    await writePanelAudit(actor.id, 'organization.status_changed', 'organization', id, { status: body.status });
    return NextResponse.json({ message: 'وضعیت سازمان تغییر کرد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت سازمان انجام نشد.' }, { status: 503 }); }
}