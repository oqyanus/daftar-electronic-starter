import { randomUUID } from 'node:crypto';
import { inArray, eq, or } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { bulkImportJobs, systemSettings, user } from '@/lib/server/schema';
import { getCloudConfigStatus } from '@/lib/server/cloud-config';
import { validateBulkImportRows } from '@/lib/server/bulk-import-validation';
import { isBulkInvitationConfigured } from '@/lib/server/bulk-import-invitations';

import { hasTrustedRequestOrigin } from '@/lib/server/request-security';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REQUEST_BYTES = 512 * 1024;

function safeFileName(value: unknown): string {
  if (typeof value !== 'string') return 'daap-import.xlsx';
  const leaf = value.trim().split(/[\\/]/).pop() || '';
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 120);
  return cleaned.toLowerCase().endsWith('.xlsx') ? cleaned : 'daap-import.xlsx';
}

export async function POST(request: Request) {
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: 'مبدأ درخواست مجاز نیست.' }, { status: 403 });
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });

    const declaredLength = Number(request.headers.get('content-length') || 0);
    if (declaredLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'اطلاعات پیش‌نمایش بیش از حد مجاز است.' }, { status: 413 });
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return NextResponse.json({ error: 'اطلاعات پیش‌نمایش بیش از حد مجاز است.' }, { status: 413 });
    }

    let body: unknown;
    try { body = JSON.parse(rawBody); }
    catch { return NextResponse.json({ error: 'درخواست پیش‌نمایش JSON معتبر نیست.' }, { status: 400 }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'ساختار درخواست معتبر نیست.' }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    let previewRows;
    try { previewRows = validateBulkImportRows(input.rows); }
    catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'ردیف‌های فایل معتبر نیستند.' }, { status: 400 });
    }

    const phoneNumbers = [...new Set(previewRows
      .filter((row) => row.status === 'ready' && row.phoneNumber)
      .map((row) => row.phoneNumber as string))];
    const emails = [...new Set(previewRows
      .filter((row) => row.status === 'ready' && row.email)
      .map((row) => row.email as string))];
    const db = getDb();
    const [phoneMatches, emailMatches, importSetting] = await Promise.all([
      phoneNumbers.length
        ? db.select({ phoneNumber: user.phoneNumber }).from(user).where(inArray(user.phoneNumber, phoneNumbers))
        : Promise.resolve([]),
      emails.length
        ? db.select({ email: user.email, contactEmail: user.contactEmail }).from(user)
          .where(or(inArray(user.email, emails), inArray(user.contactEmail, emails)))
        : Promise.resolve([]),
      db.select({ value: systemSettings.value }).from(systemSettings)
        .where(eq(systemSettings.key, 'bulk_user_import_enabled')).limit(1),
    ]);
    const existingPhones = new Set(phoneMatches.map((item) => item.phoneNumber).filter(Boolean));
    const existingEmails = new Set(emailMatches.flatMap((item) => [item.email, item.contactEmail].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase())));
    const rows = previewRows.map((row) => {
      if (row.status !== 'ready') return row;
      const issues = [...row.issues];
      if (row.phoneNumber && existingPhones.has(row.phoneNumber)) issues.push('این شماره موبایل قبلاً در داپ ثبت شده است.');
      if (row.email && existingEmails.has(row.email)) issues.push('این ایمیل قبلاً در داپ ثبت شده است.');
      return issues.length
        ? { ...row, status: 'duplicate' as const, issues }
        : row;
    });

    const readyRows = rows.filter((row) => row.status === 'ready').length;
    const duplicateRows = rows.filter((row) => row.status === 'duplicate').length;
    const invalidRows = rows.filter((row) => row.status === 'invalid').length;
    const smsDeliveryConfigured = getCloudConfigStatus().smsDeliveryConfigured;
    const accountCreationFeatureEnabled = importSetting[0]?.value === true;
    const bulkInvitationConfigured = isBulkInvitationConfigured();
    const canCreateAccounts = accountCreationFeatureEnabled && bulkInvitationConfigured;
    const fileName = safeFileName(input.fileName);
    const report = {
      validRows: readyRows,
      duplicateRows,
      invalidRows,
      smsDeliveryConfigured,
      accountCreationFeatureEnabled,
      accountCreationImplemented: true,
      bulkInvitationConfigured,
    };

    const jobId = randomUUID();
    await db.insert(bulkImportJobs).values({
      id: jobId,
      createdBy: actor.id,
      fileName,
      status: 'previewed',
      totalRows: rows.length,
      createdCount: 0,
      skippedCount: duplicateRows + invalidRows,
      failedCount: invalidRows,
      report,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await writePanelAudit(actor.id, 'bulk_import.previewed', 'bulk_import_job', jobId, {
      fileName,
      totalRows: rows.length,
      validRows: readyRows,
      duplicateRows,
      invalidRows,
      smsDeliveryConfigured,
    });

    return NextResponse.json({
      message: canCreateAccounts
        ? 'پیش‌نمایش انجام شد. در صورت تأیید شما، حساب‌های آماده ایجاد و پیام دعوت OTP ارسال می‌شود.'
        : 'پیش‌نمایش انجام شد؛ اجرای دعوت تا فعال‌سازی تنظیمات لازم غیرفعال است.',
      jobId,
      summary: { totalRows: rows.length, validRows: readyRows, duplicateRows, invalidRows },
      rows,
      smsDeliveryConfigured,
      accountCreationFeatureEnabled,
      bulkInvitationConfigured,
      canCreateAccounts,
    });
  } catch {
    return NextResponse.json({ error: 'پیش‌نمایش ورود گروهی انجام نشد؛ اتصال پایگاه داده یا دسترسی مدیر را بررسی کنید.' }, { status: 503 });
  }
}
