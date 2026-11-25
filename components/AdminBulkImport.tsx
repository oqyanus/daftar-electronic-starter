'use client';

import { useState, type ChangeEvent } from 'react';
import { FileSpreadsheet, ShieldCheck, UploadCloud } from 'lucide-react';
import { parseXlsxImportFile } from '@/lib/xlsx-import';

type ImportHistory = {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  createdCount: number;
  skippedCount: number;
  failedCount: number;
  report: Record<string, unknown>;
  createdAt: string;
};

type PreviewRow = {
  rowNumber: number;
  name: string;
  inputMobile: string;
  phoneNumber: string | null;
  email: string | null;
  status: 'ready' | 'duplicate' | 'invalid';
  issues: string[];
};

type PreviewResponse = {
  message: string;
  jobId: string;
  summary: { totalRows: number; validRows: number; duplicateRows: number; invalidRows: number };
  rows: PreviewRow[];
  smsDeliveryConfigured: boolean;
  accountCreationFeatureEnabled: boolean;
  bulkInvitationConfigured: boolean;
  canCreateAccounts: boolean;
};

type ExecutionSummary = {
  totalRows: number;
  createdCount: number;
  invitedCount: number;
  retriedInvitations: number;
  skippedCount: number;
  failedCount: number;
  smsFailedCount: number;
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : '—';
}

const numberFa = (value: number) => value.toLocaleString('fa-IR');
const reportNumber = (report: Record<string, unknown>, key: string): number => {
  const value = report[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};


export default function AdminBulkImport({
  imports,
  smsDeliveryConfigured,
  bulkInvitationConfigured,
  bulkImportEnabled,
}: {
  imports: ImportHistory[];
  smsDeliveryConfigured: boolean;
  bulkInvitationConfigured: boolean;
  bulkImportEnabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [executionSummary, setExecutionSummary] = useState<ExecutionSummary | null>(null);
  const [featureEnabled, setFeatureEnabled] = useState(bulkImportEnabled);
  const [featureBusy, setFeatureBusy] = useState(false);

  async function toggleBulkImport() {
    const nextValue = !featureEnabled;
    if (nextValue && !bulkInvitationConfigured) {
      setError('تا زمان پیکربندی پایگاه داده، احراز هویت، وب‌هوک پیامک و قالب دعوت، ورود گروهی فعال نمی‌شود.');
      return;
    }
    if (nextValue && !window.confirm('ورود گروهی کاربران فعال شود؟ پس از آماده‌شدن پیش‌نمایش، ساخت حساب و ارسال دعوت OTP با تأیید جداگانه مدیر انجام خواهد شد.')) {
      return;
    }

    setFeatureBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'PATCH',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'bulk_user_import_enabled', value: nextValue }),
      });
      const result: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = result && typeof result === 'object' && typeof (result as Record<string, unknown>).error === 'string'
          ? (result as { error: string }).error
          : 'ذخیره وضعیت ورود گروهی انجام نشد.';
        throw new Error(detail);
      }
      setFeatureEnabled(nextValue);
      setPreview((current) => current
        ? { ...current, accountCreationFeatureEnabled: nextValue, canCreateAccounts: nextValue && current.bulkInvitationConfigured }
        : current);
      setMessage(nextValue ? 'ورود گروهی فعال شد؛ اجرای هر فایل همچنان نیازمند تأیید جداگانه است.' : 'ورود گروهی متوقف شد؛ داده‌ها و گزارش‌های قبلی حذف نمی‌شوند.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تغییر وضعیت ورود گروهی انجام نشد.');
    } finally {
      setFeatureBusy(false);
    }
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    setBusy(true);
    setError('');
    setMessage('');
    setPreview(null);
    setExecutionSummary(null);
    setFileName(file.name);
    try {
      const parsed = await parseXlsxImportFile(file);
      const response = await fetch('/api/admin/imports/preview', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, rows: parsed.rows }),
      });
      const result: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = result && typeof result === 'object' && typeof (result as Record<string, unknown>).error === 'string'
          ? (result as { error: string }).error
          : 'اعتبارسنجی فایل انجام نشد.';
        throw new Error(detail);
      }
      setPreview(result as PreviewResponse);
      setMessage((result as PreviewResponse).message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'خواندن یا اعتبارسنجی فایل Excel انجام نشد.');
    } finally {
      setBusy(false);
    }
  }

  async function executeImport() {
    if (!preview || !preview.canCreateAccounts || busy) return;
    const validCount = preview.summary.validRows;
    if (validCount < 1) {
      setError('هیچ ردیف آماده‌ای برای اجرا وجود ندارد.');
      return;
    }
    const confirmed = window.confirm(
      `برای ${numberFa(validCount)} شماره موبایل حساب ایجاد شود و پیام دعوت OTP ارسال شود؟ رمز عبور یا کد ورود در پیامک ارسال نمی‌شود.`
    );
    if (!confirmed) return;

    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/imports/execute', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          rows: preview.rows.map((row) => ({
            name: row.name,
            mobile: row.phoneNumber || row.inputMobile,
            email: row.email || undefined,
            rowNumber: row.rowNumber,
          })),
        }),
      });
      const result: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = result && typeof result === 'object' && typeof (result as Record<string, unknown>).error === 'string'
          ? (result as { error: string }).error
          : 'اجرای ورود گروهی انجام نشد.';
        throw new Error(detail);
      }
      const data = result as { message: string; summary: ExecutionSummary };
      setExecutionSummary(data.summary);
      setMessage(data.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'اجرای ورود گروهی انجام نشد.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="daap-panel-import">
      <section className="daap-panel-card">
        <h2><FileSpreadsheet size={19}/> ورود گروهی کاربران از Excel</h2>
        <p className="daap-panel-muted">فایل .xlsx را بارگذاری کن. ستون‌های «نام» و «شماره موبایل» الزامی‌اند و ستون «ایمیل» اختیاری است. فایل‌های قدیمی .xls پشتیبانی نمی‌شوند؛ آن‌ها را ابتدا با Excel به .xlsx تبدیل کن.</p>
        <div className="daap-panel-import-readiness">
          <span><ShieldCheck size={17}/> وضعیت پیامک: {smsDeliveryConfigured ? 'ارائه‌دهنده پیامک پیکربندی شده است' : 'ارائه‌دهنده پیامک هنوز پیکربندی نشده است'}</span>
          <span>آمادگی دعوت گروهی: {bulkInvitationConfigured ? 'پایگاه داده، احراز هویت و قالب دعوت آماده‌اند' : 'تنظیمات کامل نشده است'}</span>
          <span>وضعیت ورود گروهی: {featureEnabled ? 'فعال' : 'متوقف'}</span>
          <button type="button" className="daap-panel-action" onClick={() => void toggleBulkImport()} disabled={featureBusy || (!featureEnabled && !bulkInvitationConfigured)}>
            {featureBusy ? 'در حال ذخیره…' : featureEnabled ? 'توقف ورود گروهی' : 'فعال‌سازی ورود گروهی'}
          </button>
          <small>فعال‌سازی این گزینه به‌تنهایی حسابی ایجاد نمی‌کند. ساخت حساب و ارسال هر دسته دعوت، پس از پیش‌نمایش و تأیید جداگانه مدیر انجام می‌شود.</small>
          <small>هیچ رمز عبور یا کد یک‌بارمصرفی در پیامک ارسال نمی‌شود؛ کاربر با OTP وارد می‌شود و خودش رمز شخصی می‌سازد.</small>
        </div>
        <label className="daap-panel-import-file">
          <UploadCloud size={20}/>
          <span>{busy ? 'در حال خواندن و بررسی فایل…' : 'انتخاب فایل Excel (.xlsx)'}</span>
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => void selectFile(event)}
            disabled={busy}
          />
        </label>
        {fileName && <p className="daap-panel-muted">فایل انتخاب‌شده: {fileName}</p>}
        {error && <div className="daap-panel-message" role="alert">{error}</div>}
        {message && <div className="daap-panel-message" role="status">{message}</div>}
      </section>

      {preview && (
        <>
          <section className="daap-panel-card">
            <h2>نتیجه پیش‌نمایش</h2>
            <div className="daap-panel-stats">
              <article><small>کل ردیف‌ها</small><strong>{numberFa(preview.summary.totalRows)}</strong></article>
              <article><small>آماده بررسی نهایی</small><strong>{numberFa(preview.summary.validRows)}</strong></article>
              <article><small>تکراری</small><strong>{numberFa(preview.summary.duplicateRows)}</strong></article>
              <article><small>نامعتبر</small><strong>{numberFa(preview.summary.invalidRows)}</strong></article>
            </div>
            <p className="daap-panel-muted">ردیف‌های آماده هنوز حساب نیستند. پس از تأیید مدیر، حساب‌ها ساخته می‌شوند؛ کاربران با کد یک‌بارمصرف موبایل وارد می‌شوند و سپس رمز شخصی می‌سازند.</p>
            {preview.canCreateAccounts ? (
              <button type="button" className="daap-panel-action" onClick={() => void executeImport()} disabled={busy || preview.summary.validRows < 1}>
                {busy ? 'در حال ایجاد حساب و ارسال دعوت…' : `ایجاد حساب و ارسال دعوت برای ${numberFa(preview.summary.validRows)} نفر`}
              </button>
            ) : (
              <p className="daap-panel-muted">اجرای واقعی تا زمان فعال‌سازی «bulk_user_import_enabled» و پیکربندی قالب پیامک دعوت غیرفعال است.</p>
            )}
            {executionSummary && <div className="daap-panel-message" role="status">
              ایجاد حساب: {numberFa(executionSummary.createdCount)} · دعوت ارسال‌شده: {numberFa(executionSummary.invitedCount)} · ارسال ناموفق: {numberFa(executionSummary.smsFailedCount)} · رد/تکراری: {numberFa(executionSummary.skippedCount)}
              {executionSummary.smsFailedCount > 0 && ' · برای ارسال مجدد دعوت، همان فایل را دوباره بارگذاری و پیش‌نمایش کن.'}
            </div>}
            <div className="daap-panel-table-wrap">
              <table className="daap-panel-table">
                <thead><tr><th>ردیف</th><th>نام</th><th>شماره موبایل</th><th>ایمیل</th><th>نتیجه</th><th>توضیح</th></tr></thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.rowNumber}>
                      <td>{numberFa(row.rowNumber)}</td>
                      <td>{row.name || '—'}</td>
                      <td dir="ltr">{row.phoneNumber || row.inputMobile || '—'}</td>
                      <td dir="ltr">{row.email || '—'}</td>
                      <td>{row.status === 'ready' ? 'آماده' : row.status === 'duplicate' ? 'تکراری' : 'نامعتبر'}</td>
                      <td>{row.issues.join(' ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="daap-panel-card">
        <h2>گزارش ورود گروهی و دعوت کاربران</h2>
        {imports.length ? (
          <div className="daap-panel-table-wrap">
            <table className="daap-panel-table">
              <thead><tr><th>فایل</th><th>وضعیت</th><th>کل</th><th>ایجاد حساب</th><th>دعوت ارسال‌شده</th><th>ارسال ناموفق</th><th>رد شده</th><th>خطای داده</th><th>تاریخ</th></tr></thead>
              <tbody>
                {imports.map((item) => (
                  <tr key={item.id}>
                    <td>{item.fileName}</td>
                    <td>{item.status === 'previewed' ? 'پیش‌نمایش' : item.status === 'completed' ? 'تکمیل' : item.status === 'completed_with_errors' ? 'تکمیل با خطا' : item.status}</td>
                    <td>{numberFa(item.totalRows)}</td>
                    <td>{numberFa(item.createdCount)}</td>
                    <td>{numberFa(reportNumber(item.report, 'invitedCount'))}</td>
                    <td>{numberFa(reportNumber(item.report, 'invitationDeliveryFailures'))}</td>
                    <td>{numberFa(item.skippedCount)}</td>
                    <td>{numberFa(item.failedCount)}</td>
                    <td>{formatDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="daap-panel-muted">هنوز گزارشی از ورود گروهی ثبت نشده است.</p>}
      </section>
    </div>
  );
}
