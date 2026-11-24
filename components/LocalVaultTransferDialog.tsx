'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Archive, CheckCircle2, Download, FileUp, KeyRound, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import {
  copyLegacyStoresToEncryptedVault,
  getLocalVaultCopyStatus,
  type LocalVaultCopyStatus,
  type LocalVaultMigrationProgress,
} from '@/lib/local-vault-migration';
import { exportLocalVaultArchive, importLocalVaultArchive } from '@/lib/local-vault-archive';

type Props = {
  onClose: () => void;
  beforeStart: () => Promise<void>;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
}

export default function LocalVaultTransferDialog({ onClose, beforeStart }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<LocalVaultCopyStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportConfirmation, setExportConfirmation] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null);
  const [error, setError] = useState('');
  const [restoreError, setRestoreError] = useState('');
  const [progress, setProgress] = useState<LocalVaultMigrationProgress | null>(null);
  const [exported, setExported] = useState(false);
  const [restored, setRestored] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLocalVaultCopyStatus()
      .then((result) => { if (!cancelled) setStatus(result); })
      .catch(() => { if (!cancelled) setStatusError('وضعیت صندوق رمز‌شده در این دستگاه قابل خواندن نیست.'); });
    return () => { cancelled = true; };
  }, []);

  async function exportBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setExported(false);
    if (!status) return;
    if (exportPassphrase.length < 8) {
      setError('عبارت بازیابی باید دست‌کم ۸ نویسه داشته باشد.');
      return;
    }
    if (!status.configured && exportPassphrase !== exportConfirmation) {
      setError('تکرار عبارت بازیابی با عبارت اصلی یکسان نیست.');
      return;
    }

    setBusy('export');
    setProgress(null);
    try {
      await beforeStart();
      // Refresh the encrypted snapshot from the current local notebooks and verify it.
      await copyLegacyStoresToEncryptedVault(exportPassphrase, 20, setProgress);
      const archive = await exportLocalVaultArchive();
      const blob = new Blob([JSON.stringify(archive)], { type: 'application/json;charset=utf-8' });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      const date = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
      anchor.href = objectUrl;
      anchor.download = `daap-encrypted-vault-${date}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
      setExportPassphrase('');
      setExportConfirmation('');
      setExported(true);
      setStatus(await getLocalVaultCopyStatus());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تهیه فایل پشتیبان رمز‌شده ناموفق بود.');
      try { setStatus(await getLocalVaultCopyStatus()); } catch { /* Preserve the original error. */ }
    } finally {
      setBusy(null);
    }
  }

  async function restoreBackup() {
    setRestoreError('');
    setRestored(null);
    if (!archiveFile) {
      setRestoreError('ابتدا فایل پشتیبان رمز‌شده را انتخاب کنید.');
      return;
    }
    if (archiveFile.size > 128 * 1024 * 1024) {
      setRestoreError('حجم فایل بیش از ۱۲۸ مگابایت است. این نسخه برای فایل‌های بزرگ‌تر طراحی نشده است.');
      return;
    }
    if (restorePassphrase.length < 8) {
      setRestoreError('عبارت بازیابی باید دست‌کم ۸ نویسه داشته باشد.');
      return;
    }

    setBusy('restore');
    try {
      const raw = await archiveFile.text();
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { throw new Error('محتوای فایل JSON معتبر نیست.'); }
      const result = await importLocalVaultArchive(parsed, restorePassphrase);
      setRestored(result.records);
      setRestorePassphrase('');
      setStatus(await getLocalVaultCopyStatus());
    } catch (cause) {
      setRestoreError(cause instanceof Error ? cause.message : 'بازیابی فایل پشتیبان ناموفق بود.');
      try { setStatus(await getLocalVaultCopyStatus()); } catch { /* Preserve the original error. */ }
    } finally {
      setBusy(null);
    }
  }

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
    : progress ? 100 : 0;

  return (
    <div className="modal-backdrop vault-copy-backdrop">
      <section className="settings-modal vault-copy-modal vault-transfer-modal" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="vault-transfer-title">
        <div className="vault-copy-title-row">
          <div className="modal-heading">
            <LockKeyhole size={21} />
            <h2 id="vault-transfer-title">پشتیبان رمز‌شده و انتقال دستگاه</h2>
          </div>
          <button type="button" className="vault-copy-close" onClick={onClose} disabled={busy !== null} aria-label="بستن پنجره">
            <X size={18} />
          </button>
        </div>

        <div className="vault-copy-notice">
          <ShieldCheck size={18} />
          <span>فایل پشتیبان فقط شامل داده‌های رمز‌شده است. عبارت بازیابی داخل فایل یا به سرور ارسال نمی‌شود. نسخه‌های اصلی دفترها در این دستگاه حذف یا جایگزین نمی‌شوند.</span>
        </div>

        {statusError && <p className="vault-copy-error" role="alert">{statusError}</p>}

        <section className="vault-transfer-section">
          <div className="vault-transfer-heading"><Download size={17}/><b>۱. تهیه و دریافت پشتیبان رمز‌شده</b></div>
          <p>داپ ابتدا اطلاعات فعلی دفترها را در صندوق رمز‌شده کپی و صحت آن را بررسی می‌کند، سپس فایل قابل‌انتقال را دریافت می‌کنید.</p>
          {status?.configured && <div className="vault-copy-existing"><b>صندوق رمز‌شده روی این دستگاه وجود دارد.</b><span>برای به‌روزرسانی پشتیبان، همان عبارت بازیابی قبلی را وارد کنید.</span></div>}
          {status?.receipt?.status === 'verified' && (
            <div className="vault-copy-verified"><CheckCircle2 size={17}/><span>آخرین کپی داخلی تأیید شده است؛ پیش از دریافت فایل، دوباره با اطلاعات فعلی تطبیق داده می‌شود.</span></div>
          )}
          <form onSubmit={(event) => void exportBackup(event)} className="vault-copy-form">
            <label className="vault-copy-field">
              <span><KeyRound size={15}/>{status?.configured ? 'عبارت بازیابی صندوق' : 'انتخاب عبارت بازیابی مستقل'}</span>
              <input type="password" value={exportPassphrase} onChange={(event) => setExportPassphrase(event.target.value)} autoComplete={status?.configured ? 'current-password' : 'new-password'} minLength={8} required disabled={busy !== null || !status} placeholder="حداقل ۸ نویسه"/>
            </label>
            {!status?.configured && (
              <label className="vault-copy-field">
                <span><KeyRound size={15}/>تکرار عبارت بازیابی</span>
                <input type="password" value={exportConfirmation} onChange={(event) => setExportConfirmation(event.target.value)} autoComplete="new-password" minLength={8} required disabled={busy !== null || !status} placeholder="عبارت را دوباره وارد کنید"/>
              </label>
            )}
            <p className="vault-copy-hint">عبارت طولانی و غیرقابل حدس انتخاب کنید و آن را جداگانه در جای امن نگه دارید. بدون این عبارت، فایل روی دستگاه دیگر بازیابی نمی‌شود.</p>
            {error && <p className="vault-copy-error" role="alert">{error}</p>}
            {busy === 'export' && progress && (
              <div className="vault-copy-progress" aria-live="polite">
                <div><b>{progress.phase === 'copying' ? 'رمزنگاری و کپی اطلاعات' : 'بررسی نهایی اطلاعات'}</b><span>{progress.completed.toLocaleString('fa-IR')} از {progress.total.toLocaleString('fa-IR')}</span></div>
                <div className="vault-copy-progress-track"><span style={{width:`${percent}%`}}/></div>
              </div>
            )}
            {exported && <div className="vault-copy-success" role="status"><CheckCircle2 size={19}/><span><b>فایل پشتیبان آماده شد.</b><small>فایل JSON رمز‌شده را در محل امن نگه دارید و برای انتقال به دستگاه دیگر، همین فایل و عبارت بازیابی را همراه داشته باشید.</small></span></div>}
            <button className="primary" type="submit" disabled={busy !== null || !status}>
              {busy === 'export' ? 'در حال تهیه پشتیبان…' : <><Archive size={16}/> تهیه و دریافت فایل رمز‌شده</>}
            </button>
          </form>
        </section>

        <div className="vault-transfer-divider"/>
        <section className="vault-transfer-section">
          <div className="vault-transfer-heading"><FileUp size={17}/><b>۲. بازیابی پشتیبان روی دستگاه دیگر</b></div>
          <p>فایل پشتیبان را انتخاب و عبارت بازیابی زمان تهیه آن را وارد کنید. بازیابی فقط روی دستگاهی انجام می‌شود که هنوز صندوق رمز‌شده ندارد.</p>
          <div className="vault-copy-notice vault-transfer-caution">
            <ShieldCheck size={17}/>
            <span>این بازیابی فقط صندوق رمز‌شده را در مخزن جداگانه برمی‌گرداند. تا زمان اتصال ذخیره‌ساز رمز‌شده به مسیر اصلی برنامه، دفترهای بازیابی‌شده در فهرست عادی دفترها نمایش داده نمی‌شوند. داده‌های فعلی این دستگاه تغییر نمی‌کنند.</span>
          </div>
          <label className="vault-copy-field">
            <span><FileUp size={15}/>فایل پشتیبان JSON</span>
            <input ref={fileInput} type="file" accept=".json,application/json" disabled={busy !== null} onChange={(event) => { setArchiveFile(event.target.files?.[0] ?? null); setRestoreError(''); setRestored(null); }}/>
          </label>
          {archiveFile && <p className="vault-copy-hint">فایل انتخاب‌شده: {archiveFile.name} · {formatBytes(archiveFile.size)}</p>}
          <label className="vault-copy-field">
            <span><KeyRound size={15}/>عبارت بازیابی فایل</span>
            <input type="password" value={restorePassphrase} onChange={(event) => setRestorePassphrase(event.target.value)} autoComplete="current-password" minLength={8} disabled={busy !== null} placeholder="عبارت بازیابی فایل را وارد کنید"/>
          </label>
          {restoreError && <p className="vault-copy-error" role="alert">{restoreError}</p>}
          {restored !== null && <div className="vault-copy-success" role="status"><CheckCircle2 size={19}/><span><b>صندوق رمز‌شده با موفقیت بازیابی شد.</b><small>{restored.toLocaleString('fa-IR')} رکورد رمز‌شده بازگردانده شد. فایل اصلی تغییری نکرد.</small></span></div>}
          <button className="outline" type="button" onClick={() => void restoreBackup()} disabled={busy !== null || !archiveFile || !restorePassphrase}>
            {busy === 'restore' ? 'در حال بررسی و بازیابی…' : <><FileUp size={16}/> بررسی و بازیابی فایل</>}
          </button>
        </section>

        <div className="modal-actions">
          <button className="outline" type="button" onClick={onClose} disabled={busy !== null}>بستن</button>
        </div>
      </section>
    </div>
  );
}
