import { randomUUID } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import { getDb } from '@/lib/server/db';
import { auditLogs, session as authSession } from '@/lib/server/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noStore });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isCloudAuthConfigured()) return errorResponse('سرویس حساب ابری آماده نیست.', 503);

  let trustedOrigins: string[];
  try {
    trustedOrigins = resolveTrustedOrigins();
  } catch {
    return errorResponse('مبدأ امن برنامه پیکربندی نشده است.', 503);
  }
  const origin = request.headers.get('origin');
  if (!origin || !trustedOrigins.includes(origin)) return errorResponse('مبدأ درخواست مجاز نیست.', 403);

  try {
    const requestHeaders = await headers();
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: requestHeaders });
    if (!current?.user?.id || !current.session?.id) return errorResponse('ابتدا وارد حساب شوید.', 401);

    const { id } = await context.params;
    if (!id || id.length > 128) return errorResponse('شناسه نشست معتبر نیست.', 400);
    if (id === current.session.id) return errorResponse('نشست فعلی را از این بخش نمی‌توان لغو کرد.', 409);

    const rows = await getDb()
      .select({ id: authSession.id, token: authSession.token })
      .from(authSession)
      .where(and(
        eq(authSession.id, id),
        eq(authSession.userId, current.user.id),
        gt(authSession.expiresAt, new Date()),
      ))
      .limit(1);
    const target = rows[0];
    if (!target) return errorResponse('نشست پیدا نشد یا دیگر فعال نیست.', 404);

    const revoked = await auth.api.revokeSession({
      body: { token: target.token },
      headers: requestHeaders,
    });
    if (revoked.status !== true) return errorResponse('لغو نشست تأیید نشد.', 503);

    const auditRecorded = await getDb().insert(auditLogs).values({
      id: randomUUID(),
      actorUserId: current.user.id,
      action: 'session.revoked',
      entityType: 'session',
      entityId: id,
      metadata: { scope: 'own-account', currentSessionPreserved: true },
    }).then(() => true).catch(() => false);

    return NextResponse.json({
      message: auditRecorded
        ? 'نشست دستگاه انتخاب‌شده لغو شد.'
        : 'نشست لغو شد، اما ثبت گزارش امنیتی کامل نشد.',
    }, { status: 200, headers: noStore });
  } catch {
    return errorResponse('لغو نشست انجام نشد. وضعیت حساب را بررسی و دوباره تلاش کنید.', 503);
  }
}
