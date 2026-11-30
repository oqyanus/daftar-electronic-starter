import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { user } from '@/lib/server/schema';
import { hasTrustedRequestOrigin } from '@/lib/server/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 4_096;

export async function PATCH(request: Request) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403, headers: noStore });
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'نوع محتوای درخواست باید JSON باشد.' }, { status: 415, headers: noStore });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'درخواست بیش از حد مجاز است.' }, { status: 413, headers: noStore });
    }
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400, headers: noStore });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'اطلاعات حساب معتبر نیست.' }, { status: 400, headers: noStore });
  }

  const name = typeof (body as Record<string, unknown>).name === 'string'
    ? ((body as Record<string, unknown>).name as string).trim()
    : '';
  if (name.length < 2 || name.length > 100) {
    return NextResponse.json({ error: 'نام باید بین ۲ تا ۱۰۰ نویسه باشد.' }, { status: 400, headers: noStore });
  }

  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });

    await getDb().update(user)
      .set({ name, updatedAt: new Date() })
      .where(eq(user.id, actor.id));

    return NextResponse.json({ message: 'مشخصات حساب ذخیره شد.' }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'ذخیره مشخصات انجام نشد.' }, { status: 503, headers: noStore });
  }
}
