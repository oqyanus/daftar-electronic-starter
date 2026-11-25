'use client';

import { useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';

export default function ForcedPasswordChangePanel({ userName, requiresCurrentPassword, loginIdentifier }: { userName: string; requiresCurrentPassword: boolean; loginIdentifier: string }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword !== confirmPassword) {
      setError('رمز جدید و تکرار آن یکسان نیستند.');
      return;
    }
    if (requiresCurrentPassword && newPassword === currentPassword) {
      setError('رمز جدید باید با رمز اولیه متفاوت باشد.');
      return;
    }
    if (newPassword.trim().length < 12 || newPassword.length > 128) {
      setError('رمز جدید باید حداقل ۱۲ نویسه و حداکثر ۱۲۸ نویسه داشته باشد.');
      return;
    }

    setBusy(true);
    try {
      const response = await fetch('/api/account/password/force-change', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(requiresCurrentPassword ? { currentPassword } : {}), newPassword }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تغییر رمز انجام نشد.');
      setMessage('رمز عبور با موفقیت تغییر کرد؛ در حال بازگشت به حساب کاربری…');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      window.location.assign('/account');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تغییر رمز انجام نشد.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="cloud-account-screen" dir="rtl">
      <section className="cloud-account-card forced-password-card">
        <div className="cloud-account-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div>
        <p className="cloud-account-brand">DAAP · امنیت حساب</p>
        <h1>تغییر رمز اولیه ضروری است</h1>
        <p className="cloud-account-intro">{userName ? `سلام ${userName}، ` : ''}{requiresCurrentPassword ? 'برای ادامه استفاده از فضای ابری، رمز موقت را با رمز شخصی خود جایگزین کن.' : 'پس از تأیید شماره موبایل، یک رمز شخصی برای حساب خود بساز.'}</p>
        {!requiresCurrentPassword && loginIdentifier && <p className="cloud-account-security">شناسه داخلی ورود با ایمیل: <b dir="ltr">{loginIdentifier}</b><small>برای ورود سریع‌تر می‌توانی از کد یک‌بارمصرف موبایل هم استفاده کنی.</small></p>}
        <form className="cloud-account-form" onSubmit={(event) => void submit(event)}>
          {requiresCurrentPassword && <label><KeyRound size={15}/> رمز فعلی یا رمز اولیه
            <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" maxLength={128} required/>
          </label>}
          <label><KeyRound size={15}/> رمز جدید
            <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required/>
          </label>
          <label><KeyRound size={15}/> تکرار رمز جدید
            <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required/>
          </label>
          <button type="submit" className="cloud-account-submit" disabled={busy || (requiresCurrentPassword && !currentPassword) || newPassword.length < 12 || !confirmPassword}>
            {busy ? 'در حال تغییر رمز…' : 'ثبت رمز جدید'}
          </button>
        </form>
        {error && <p className="cloud-account-message" role="alert">{error}</p>}
        {message && <p className="cloud-account-message" role="status">{message}</p>}
        <p className="cloud-account-security"><ShieldCheck size={15}/> رمز جدید فقط از طریق سرویس احراز هویت ذخیره می‌شود. نشست‌های دیگر پس از ثبت رمز لغو می‌شوند.</p>
      </section>
    </main>
  );
}
