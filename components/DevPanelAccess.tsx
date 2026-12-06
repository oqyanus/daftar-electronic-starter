'use client';
import { useState, type FormEvent } from 'react';
import { KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';

export default function DevPanelAccess({ panel }: { panel: 'account' | 'admin' }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/dev-panel-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ورود انجام نشد. رمز را بررسی کنید.');
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'خطا در ورود آزمایشی');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="daap-dev-login" dir="rtl">
      <form className="daap-dev-login-card" onSubmit={submit}>
        <span className="daap-dev-login-logo"><img src="/daap-logo.png" alt="نشان داپ" /></span>
        <span className="daap-dev-kicker">DAAP <span>·</span> LOCAL TEST</span>
        <h1>{panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}</h1>
        <p>این ورود فقط در اجرای محلی برنامه فعال است.</p>
        <label className="daap-dev-password-label" htmlFor="daap-dev-password"><KeyRound size={16} /> رمز ورود</label>
        <input
          id="daap-dev-password"
          className="daap-dev-password"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          placeholder="رمز آزمایشی را وارد کنید"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          dir="ltr"
        />
        {error && <p className="daap-dev-error" role="alert">{error}</p>}
        <button className="daap-dev-login-submit" type="submit" disabled={busy || !password}>
          <LockKeyhole size={17} /> {busy ? 'در حال بررسی...' : 'ورود به پنل'}
        </button>
        <div className="daap-dev-login-security"><ShieldCheck size={16} /> دسترسی آزمایشی فقط روی همین دستگاه و در حالت توسعه فعال است.</div>
        <a className="daap-dev-login-back" href="/">بازگشت به دفترهای من</a>
      </form>
    </main>
  );
}