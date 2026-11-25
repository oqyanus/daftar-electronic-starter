'use client';

import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { BookOpen, KeyRound, LockKeyhole, LogIn, UserRoundPlus, ShieldCheck } from 'lucide-react';
import { lockLocalVaultSession } from '@/lib/local-vault-session';

const AUTH_KEY = 'daftar-electronic-local-user-v1';
const SESSION_KEY = 'daftar-electronic-local-session-v1';
const AUTH_LOGOUT_SIGNAL_KEY = 'daftar-electronic-local-logout-signal-v1';
const ITERATIONS = 310_000;

type AuthRecord = { username: string; normalizedUsername: string; salt: string; verifier: string; createdAt: string };
type ScreenState = 'checking' | 'register' | 'login' | 'authenticated';

function toBase64(value: Uint8Array): string {
  let binary = '';
  value.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function deriveVerifier(password: string, salt: Uint8Array): Promise<string> {
  if (!window.crypto?.subtle) throw new Error('مرورگر شما رمزنگاری محلی را پشتیبانی نمی‌کند. Chrome یا Edge به‌روز را روی localhost باز کنید.');
  const material = await window.crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  // Create a fresh ArrayBuffer-backed view. Newer TypeScript DOM typings distinguish
  // Uint8Array<ArrayBufferLike> from BufferSource backed by a plain ArrayBuffer.
  // Copying the salt also avoids passing a SharedArrayBuffer-capable view to WebCrypto.
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const bits = await window.crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBuffer, iterations: ITERATIONS, hash: 'SHA-256' }, material, 256);
  return toBase64(new Uint8Array(bits));
}

function readRecord(): AuthRecord | null {
  try {
    const raw = window.localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw) as Partial<AuthRecord>;
    if (typeof record.username !== 'string' || typeof record.normalizedUsername !== 'string' || typeof record.salt !== 'string' || typeof record.verifier !== 'string') return null;
    return record as AuthRecord;
  } catch { return null; }
}

export default function LocalAuthGate({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<ScreenState>('checking');
  const [record, setRecord] = useState<AuthRecord | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const saved = readRecord();
    setRecord(saved);
    const session = window.sessionStorage.getItem(SESSION_KEY);
    setScreen(saved && session === saved.normalizedUsername ? 'authenticated' : saved ? 'login' : 'register');

    const endSession = (notifyOtherTabs: boolean) => {
      lockLocalVaultSession();
      window.sessionStorage.removeItem(SESSION_KEY);
      setPassword('');
      setConfirmPassword('');
      setError('');
      const current = readRecord();
      setRecord(current);
      setScreen(current ? 'login' : 'register');
      if (notifyOtherTabs) {
        try {
          // This nonce is only a storage-event signal; it is not an authentication token.
          window.localStorage.setItem(AUTH_LOGOUT_SIGNAL_KEY, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
        } catch {
          // Local logout must work even when localStorage is unavailable.
        }
      }
    };

    const logout = () => endSession(true);
    const handleStorage = (event: StorageEvent) => {
      if (event.key === AUTH_LOGOUT_SIGNAL_KEY && event.newValue) endSession(false);
    };

    window.addEventListener('daftar:logout', logout);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('daftar:logout', logout);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const normalizedUsername = username.trim().toLocaleLowerCase();
      if (normalizedUsername.length < 3) throw new Error('نام کاربری باید دست‌کم ۳ نویسه داشته باشد.');
      if (password.length < 8) throw new Error('رمز عبور باید دست‌کم ۸ نویسه داشته باشد.');

      if (screen === 'register') {
        if (password !== confirmPassword) throw new Error('تکرار رمز عبور با رمز اصلی یکسان نیست.');
        if (readRecord()) throw new Error('حساب محلی قبلاً ساخته شده است؛ صفحه را تازه‌سازی کنید.');
        const salt = window.crypto.getRandomValues(new Uint8Array(16));
        const verifier = await deriveVerifier(password, salt);
        const next: AuthRecord = { username: username.trim(), normalizedUsername, salt: toBase64(salt), verifier, createdAt: new Date().toISOString() };
        window.localStorage.setItem(AUTH_KEY, JSON.stringify(next));
        window.sessionStorage.setItem(SESSION_KEY, normalizedUsername);
        setRecord(next);
        setScreen('authenticated');
      } else {
        const saved = record ?? readRecord();
        if (!saved) { setScreen('register'); throw new Error('حساب محلی پیدا نشد؛ یک حساب تازه بسازید.'); }
        if (normalizedUsername !== saved.normalizedUsername) throw new Error('نام کاربری یا رمز عبور صحیح نیست.');
        const candidate = await deriveVerifier(password, fromBase64(saved.salt));
        if (candidate !== saved.verifier) throw new Error('نام کاربری یا رمز عبور صحیح نیست.');
        window.sessionStorage.setItem(SESSION_KEY, saved.normalizedUsername);
        setScreen('authenticated');
      }
      setPassword('');
      setConfirmPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ورود انجام نشد. دوباره تلاش کنید.');
    } finally { setBusy(false); }
  }

  if (screen === 'checking') return <main className="auth-screen"><div className="auth-card"><BookOpen size={36}/><p>در حال آماده‌سازی دفترها…</p></div></main>;
  if (screen === 'authenticated') return <>{children}</>;

  const registering = screen === 'register';
  return <main className="auth-screen" dir="rtl">
    <div className="auth-glow auth-glow-one"/><div className="auth-glow auth-glow-two"/>
    <section className="auth-card">
      <div className="auth-brand-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div>
      <p className="auth-app-name">داپ</p><p className="auth-eyebrow">دفتر الکترونیک پَلمه · فضای شخصی شما</p>
      <h1>{registering ? 'ساخت حساب محلی' : 'خوش آمدید'}</h1>
      <p className="auth-subtitle">{registering ? 'برای ورود به دفترها، نام کاربری و رمز عبور خود را تعیین کنید.' : 'برای ورود به دفترهای ذخیره‌شده، مشخصات خود را وارد کنید.'}</p>
      <form onSubmit={(event) => void submit(event)} className="auth-form">
        <label>نام کاربری<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" autoFocus placeholder="نام کاربری" required minLength={3}/></label>
        <label>رمز عبور<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={registering ? 'new-password' : 'current-password'} placeholder="حداقل ۸ نویسه" required minLength={8}/></label>
        {registering && <label>تکرار رمز عبور<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" placeholder="رمز عبور را دوباره وارد کنید" required minLength={8}/></label>}
        {error && <div className="auth-error"><KeyRound size={16}/>{error}</div>}
        <button className="auth-submit" type="submit" disabled={busy}>{registering ? <UserRoundPlus size={18}/> : <LogIn size={18}/>} {busy ? 'در حال بررسی…' : registering ? 'ساخت حساب و ورود' : 'ورود به دفترها'}</button>
      </form>
      <div className="auth-local-note"><ShieldCheck size={17}/><span>حساب در همین مرورگر و دستگاه نگهداری می‌شود. این قفل ورود محلی است و هنوز جایگزین رمزنگاری محتوای دفتر یا حساب ابری نیست. برای انتقال دستگاه، پشتیبان بگیرید.</span></div>
      <div className="auth-bottom"><LockKeyhole size={14}/> دسترسی محلی · بدون نیاز به اینترنت برای ورودهای بعدی</div>
    </section>
  </main>;
}
