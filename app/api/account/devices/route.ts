import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { userDevices } from '@/lib/server/schema';
import { hasTrustedRequestOrigin } from '@/lib/server/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 2_048;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLATFORMS = new Set(['web', 'android', 'ios', 'windows', 'macos', 'linux']);

export async function POST(request: Request) {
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
    return NextResponse.json({ error: 'مشخصات دستگاه معتبر نیست.' }, { status: 400, headers: noStore });
  }

  const input = body as Record<string, unknown>;
  const deviceKey = typeof input.deviceKey === 'string' ? input.deviceKey.trim() : '';
  const deviceName = typeof input.deviceName === 'string' ? input.deviceName.trim() : '';
  const platform = typeof input.platform === 'string' ? input.platform.trim().toLowerCase() : '';
  if (!UUID_PATTERN.test(deviceKey) || !deviceName || deviceName.length > 80
    || /[\u0000-\u001f\u007f]/.test(deviceName) || !PLATFORMS.has(platform)) {
    return NextResponse.json({ error: 'شناسه یا مشخصات دستگاه معتبر نیست.' }, { status: 400, headers: noStore });
  }

  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401, headers: noStore });

    const db = getDb();
    const [existing] = await db.select({
      id: userDevices.id,
      revokedAt: userDevices.revokedAt,
    }).from(userDevices)
      .where(and(eq(userDevices.userId, actor.id), eq(userDevices.deviceKey, deviceKey)))
      .limit(1);

    if (existing?.revokedAt) {
      return NextResponse.json({
        error: 'DEVICE_REVOKED',
        message: 'دسترسی این دستگاه لغو شده است. برای استفاده دوباره، شناسه تازه ثبت کنید.',
      }, { status: 409, headers: noStore });
    }

    if (existing) {
      const updated = await db.update(userDevices)
        .set({ deviceName, platform, lastSeenAt: new Date() })
        .where(and(eq(userDevices.id, existing.id), isNull(userDevices.revokedAt)))
        .returning({ id: userDevices.id });
      if (!updated.length) {
        return NextResponse.json({ error: 'DEVICE_REVOKED' }, { status: 409, headers: noStore });
      }
      return NextResponse.json({ message: 'دستگاه فعال است.', created: false }, { headers: noStore });
    }

    const inserted = await db.insert(userDevices).values({
      id: randomUUID(),
      userId: actor.id,
      deviceKey,
      deviceName,
      platform,
      lastSeenAt: new Date(),
      createdAt: new Date(),
    }).onConflictDoNothing({
      target: [userDevices.userId, userDevices.deviceKey],
    }).returning({ id: userDevices.id });

    if (inserted.length) {
      await writePanelAudit(actor.id, 'user_device.registered', 'user_device', inserted[0].id, { platform });
      return NextResponse.json({ message: 'دستگاه ثبت شد.', created: true }, { status: 201, headers: noStore });
    }

    // A concurrent request registered the same device key. Re-read it and
    // update only if it is still active; never resurrect a revoked device.
    const [raced] = await db.select({
      id: userDevices.id,
      revokedAt: userDevices.revokedAt,
    }).from(userDevices)
      .where(and(eq(userDevices.userId, actor.id), eq(userDevices.deviceKey, deviceKey)))
      .limit(1);
    if (!raced || raced.revokedAt) {
      return NextResponse.json({ error: 'DEVICE_REVOKED' }, { status: 409, headers: noStore });
    }
    const updated = await db.update(userDevices)
      .set({ deviceName, platform, lastSeenAt: new Date() })
      .where(and(eq(userDevices.id, raced.id), isNull(userDevices.revokedAt)))
      .returning({ id: userDevices.id });
    if (!updated.length) return NextResponse.json({ error: 'DEVICE_REVOKED' }, { status: 409, headers: noStore });

    return NextResponse.json({ message: 'دستگاه فعال است.', created: false }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'ثبت دستگاه انجام نشد.' }, { status: 503, headers: noStore });
  }
}
