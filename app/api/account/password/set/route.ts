import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import { account as authAccount, auditLogs, user } from '@/lib/server/schema';
import { validatePasswordRotationPayload } from '@/lib/server/password-rotation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noStore });
}

export async function POST(request: Request) {
  let passwordSet = false;
  let sessionsRevoked = false;

  if (!isCloudAuthConfigured()) {
    return jsonError('سرویس حساب ابری هنوز پیکربندی نشده است.', 503);
  }

  const origin = request.headers.get('origin');
  let trustedOrigins: string[];
  try {
    trustedOrigins = resolveTrustedOrigins();
  } catch {
    return jsonError('مبدأ امن برنامه پیکربندی نشده است.', 503);
  }
  if (!origin || !trustedOrigins.includes(origin)) {
    return jsonError('مبدأ درخواست مجاز نیست.', 403);
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 2_048) return jsonError('درخواست بیش از حد مجاز است.', 413);

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2_048) {
      return jsonError('درخواست بیش از حد مجاز است.', 413);
    }
    body = JSON.parse(raw);
  } catch {
    return jsonError('ساختار درخواست ایجاد رمز معتبر نیست.', 400);
  }

  try {
    const requestHeaders = await headers();
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: requestHeaders });
    const userId = session?.user?.id;
    if (typeof userId !== 'string' || !userId) {
      return jsonError('برای ایجاد رمز ابتدا وارد حساب شوید.', 401);
    }

    const rows = await getDb()
      .select({ banned: user.banned, mustChangePassword: user.mustChangePassword })
      .from(user)
      .where(eq(user.id, userId))
      .limit(1);
    const currentUser = rows[0];
    if (!currentUser || currentUser.banned) return jsonError('حساب کاربری در دسترس نیست.', 403);
    if (currentUser.mustChangePassword) {
      return jsonError('ابتدا فرایند تغییر رمز اولیه را کامل کنید.', 409);
    }

    const credentialRows = await getDb()
      .select({ id: authAccount.id })
      .from(authAccount)
      .where(and(eq(authAccount.userId, userId), eq(authAccount.providerId, 'credential')))
      .limit(1);
    if (credentialRows.length) {
      return jsonError('این حساب رمز عبور دارد؛ برای تغییر آن باید رمز فعلی را وارد کنید.', 409);
    }

    const validated = validatePasswordRotationPayload(body, false);
    if (!validated.ok) return jsonError(validated.error, 400);

    await auth.api.setPassword({
      body: { newPassword: validated.value.newPassword },
      headers: requestHeaders,
    });
    passwordSet = true;

    await auth.api.revokeOtherSessions({ headers: requestHeaders });
    sessionsRevoked = true;

    await getDb().insert(auditLogs).values({
      id: randomUUID(),
      actorUserId: userId,
      action: 'account.password_created',
      entityType: 'user',
      entityId: userId,
      metadata: { otherSessionsRevoked: true, method: 'phone-otp-first-password' },
    });

    return NextResponse.json({
      message: 'رمز عبور ایجاد شد و نشست‌های دیگر حساب لغو شدند.',
    }, { status: 200, headers: noStore });
  } catch {
    if (passwordSet && sessionsRevoked) {
      return jsonError('رمز عبور و خروج از نشست‌های دیگر انجام شد، اما ثبت گزارش امنیتی کامل نشد.', 503);
    }
    if (passwordSet) {
      return jsonError('رمز عبور ایجاد شد، اما لغو نشست‌های دیگر کامل نشد. از دستگاه‌های ناشناس خارج شوید.', 503);
    }
    return jsonError('ایجاد رمز انجام نشد. وضعیت ورود را بررسی کنید و دوباره تلاش کنید.', 400);
  }
}
