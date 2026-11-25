import { and, desc, eq, gt } from 'drizzle-orm';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { session as authSession } from '@/lib/server/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
  if (!isCloudAuthConfigured()) {
    return NextResponse.json({ error: 'سرویس حساب ابری آماده نیست.' }, { status: 503, headers: noStore });
  }

  try {
    const requestHeaders = await headers();
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: requestHeaders });
    if (!current?.user?.id || !current.session?.id) {
      return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });
    }

    const rows = await getDb()
      .select({
        id: authSession.id,
        userAgent: authSession.userAgent,
        createdAt: authSession.createdAt,
        updatedAt: authSession.updatedAt,
        expiresAt: authSession.expiresAt,
      })
      .from(authSession)
      .where(and(
        eq(authSession.userId, current.user.id),
        gt(authSession.expiresAt, new Date()),
      ))
      .orderBy(desc(authSession.updatedAt))
      .limit(50);

    return NextResponse.json({
      sessions: rows.map((item) => ({
        id: item.id,
        userAgent: item.userAgent,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        expiresAt: item.expiresAt.toISOString(),
        isCurrent: item.id === current.session.id,
      })),
    }, { status: 200, headers: noStore });
  } catch {
    return NextResponse.json({ error: 'دریافت نشست‌های حساب انجام نشد.' }, { status: 503, headers: noStore });
  }
}
