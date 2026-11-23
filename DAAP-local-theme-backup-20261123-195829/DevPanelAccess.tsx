'use client';
import { useState, type FormEvent } from 'react';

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
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ورود انجام نشد. سرور را در حالت توسعه اجرا کنید.');
      window.location.href = panel === 'admin' ? '/admin' : '/account';
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  }

  function normalizeDigits(value: string) {
    return value
      .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
      .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      .replace(/\D/g, '')
      .slice(0, 6);
  }

  return (
    <main dir="rtl" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20, background: 'linear-gradient(145deg,#071a35,#153d65)', fontFamily: 'Tahoma,Arial,sans-serif' }}>
      <form onSubmit={submit} style={{ width: 'min(100%,390px)', padding: 28, borderRadius: 20, background: '#fff', display: 'grid', gap: 15, boxShadow: '0 24px 70px #0005' }}>
        <img src="/daap-logo.png" alt="نشان داپ" style={{ width: 68, height: 68, objectFit: 'contain', justifySelf: 'center' }} />
        <small style={{ textAlign: 'center', color: '#a77a29', fontWeight: 700 }}>DAAP · LOCAL TEST</small>
        <h1 style={{ textAlign: 'center', fontSize: 21, color: '#172b45', margin: 0 }}>{panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}</h1>
        <p style={{ textAlign: 'center', fontSize: 12, color: '#68788b', margin: 0 }}>این ورود فقط در اجرای محلی و برای آزمایش فعال است.</p>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          aria-label="رمز ورود"
          placeholder="رمز ورود شش‌رقمی"
          value={password}
          onChange={(event) => setPassword(normalizeDigits(event.target.value))}
          required
          maxLength={6}
          dir="ltr"
          style={{ padding: 13, border: '1px solid #d8e0e9', borderRadius: 10, textAlign: 'center', fontSize: 18, letterSpacing: 5 }}
        />
        {error && <p role="alert" style={{ color: '#b42318', margin: 0, textAlign: 'center', fontSize: 12 }}>{error}</p>}
        <button type="submit" disabled={busy || password.length !== 6} style={{ padding: 13, border: 0, borderRadius: 10, background: '#d6a64c', color: '#172b45', fontWeight: 800, opacity: busy || password.length !== 6 ? .6 : 1 }}>
          {busy ? 'در حال بررسی…' : 'ورود'}
        </button>
        <a href="/" style={{ textAlign: 'center', color: '#42658b', fontSize: 13 }}>بازگشت به دفترهای محلی</a>
      </form>
    </main>
  );
}