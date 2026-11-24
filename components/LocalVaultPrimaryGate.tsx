'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';
import {
  getLocalVaultPrimaryMode,
  revertInterruptedLocalVaultActivation,
} from '@/lib/local-vault-migration';
import { unlockLocalVault } from '@/lib/local-vault-storage';
import {
  activateLocalVaultSession,
  isLocalVaultSessionUnlocked,
  onLocalVaultSessionLocked,
} from '@/lib/local-vault-session';

type Mode = 'loading' | 'legacy' | 'activating' | 'encrypted-v1' | 'error';

export default function LocalVaultPrimaryGate({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>('loading');
  const [unlocked, setUnlocked] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refreshMode = async () => {
      try {
        const next = await getLocalVaultPrimaryMode();
        if (cancelled) return;
        setMode(next);
        setUnlocked(next === 'encrypted-v1' && isLocalVaultSessionUnlocked());
      } catch {
        if (!cancelled) {
          setError('خواندن وضعیت صندوق رمز‌شده ممکن نشد. برای جلوگیری از دسترسی به نسخه اشتباه، دفترها باز نمی‌شوند.');
          setMode('error');
        }
      }
    };
    void refreshMode();
    const unsubscribe = onLocalVaultSessionLocked(() => setUnlocked(false));
    const onPrimaryEnabled = () => {
      setMode('encrypted-v1');
      setUnlocked(isLocalVaultSessionUnlocked());
    };
    window.addEventListener('daap:local-vault-primary-enabled', onPrimaryEnabled);
    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('daap:local-vault-primary-enabled', onPrimaryEnabled);
    };
  }, []);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const key = await unlockLocalVault(passphrase);
      activateLocalVaultSession(key);
      setPassphrase('');
      setUnlocked(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'بازکردن صندوق رمز‌شده ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  async function recoverLegacyMode() {
    setError('');
    setBusy(true);
    try {
      await revertInterruptedLocalVaultActivation();
      setMode('legacy');
      setUnlocked(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'بازگشت به حالت قبلی ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'loading') {
    return <main className="auth-screen"><div className="auth-card"><LockKeyhole size={34}/><p>در حال بررسی وضعیت صندوق رمز‌شده…</p></div></main>;
  }
  if (mode === 'legacy') return <>{children}</>;
  if (mode === 'error') {
    return (
      <main className="auth-screen" dir="rtl">
        <section className="auth-card">
          <div className="auth-brand-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div>
          <h1>بررسی صندوق ناموفق بود</h1>
          <p className="auth-subtitle">{error}</p>
          <button className="auth-submit" type="button" onClick={() => window.location.reload()}>تلاش دوباره</button>
        </section>
      </main>
    );
  }

  if (mode === 'encrypted-v1' && unlocked) return <>{children}</>;

  return (
    <main className="auth-screen" dir="rtl">
      <div className="auth-glow auth-glow-one"/><div className="auth-glow auth-glow-two"/>
      <section className="auth-card vault-unlock-card">
        <div className="auth-brand-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div>
        <p className="auth-app-name">داپ</p>
        <p className="auth-eyebrow">ذخیره‌سازی رمز‌شده · قفل محلی صندوق</p>
        {mode === 'activating' ? (
          <>
            <h1>انتقال رمز‌شده کامل نشده است</h1>
            <p className="auth-subtitle">نسخه اصلی اطلاعات هنوز حفظ شده است. برای ادامه امن، می‌توانید انتقال ناتمام را لغو و به ذخیره‌ساز قبلی بازگردید؛ هیچ دفتر یا صفحه‌ای حذف نمی‌شود.</p>
            <div className="auth-local-note vault-gate-warning"><AlertTriangle size={18}/><span>صندوق رمز‌شده ممکن است کپی ناقصی داشته باشد؛ حالت قبلی منبع اصلی باقی می‌ماند.</span></div>
            {error && <div className="auth-error"><KeyRound size={16}/>{error}</div>}
            <button className="auth-submit" type="button" disabled={busy} onClick={() => void recoverLegacyMode()}>{busy ? 'در حال بازگشت…' : 'بازگشت امن به ذخیره‌ساز قبلی'}</button>
          </>
        ) : (
          <>
            <h1>بازکردن صندوق رمز‌شده</h1>
            <p className="auth-subtitle">ذخیره‌سازی رمز‌شده فعال است. برای دسترسی به دفترها، عبارت بازیابی صندوق را وارد کنید.</p>
            <form onSubmit={(event) => void unlock(event)} className="auth-form">
              <label>عبارت بازیابی صندوق
                <input type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} autoComplete="current-password" autoFocus minLength={8} required placeholder="عبارت بازیابی را وارد کنید"/>
              </label>
              {error && <div className="auth-error"><KeyRound size={16}/>{error}</div>}
              <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'در حال بازکردن…' : <><LockKeyhole size={18}/> بازکردن صندوق</>}</button>
            </form>
            <div className="auth-local-note"><ShieldCheck size={17}/><span>کلید فقط در حافظه موقت همین نشست نگهداری می‌شود. پس از ۱۵ دقیقه بی‌فعالیتی، مخفی‌شدن صفحه یا خروج از حساب، صندوق قفل می‌شود.</span></div>
          </>
        )}
      </section>
    </main>
  );
}
