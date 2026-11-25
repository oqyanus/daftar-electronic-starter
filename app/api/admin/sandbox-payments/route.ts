import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { systemSettings } from '@/lib/server/schema';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

export async function PATCH(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود مدیر لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    if (!isTrustedRequest(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });

    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 1024) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413 });
    }
    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || typeof (body as Record<string, unknown>).enabled !== 'boolean') {
      return NextResponse.json({ error: 'وضعیت پرداخت آزمایشی معتبر نیست.' }, { status: 400 });
    }
    const enabled = (body as { enabled: boolean }).enabled;
    const now = new Date();
    const db = getDb();
    await db.insert(systemSettings).values({
      key: 'sandbox_payments_enabled',
      value: enabled,
      updatedBy: actor.id,
      updatedAt: now,
    }).onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: enabled, updatedBy: actor.id, updatedAt: now },
    });
    await writePanelAudit(actor.id, enabled ? 'sandbox_payments.enabled' : 'sandbox_payments.disabled', 'system_setting', 'sandbox_payments_enabled');
    return NextResponse.json({
      message: enabled
        ? 'حالت پرداخت آزمایشی فعال شد؛ هیچ دریافت یا انتقال وجه واقعی انجام نمی‌شود.'
        : 'حالت پرداخت آزمایشی غیرفعال شد.',
    });
  } catch {
    return NextResponse.json({ error: 'تغییر وضعیت پرداخت آزمایشی انجام نشد.' }, { status: 503 });
  }
}
