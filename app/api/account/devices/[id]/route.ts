import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { userDevices } from '@/lib/server/schema';
import { hasTrustedRequestOrigin } from '@/lib/server/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  }

  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: 'شناسه دستگاه معتبر نیست.' }, { status: 400, headers: noStore });

    const rows = await getDb().update(userDevices)
      .set({ revokedAt: new Date() })
      .where(and(
        eq(userDevices.id, id),
        eq(userDevices.userId, actor.id),
        isNull(userDevices.revokedAt),
      ))
      .returning({ id: userDevices.id });
    if (!rows.length) {
      return NextResponse.json({ error: 'دستگاه پیدا نشد یا قبلاً لغو شده است.' }, { status: 404, headers: noStore });
    }

    await writePanelAudit(actor.id, 'user_device.revoked', 'user_device', id);
    return NextResponse.json({ message: 'دسترسی همگام‌سازی دستگاه لغو شد.' }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'لغو دستگاه انجام نشد.' }, { status: 503, headers: noStore });
  }
}
