import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { bulkImportJobs, systemSettings, user } from '@/lib/server/schema';
import { resolveTrustedOrigins } from '@/lib/server/cloud-config';
import { validateBulkImportRows } from '@/lib/server/bulk-import-validation';
import { isBulkInvitationConfigured, sendBulkInvitation } from '@/lib/server/bulk-import-invitations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REQUEST_BYTES = 512 * 1024;
const MAX_EXECUTION_ROWS = 100;

function safeFileName(value: unknown): string {
  if (typeof value !== 'string') return 'daap-import.xlsx';
  const leaf = value.trim().split(/[\\/]/).pop() || '';
  const cleaned = leaf.replace(/[\\u0000-\\u001f\\u007f]/g, '').slice(0, 120);
  return cleaned.toLowerCase().endsWith('.xlsx') ? cleaned : 'daap-import.xlsx';
}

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

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    if (!isTrustedRequest(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
    if (!isBulkInvitationConfigured()) {
      return NextResponse.json({ error: 'برای اجرای دعوت گروهی، پایگاه داده، احراز هویت و قالب مستقل پیامک دعوت باید پیکربندی شوند.' }, { status: 503 });
    }

    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'اطلاعات اجرا بیش از حد مجاز است.' }, { status: 413 });
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'اطلاعات اجرا بیش از حد مجاز است.' }, { status: 413 });
    }

    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    let rows;
    try { rows = validateBulkImportRows(input.rows); }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'ردیف‌های فایل معتبر نیستند.' }, { status: 400 });
    }
    if (rows.length > MAX_EXECUTION_ROWS) {
      return NextResponse.json({ error: 'برای پایداری سرویس، در هر اجرا حداکثر ۱۰۰ حساب پردازش می‌شود. فایل را به چند بخش تقسیم کنید.' }, { status: 400 });
    }

    const db = getDb();
    const [featureSetting] = await db.select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, 'bulk_user_import_enabled'))
      .limit(1);
    if (featureSetting?.value !== true) {
      return NextResponse.json({ error: 'ورود گروهی هنوز در تنظیمات مدیر فعال نشده است.' }, { status: 403 });
    }

    const readyRows = rows.filter((row) => row.status === 'ready' && row.phoneNumber);
    const phoneNumbers = [...new Set(readyRows.map((row) => row.phoneNumber as string))];
    const candidateContactEmails = [...new Set(readyRows
      .map((row) => row.email?.toLowerCase())
      .filter((email): email is string => Boolean(email)))];
    const candidateLoginEmails = [...new Set(readyRows.map((row) =>
      `phone-${(row.phoneNumber as string).replace(/\\D/g, '')}@phone.daap.invalid`.toLowerCase()
    ))];

    const [existingPhoneRows, existingContactEmails, existingLoginEmails] = await Promise.all([
      phoneNumbers.length
        ? db.select({
            id: user.id,
            phoneNumber: user.phoneNumber,
            email: user.email,
            contactEmail: user.contactEmail,
            mustChangePassword: user.mustChangePassword,
            phoneNumberVerified: user.phoneNumberVerified,
          }).from(user).where(inArray(user.phoneNumber, phoneNumbers))
        : Promise.resolve([]),
      candidateContactEmails.length
        ? db.select({ email: user.contactEmail }).from(user).where(inArray(user.contactEmail, candidateContactEmails))
        : Promise.resolve([]),
      candidateLoginEmails.length
        ? db.select({ email: user.email }).from(user).where(inArray(user.email, candidateLoginEmails))
        : Promise.resolve([]),
    ]);
    const existingByPhone = new Map(
      existingPhoneRows.filter((item) => item.phoneNumber).map((item) => [item.phoneNumber as string, item]),
    );
    const existingContactEmailSet = new Set(existingContactEmails.map((item) => item.email?.toLowerCase()).filter(Boolean));
    const existingLoginEmailSet = new Set(existingLoginEmails.map((item) => item.email.toLowerCase()));

    const jobId = randomUUID();
    const fileName = safeFileName(input.fileName);
    const totalRows = rows.length;
    let createdCount = 0;
    let invitedCount = 0;
    let retriedInvitations = 0;
    let skippedCount = rows.filter((row) => row.status === 'duplicate').length;
    let failedCount = rows.filter((row) => row.status === 'invalid').length;
    let smsFailedCount = 0;

    for (const row of readyRows) {
      const phoneNumber = row.phoneNumber as string;
      const pendingAccount = existingByPhone.get(phoneNumber);

      if (pendingAccount) {
        const sameContactEmail = !row.email || pendingAccount.contactEmail?.toLowerCase() === row.email.toLowerCase();
        if (pendingAccount.mustChangePassword && !pendingAccount.phoneNumberVerified && sameContactEmail) {
          retriedInvitations += 1;
          try {
            await sendBulkInvitation(phoneNumber);
            invitedCount += 1;
          } catch {
            smsFailedCount += 1;
          }
        } else {
          skippedCount += 1;
        }
        continue;
      }

      const loginEmail = `phone-${phoneNumber.replace(/\\D/g, '')}@phone.daap.invalid`.toLowerCase();
      const contactEmail = row.email?.toLowerCase() || null;
      if (existingLoginEmailSet.has(loginEmail) || (contactEmail && existingContactEmailSet.has(contactEmail))) {
        skippedCount += 1;
        continue;
      }

      const now = new Date();
      const inserted = await db.insert(user).values({
        id: randomUUID(),
        name: row.name,
        email: loginEmail,
        emailVerified: true,
        contactEmail,
        createdAt: now,
        updatedAt: now,
        phoneNumber,
        phoneNumberVerified: false,
        role: 'user',
        banned: false,
        mustChangePassword: true,
      }).onConflictDoNothing().returning({
        id: user.id,
        phoneNumber: user.phoneNumber,
        email: user.email,
        contactEmail: user.contactEmail,
        mustChangePassword: user.mustChangePassword,
        phoneNumberVerified: user.phoneNumberVerified,
      });

      if (!inserted.length) {
        skippedCount += 1;
        continue;
      }

      const created = inserted[0];
      existingByPhone.set(phoneNumber, created);
      existingLoginEmailSet.add(loginEmail);
      if (contactEmail) existingContactEmailSet.add(contactEmail);
      createdCount += 1;

      // No password or OTP is sent here. The invitation tells the user to request
      // a one-time code in the app; the verified OTP session then sets their password.
      try {
        await sendBulkInvitation(phoneNumber);
        invitedCount += 1;
      } catch {
        smsFailedCount += 1;
      }
    }

    const status = failedCount > 0 || smsFailedCount > 0 ? 'completed_with_errors' : 'completed';
    const report = {
      invitedCount,
      retriedInvitations,
      invitationDeliveryFailures: smsFailedCount,
      previewOnly: false,
      credentialsSentBySms: false,
      phoneOtpRequired: true,
      passwordChangeRequired: true,
    };
    await db.insert(bulkImportJobs).values({
      id: jobId,
      createdBy: actor.id,
      fileName,
      status,
      totalRows,
      createdCount,
      skippedCount,
      failedCount,
      report,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await writePanelAudit(actor.id, 'bulk_import.executed', 'bulk_import_job', jobId, {
      fileName,
      totalRows,
      createdCount,
      invitedCount,
      retriedInvitations,
      skippedCount,
      failedCount,
      smsFailedCount,
    });

    return NextResponse.json({
      message: 'پردازش ورود گروهی پایان یافت؛ کاربران برای ورود با OTP موبایل دعوت شدند و باید پس از تأیید شماره رمز خود را بسازند.',
      jobId,
      summary: { totalRows, createdCount, invitedCount, retriedInvitations, skippedCount, failedCount, smsFailedCount },
    });
  } catch {
    return NextResponse.json({ error: 'اجرای ورود گروهی انجام نشد؛ تنظیمات پایگاه داده، احراز هویت و پیامک را بررسی کنید.' }, { status: 503 });
  }
}
