import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { account as authAccount, auditLogs, user } from '@/lib/server/schema';
import { validatePasswordRotationPayload } from '@/lib/server/password-rotation';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  let credentialChanged = false;
  if (!isCloudAuthConfigured()) {
    return NextResponse.json({ error: 'سرویس حساب ابری هنوز پیکربندی نشده است.' }, { status: 503, headers: noStore });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > 2_048) {
    return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 2_048) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'ساختار درخواست تغییر رمز معتبر نیست.' }, { status: 400, headers: noStore });
  }

  try {
    const requestHeaders = await headers();
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: requestHeaders });
    const sessionUserId = session?.user?.id;
    if (typeof sessionUserId !== 'string' || !sessionUserId) {
      return NextResponse.json({ error: 'برای تغییر رمز ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });
    }

    const rows = await getDb()
      .select({ mustChangePassword: user.mustChangePassword, banned: user.banned })
      .from(user)
      .where(eq(user.id, sessionUserId))
      .limit(1);
    const account = rows[0];
    if (!account || account.banned) {
      return NextResponse.json({ error: 'حساب کاربری در دسترس نیست.' }, { status: 403, headers: noStore });
    }
    if (!account.mustChangePassword) {
      return NextResponse.json({ error: 'برای این حساب تغییر اجباری رمز ثبت نشده است.' }, { status: 409, headers: noStore });
    }

    const credentialRows = await getDb()
      .select({ id: authAccount.id })
      .from(authAccount)
      .where(and(eq(authAccount.userId, sessionUserId), eq(authAccount.providerId, 'credential')))
      .limit(1);
    const requiresCurrentPassword = credentialRows.length > 0;
    const validated = validatePasswordRotationPayload(body, requiresCurrentPassword);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400, headers: noStore });
    }

    if (requiresCurrentPassword) {
      // Existing credential accounts must prove their temporary/current password.
      await auth.api.changePassword({
        body: {
          currentPassword: validated.value.currentPassword!,
          newPassword: validated.value.newPassword,
          revokeOtherSessions: true,
        },
        headers: requestHeaders,
      });
      credentialChanged = true;
    } else {
      // Phone-OTP-only accounts have no previous password to prove. Their verified session
      // authorizes setting the first credential; other sessions are then revoked.
      await auth.api.setPassword({
        body: { newPassword: validated.value.newPassword },
        headers: requestHeaders,
      });
      credentialChanged = true;
      await auth.api.revokeOtherSessions({ headers: requestHeaders });
    }

    const db = getDb();
    await db.transaction(async (tx) => {
      const updated = await tx.update(user)
        .set({ mustChangePassword: false, updatedAt: new Date() })
        .where(and(eq(user.id, sessionUserId), eq(user.mustChangePassword, true)))
        .returning({ id: user.id });
      if (!updated.length) throw new Error('PASSWORD_ROTATION_FLAG_NOT_UPDATED');

      await tx.insert(auditLogs).values({
        id: randomUUID(),
        actorUserId: sessionUserId,
        action: 'account.password_rotated',
        entityType: 'user',
        entityId: sessionUserId,
        metadata: { forcedFirstLoginChange: true, otherSessionsRevoked: true, method: requiresCurrentPassword ? 'change-password' : 'phone-otp-first-password' },
      });
    });

    return NextResponse.json({
      message: 'رمز عبور تغییر کرد. نشست‌های دیگر نیز لغو شدند.',
    }, { status: 200, headers: noStore });
  } catch {
    return credentialChanged
      ? NextResponse.json({
          error: 'رمز عبور تغییر کرده است، اما ثبت تکمیل تغییر اجباری انجام نشد. با رمز جدید دوباره وارد شوید و تلاش کنید.',
        }, { status: 503, headers: noStore })
      : NextResponse.json({
          error: 'تغییر رمز انجام نشد. رمز فعلی را بررسی کنید و دوباره تلاش کنید.',
        }, { status: 400, headers: noStore });
  }
}
