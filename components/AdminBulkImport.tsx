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
  canCreateAccounts: false;
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : '—';
}

const numberFa = (value: number) => value.toLocaleString('fa-IR');

export default function AdminBulkImport({
  imports,
  smsDeliveryConfigured,
}: {
  imports: ImportHistory[];
  smsDeliveryConfigured: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    setBusy(true);
    setError('');
    setMessage('');
    setPreview(null);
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

  return (
    <div className="daap-panel-import">
      <section className="daap-panel-card">
        <h2><FileSpreadsheet size={19}/> ورود گروهی کاربران از Excel</h2>
        <p className="daap-panel-muted">فایل .xlsx را بارگذاری کن. ستون‌های «نام» و «شماره موبایل» الزامی‌اند و ستون «ایمیل» اختیاری است. فایل‌های قدیمی .xls پشتیبانی نمی‌شوند؛ آن‌ها را ابتدا با Excel به .xlsx تبدیل کن.</p>
        <div className="daap-panel-import-readiness">
          <span><ShieldCheck size={17}/> وضعیت پیامک: {smsDeliveryConfigured ? 'ارائه‌دهنده پیامک پیکربندی شده است' : 'ارائه‌دهنده پیامک هنوز پیکربندی نشده است'}</span>
          <small>این مرحله فقط پیش‌نمایش می‌سازد؛ هیچ حسابی ایجاد نمی‌کند و هیچ پیامکی نمی‌فرستد.</small>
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
            <p className="daap-panel-muted">ردیف‌های آماده هنوز حساب کاربری نیستند. ساخت حساب، دعوت پیامکی و الزام تغییر رمز اولیه در این مرحله اجرا نمی‌شود.</p>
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
        <h2>سوابق پیش‌نمایش ورود گروهی</h2>
        {imports.length ? (
          <div className="daap-panel-table-wrap">
            <table className="daap-panel-table">
              <thead><tr><th>فایل</th><th>وضعیت</th><th>کل</th><th>ایجاد حساب</th><th>رد شده</th><th>خطا</th><th>تاریخ</th></tr></thead>
              <tbody>
                {imports.map((item) => (
                  <tr key={item.id}>
                    <td>{item.fileName}</td>
                    <td>{item.status === 'previewed' ? 'پیش‌نمایش' : item.status}</td>
                    <td>{numberFa(item.totalRows)}</td>
                    <td>{numberFa(item.createdCount)}</td>
                    <td>{numberFa(item.skippedCount)}</td>
                    <td>{numberFa(item.failedCount)}</td>
                    <td>{formatDate(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="daap-panel-muted">هنوز پیش‌نمایشی ثبت نشده است.</p>}
      </section>
    </div>
  );
}
