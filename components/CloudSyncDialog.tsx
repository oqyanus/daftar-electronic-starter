'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Cloud, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  disableLocalCloudSync,
  enableLocalCloudSync,
  getLocalCloudSyncStatus,
  listLocalCloudSyncConflicts,
  resolveLocalCloudSyncConflict,
  syncLocalCloudDocuments,
  type LocalCloudSyncConflictSummary,
  type LocalCloudSyncStatus,
} from '@/lib/local-cloud-sync';

const STORE_LABELS: Record<LocalCloudSyncConflictSummary['store'], string> = {
  notebooks: 'دفتر',
  pages: 'صفحه',
  trash: 'سطل بازیافت',
  formulas: 'فرمول',
};

function formatDate(value: string | null): string {
  if (!value) return 'هنوز همگام‌سازی نشده';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'نامشخص';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export default function CloudSyncDialog({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<LocalCloudSyncStatus | null>(null);
  const [conflicts, setConflicts] = useState<LocalCloudSyncConflictSummary[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    const [nextStatus, nextConflicts] = await Promise.all([
      getLocalCloudSyncStatus(),
      listLocalCloudSyncConflicts(),
    ]);
    setStatus(nextStatus);
    setConflicts(nextConflicts);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([getLocalCloudSyncStatus(), listLocalCloudSyncConflicts()])
      .then(([nextStatus, nextConflicts]) => {
        if (!active) return;
        setStatus(nextStatus);
        setConflicts(nextConflicts);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'خواندن وضعیت همگام‌سازی ناموفق بود.');
      });
    return () => { active = false; };
  }, []);

  async function runAction(name: string, action: () => Promise<void>) {
    setBusy(name);
    setError('');
    setMessage('');
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'عملیات همگام‌سازی انجام نشد.');
    } finally {
      setBusy('');
    }
  }

  async function toggleSync() {
    if (!status) return;
    await runAction('toggle', async () => {
      if (status.enabled) {
        await disableLocalCloudSync();
        setMessage('همگام‌سازی خودکار محلی متوقف شد؛ دفترها و صف رمز‌شده حذف نمی‌شوند.');
      } else {
        await enableLocalCloudSync();
        setMessage('همگام‌سازی فعال شد. برای تبادل داده با سرور، وارد حساب ابری شو و «همگام‌سازی اکنون» را بزن.');
      }
    });
  }

  async function syncNow() {
    await runAction('sync', async () => {
      const result = await syncLocalCloudDocuments();
      setMessage(`همگام‌سازی انجام شد: دریافت ${result.pulled}، ارسال ${result.pushed}، تعارض ${result.conflicts}، باقی‌مانده در صف ${result.queued}.`);
    });
  }

  async function resolveConflict(conflict: LocalCloudSyncConflictSummary, resolution: 'keep-local' | 'use-remote') {
    if (resolution === 'use-remote') {
      const detail = conflict.remoteDeletedAt
        ? 'نسخه سرور این رکورد را حذف کرده است. نسخه محلی این رکورد نیز حذف خواهد شد.'
        : 'محتوای محلی همین رکورد با نسخه رمز‌شده سرور جایگزین می‌شود.';
      if (!window.confirm(`${detail}\n\nاین کار فقط پس از تأیید شما انجام می‌شود. ادامه می‌دهی؟`)) return;
    }
    await runAction(conflict.clientDocumentId, async () => {
      await resolveLocalCloudSyncConflict(conflict.clientDocumentId, resolution);
      setMessage(resolution === 'keep-local'
        ? 'نسخه این دستگاه حفظ شد و برای ارسال امن در صف قرار گرفت.'
        : 'نسخه سرور پذیرفته شد و نسخه محلی این رکورد با آن هماهنگ شد.');
    });
  }

  return (
    <div className="modal-backdrop cloud-sync-backdrop" role="presentation">
      <section className="settings-modal cloud-sync-modal" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="cloud-sync-title">
        <div className="cloud-sync-heading">
          <div className="modal-heading"><Cloud size={21}/><h2 id="cloud-sync-title">همگام‌سازی ابری داپ</h2></div>
          <button type="button" className="vault-copy-close" onClick={onClose} disabled={Boolean(busy)} aria-label="بستن"><X size={18}/></button>
        </div>
        <p>اطلاعات فقط پس از فعال‌سازی صندوق رمز‌شده و ورود به حساب ابری همگام‌سازی می‌شود. محتوای دفترها پیش از ارسال روی دستگاه رمزگذاری می‌شود.</p>

        {status ? (
          <>
            <div className="cloud-sync-stats">
              <article><small>وضعیت</small><strong>{status.enabled ? 'فعال' : 'متوقف'}</strong></article>
              <article><small>در صف ارسال</small><strong>{status.queued}</strong></article>
              <article><small>تعارض‌ها</small><strong>{conflicts.length}</strong></article>
              <article><small>آخرین همگام‌سازی</small><strong className="cloud-sync-date">{formatDate(status.lastSyncedAt)}</strong></article>
            </div>
            <div className="cloud-sync-actions">
              <button type="button" className="primary" onClick={() => void syncNow()} disabled={Boolean(busy) || !status.enabled}>
                <RefreshCw size={16}/>{busy === 'sync' ? 'در حال همگام‌سازی…' : 'همگام‌سازی اکنون'}
              </button>
              <button type="button" className="outline" onClick={() => void toggleSync()} disabled={Boolean(busy)}>
                {status.enabled ? 'توقف همگام‌سازی' : 'فعال‌سازی همگام‌سازی'}
              </button>
              <Link href="/account" className="cloud-sync-account">ورود یا مدیریت حساب ابری</Link>
            </div>
          </>
        ) : <p>در حال خواندن وضعیت محلی…</p>}

        {error && <div className="cloud-sync-error" role="alert"><AlertTriangle size={16}/><span>{error}</span></div>}
        {message && <div className="cloud-sync-message" role="status"><CheckCircle2 size={16}/><span>{message}</span></div>}

        {conflicts.length > 0 && (
          <section className="cloud-sync-conflicts">
            <h3><AlertTriangle size={17}/> تعارض‌های نیازمند تصمیم</h3>
            <p>برای هر مورد، یکی از نسخه‌ها را انتخاب کن. اگر پس از ثبت تعارض تغییری در نسخه محلی ایجاد شده باشد، داپ انتخاب را متوقف می‌کند تا ویرایش جدید از بین نرود.</p>
            {conflicts.map((conflict) => (
              <article className="cloud-sync-conflict" key={conflict.clientDocumentId}>
                <div>
                  <strong>{STORE_LABELS[conflict.store]} · {conflict.recordId}</strong>
                  <small>{conflict.remoteDeletedAt ? 'نسخه سرور حذف‌شده است' : 'نسخه سرور و دستگاه متفاوت‌اند'} · {formatDate(conflict.detectedAt)}</small>
                </div>
                <div className="cloud-sync-conflict-actions">
                  <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => void resolveConflict(conflict, 'keep-local')}>حفظ نسخه این دستگاه</button>
                  <button type="button" className="danger" disabled={Boolean(busy)} onClick={() => void resolveConflict(conflict, 'use-remote')}>پذیرش نسخه سرور</button>
                </div>
              </article>
            ))}
          </section>
        )}

        <div className="cloud-sync-safety"><ShieldCheck size={17}/><span>تا زمانی که سرویس ابری و پایگاه داده پیکربندی نشده باشند، همگام‌سازی واقعی انجام نمی‌شود. توقف همگام‌سازی، دفترهای محلی یا صف رمز‌شده را پاک نمی‌کند.</span></div>
        <div className="modal-actions"><button className="outline" type="button" onClick={onClose} disabled={Boolean(busy)}>بستن</button></div>
      </section>
    </div>
  );
}
