'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound, LockKeyhole, ShieldCheck, X } from 'lucide-react';
import {
  copyLegacyStoresToEncryptedVault,
  getLocalVaultCopyStatus,
  type LocalVaultCopyStatus,
  type LocalVaultMigrationProgress,
} from '@/lib/local-vault-migration';
import type { LocalVaultMigrationReceipt } from '@/lib/local-db';

type Props = {
  onClose: () => void;
  beforeStart: () => Promise<void>;
};

const STORE_LABELS: Record<keyof LocalVaultMigrationReceipt['recordCounts'], string> = {
  notebooks: 'دفتر',
  pages: 'صفحه',
  trash: 'مورد سطل بازیافت',
  formulas: 'فرمول',
};

function formatCounts(receipt: LocalVaultMigrationReceipt): string {
  return Object.entries(receipt.recordCounts)
    .map(([key, count]) => `${count.toLocaleString('fa-IR')} ${STORE_LABELS[key as keyof typeof STORE_LABELS]}`)
    .join('، ');
}

function progressStoreName(store: LocalVaultMigrationProgress['store']): string {
  return STORE_LABELS[store];
}

export default function LocalVaultCopyDialog({ onClose, beforeStart }: Props) {
  const [status, setStatus] = useState<LocalVaultCopyStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<LocalVaultMigrationProgress | null>(null);
  const [receipt, setReceipt] = useState<LocalVaultMigrationReceipt | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLocalVaultCopyStatus()
      .then((result) => { if (!cancelled) setStatus(result); })
      .catch(() => { if (!cancelled) setStatusError('وضعیت صندوق رمز‌شده در این دستگاه قابل خواندن نیست.'); });
    return () => { cancelled = true; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!status) return;
    if (passphrase.length < 8) {
      setError('عبارت بازیابی باید دست‌کم ۸ نویسه داشته باشد.');
      return;
    }
    if (!status.configured && passphrase !== confirmation) {
      setError('تکرار عبارت بازیابی با عبارت اصلی یکسان نیست.');
      return;
    }

    setBusy(true);
    setProgress(null);
    setReceipt(null);
    try {
      await beforeStart();
      const result = await copyLegacyStoresToEncryptedVault(passphrase, 20, setProgress);
      setReceipt(result);
      const nextStatus = await getLocalVaultCopyStatus();
      setStatus(nextStatus);
      setPassphrase('');
      setConfirmation('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ساخت نسخهٔ رمز‌شده ناموفق بود.');
      try { setStatus(await getLocalVaultCopyStatus()); } catch { /* Keep the original operation error visible. */ }
    } finally {
      setBusy(false);
    }
  }

  const percent = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
    : progress ? 100 : 0;

  return (
    <div className="modal-backdrop vault-copy-backdrop">
      <section className="settings-modal vault-copy-modal" dir="rtl" role="dialog" aria-modal="true" aria-labelledby="vault-copy-title">
        <div className="vault-copy-title-row">
          <div className="modal-heading">
            <LockKeyhole size={21} />
            <h2 id="vault-copy-title">تهیه نسخهٔ رمز‌شده</h2>
          </div>
          <button type="button" className="vault-copy-close" onClick={onClose} disabled={busy} aria-label="بستن پنجره">
            <X size={18} />
          </button>
        </div>

        <p>
          داپ از دفترها، صفحه‌ها، دست‌نوشته‌ها، تصاویر و فرمول‌های این دستگاه یک کپی رمز‌شده می‌سازد و صحت آن را بررسی می‌کند.
          نسخهٔ اصلی باقی می‌ماند و همچنان همان نسخه‌ای است که برنامه استفاده می‌کند.
        </p>

        <div className="vault-copy-notice">
          <ShieldCheck size={18} />
          <span>
            این کار هیچ دفتر یا صفحه‌ای را حذف یا جایگزین نمی‌کند، ساختار پایگاه داده را تغییر نمی‌دهد و رمزنگاری ذخیره‌سازی اصلی را هنوز فعال نمی‌کند.
          </span>
        </div>

        {statusError && <p className="vault-copy-error" role="alert">{statusError}</p>}

        {status?.configured && !receipt && (
          <div className="vault-copy-existing">
            <b>صندوق رمز‌شده قبلاً روی این دستگاه ساخته شده است.</b>
            <span>برای ادامه یا تکمیل بررسی، همان عبارت بازیابی قبلی را وارد کن؛ عبارت تازه جایگزین آن نمی‌شود.</span>
          </div>
        )}

        {status?.receipt?.status === 'in-progress' && !receipt && (
          <div className="vault-copy-existing">
            <b>یک انتقال قبلی کامل نشده است.</b>
            <span>با همان عبارت بازیابی، فرایند را دوباره اجرا کن. نسخهٔ اصلی دست‌نخورده باقی مانده است.</span>
          </div>
        )}

        {status?.receipt?.status === 'verified' && !receipt && (
          <div className="vault-copy-verified">
            <CheckCircle2 size={17}/>
            <span>آخرین نسخهٔ رمز‌شده صحت‌سنجی شده است: {formatCounts(status.receipt)}</span>
          </div>
        )}

        <form onSubmit={(event) => void submit(event)} className="vault-copy-form">
          <label className="vault-copy-field">
            <span><KeyRound size={15}/> {status?.configured ? 'عبارت بازیابی صندوق' : 'انتخاب عبارت بازیابی مستقل'}</span>
            <input
              type="password"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
              autoComplete={status?.configured ? 'current-password' : 'new-password'}
              minLength={8}
              required
              disabled={busy || !status}
              placeholder="عبارت بازیابی را وارد کن"
            />
          </label>

          {!status?.configured && (
            <label className="vault-copy-field">
              <span><KeyRound size={15}/> تکرار عبارت بازیابی</span>
              <input
                type="password"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
                disabled={busy || !status}
                placeholder="عبارت بازیابی را دوباره وارد کن"
              />
            </label>
          )}

          <p className="vault-copy-hint">
            حداقل ۸ نویسه لازم است؛ عبارت طولانی و غیرقابل حدس انتخاب کن. از رمز ورود محلی داپ استفاده نکن و این عبارت را در جای امن خودت نگه دار.
            اگر آن را فراموش کنی، این کپی رمز‌شده قابل بازیابی نخواهد بود؛ اما دفترهای اصلی تحت تأثیر قرار نمی‌گیرند.
          </p>

          {error && <p className="vault-copy-error" role="alert">{error}</p>}

          {busy && progress && (
            <div className="vault-copy-progress" aria-live="polite">
              <div>
                <b>{progress.phase === 'copying' ? 'رمزنگاری و ذخیره نسخه' : 'بررسی نهایی اطلاعات'}</b>
                <span>{progressStoreName(progress.store)} · {progress.completed.toLocaleString('fa-IR')} از {progress.total.toLocaleString('fa-IR')}</span>
              </div>
              <div className="vault-copy-progress-track"><span style={{ width: `${percent}%` }}/></div>
            </div>
          )}
          {busy && !progress && <p className="vault-copy-hint">در حال آماده‌سازی صندوق رمز‌شده…</p>}

          {receipt?.status === 'verified' && (
            <div className="vault-copy-success" role="status">
              <CheckCircle2 size={19}/>
              <span><b>نسخهٔ رمز‌شده ساخته و بررسی شد.</b><small>{formatCounts(receipt)} · نسخهٔ اصلی دست‌نخورده باقی مانده است.</small></span>
            </div>
          )}

          <div className="modal-actions">
            {!receipt && <button className="primary" type="submit" disabled={busy || !status || Boolean(statusError)}>
              {busy ? 'در حال انجام…' : status?.configured ? 'ادامه و بررسی نسخهٔ رمز‌شده' : 'ساخت نسخهٔ رمز‌شده'}
            </button>}
            <button className="outline" type="button" onClick={onClose} disabled={busy}>
              {receipt ? 'پایان' : 'انصراف'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
