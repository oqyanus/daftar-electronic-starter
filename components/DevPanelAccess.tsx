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

  // Critical layout is inline as a fallback: the login must remain readable
  // even if an old browser/service-worker cache serves stale or missing CSS.
  const mainStyle = {
    boxSizing: 'border-box' as const,
    minHeight: '100vh',
    minHeight: '100svh',
    width: '100%',
    display: 'grid',
    placeItems: 'center',
    padding: '22px',
    color: '#eaf3ff',
    fontFamily: 'Tahoma, Arial, sans-serif',
    background: 'radial-gradient(ellipse at 12% 8%, rgba(37,112,177,.34), transparent 34%), linear-gradient(145deg, #06162d 0%, #0b2545 48%, #102f52 100%)',
  };
  const cardStyle = {
    boxSizing: 'border-box' as const,
    width: 'min(100%, 420px)',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'stretch',
    gap: '14px',
    padding: 'clamp(20px, 5vw, 32px)',
    border: '1px solid rgba(234,193,103,.38)',
    borderRadius: '23px',
    background: 'linear-gradient(150deg, rgba(19,55,91,.98), rgba(6,25,49,.99))',
    boxShadow: '0 28px 80px rgba(0,0,0,.4)',
  };
  const logoStyle = {
    boxSizing: 'border-box' as const,
    alignSelf: 'center',
    display: 'grid',
    placeItems: 'center',
    flex: '0 0 82px',
    width: '82px',
    height: '82px',
    maxWidth: '82px',
    maxHeight: '82px',
    overflow: 'hidden',
    padding: '4px',
    borderRadius: '20px',
    border: '1px solid rgba(244,199,98,.66)',
    background: 'linear-gradient(145deg, #1b5689, #081c38)',
  };
  const iconStyle = { width: '16px', height: '16px', flex: '0 0 16px', display: 'block' };

  return (
    <main className="daap-dev-login" dir="rtl" style={mainStyle}>
      <form className="daap-dev-login-card" onSubmit={submit} style={cardStyle}>
        <span className="daap-dev-login-logo" style={logoStyle}>
          <img
            src="/daap-logo.png"
            alt="نشان داپ"
            width="74"
            height="74"
            style={{ display: 'block', width: '100%', height: '100%', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
          />
        </span>
        <span className="daap-dev-kicker" style={{ display: 'block', textAlign: 'center', color: '#f4ca70', fontSize: '10px', fontWeight: 800, letterSpacing: '1.3px' }}>DAAP <span style={{ color: '#7bbce8' }}>·</span> LOCAL TEST</span>
        <h1 style={{ margin: 0, textAlign: 'center', color: '#ffe0a0', fontSize: '21px', lineHeight: 1.7 }}>
          {panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}
        </h1>
        <p style={{ margin: 0, textAlign: 'center', color: '#b4cbe3', fontSize: '11px', lineHeight: 2 }}>
          این ورود فقط در اجرای محلی برنامه فعال است.
        </p>
        <label className="daap-dev-password-label" htmlFor="daap-dev-password" style={{ display: 'flex', alignItems: 'center', gap: '7px', marginTop: '5px', color: '#d9e8f8', fontSize: '11px', fontWeight: 700 }}>
          <KeyRound size={16} aria-hidden="true" style={iconStyle} /> رمز ورود
        </label>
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
          style={{ boxSizing: 'border-box', width: '100%', minWidth: 0, padding: '13px 14px', border: '1px solid rgba(157,190,222,.36)', borderRadius: '11px', background: 'rgba(3,19,39,.64)', color: '#fff', font: '18px Tahoma, Arial, sans-serif', textAlign: 'center', letterSpacing: '5px' }}
        />
        {error && <p className="daap-dev-error" role="alert" style={{ margin: 0, padding: '9px 11px', border: '1px solid rgba(255,112,112,.35)', borderRadius: '9px', background: 'rgba(146,37,37,.2)', color: '#ffb6b6', fontSize: '11px' }}>{error}</p>}
        <button
          className="daap-dev-login-submit"
          type="submit"
          disabled={busy || !password}
          style={{ boxSizing: 'border-box', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '13px', border: '1px solid #e6bd68', borderRadius: '11px', background: 'linear-gradient(145deg, #f3d486, #c99739)', color: '#162b44', font: '800 13px Tahoma, Arial, sans-serif', cursor: busy ? 'wait' : 'pointer' }}
        >
          <LockKeyhole size={17} aria-hidden="true" style={{ ...iconStyle, width: '17px', height: '17px', flexBasis: '17px' }} />
          {busy ? 'در حال بررسی...' : 'ورود به پنل'}
        </button>
        <div className="daap-dev-login-security" style={{ display: 'flex', alignItems: 'flex-start', gap: '7px', color: '#93cdbb', fontSize: '10px', lineHeight: 1.9 }}>
          <ShieldCheck size={16} aria-hidden="true" style={iconStyle} />
          دسترسی آزمایشی فقط روی همین دستگاه و در حالت توسعه فعال است.
        </div>
        <a className="daap-dev-login-back" href="/" style={{ alignSelf: 'center', color: '#a9c8e8', fontSize: '11px', textDecoration: 'none' }}>
          بازگشت به دفترهای من
        </a>
      </form>
    </main>
  );
}
