import { randomUUID } from 'node:crypto';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import { getDb } from '@/lib/server/db';
import { auditLogs } from '@/lib/server/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  if (!isCloudAuthConfigured()) {
    return NextResponse.json({ error: 'سرویس حساب ابری آماده نیست.' }, { status: 503, headers: noStore });
  }

  let trustedOrigins: string[];
  try {
    trustedOrigins = resolveTrustedOrigins();
  } catch {
    return NextResponse.json({ error: 'مبدأ امن برنامه پیکربندی نشده است.' }, { status: 503, headers: noStore });
  }
  const origin = request.headers.get('origin');
  if (!origin || !trustedOrigins.includes(origin)) {
    return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  }

  try {
    const requestHeaders = await headers();
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: requestHeaders });
    if (!current?.user?.id || !current.session?.id) {
      return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });
    }

    const revoked = await auth.api.revokeOtherSessions({ headers: requestHeaders });
    if (revoked.status !== true) {
      return NextResponse.json({ error: 'لغو نشست‌های دیگر تأیید نشد.' }, { status: 503, headers: noStore });
    }

    const auditRecorded = await getDb().insert(auditLogs).values({
      id: randomUUID(),
      actorUserId: current.user.id,
      action: 'session.other_sessions_revoked',
      entityType: 'user',
      entityId: current.user.id,
      metadata: { currentSessionPreserved: true, scope: 'own-account' },
    }).then(() => true).catch(() => false);

    return NextResponse.json({
      message: auditRecorded
        ? 'همه نشست‌های دیگر لغو شدند؛ نشست این دستگاه فعال است.'
        : 'نشست‌های دیگر لغو شدند، اما ثبت گزارش امنیتی کامل نشد.',
    }, { status: 200, headers: noStore });
  } catch {
    return NextResponse.json({ error: 'خروج از نشست‌های دیگر انجام نشد. دوباره تلاش کنید.' }, { status: 503, headers: noStore });
  }
}
