'use client';

import { useState, type FormEvent } from 'react';
import { KeyRound, Mail, MessageSquareText, ShieldCheck, UserRound } from 'lucide-react';
import { authClient } from '@/lib/auth-client';

type Mode = 'email' | 'phone';

const E164_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;

function normalizePhoneInput(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\s()-]/g, '');
}

export default function CloudAccountPanel({ smsDeliveryConfigured = false, emailDeliveryConfigured = false, stagingTestAuthEnabled = false }: { smsDeliveryConfigured?: boolean; emailDeliveryConfigured?: boolean; stagingTestAuthEnabled?: boolean }) {
  const minimumPasswordLength = stagingTestAuthEnabled ? 6 : 12;
  const [mode, setMode] = useState<Mode>('phone');
  const [emailFlow, setEmailFlow] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('+98');
  const [code, setCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendOtp() {
    if (!E164_PHONE_PATTERN.test(normalizePhoneInput(phone))) { setMessage('شماره موبایل را با کد کشور و قالب بین‌المللی وارد کنید.'); return; }
    if (!smsDeliveryConfigured && !stagingTestAuthEnabled) { setMessage('ارسال پیامک هنوز در سرور آماده نیست.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = await authClient.phoneNumber.sendOtp({ phoneNumber: normalizePhoneInput(phone) });
      if (result.error) throw new Error(result.error.message || 'ارسال کد ناموفق بود.');
      setOtpSent(true); setMessage('در صورت تنظیم سرویس پیامک، کد ورود ارسال می‌شود.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'ارسال کد انجام نشد.'); }
    finally { setBusy(false); }
  }

  async function verifyOtp() {
    setBusy(true); setMessage('');
    try {
      const result = await authClient.phoneNumber.verify({ phoneNumber: normalizePhoneInput(phone), code: code.trim() });
      if (result.error) throw new Error(result.error.message || 'کد تأیید معتبر نیست.');
      setMessage('شماره تأیید شد و ورود ابری انجام شد.');
      window.location.assign('/account');

    } catch (error) { setMessage(error instanceof Error ? error.message : 'تأیید شماره انجام نشد.'); }
    finally { setBusy(false); }
  }

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (emailFlow === 'sign-up' && !emailDeliveryConfigured && !stagingTestAuthEnabled) { setMessage('ثبت‌نام ایمیلی تا زمان اتصال سرویس ارسال ایمیل غیرفعال است؛ از ورود پیامکی استفاده کنید.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = emailFlow === 'sign-up'
        ? await authClient.signUp.email({ email: email.trim(), password, name: name.trim() })
        : await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) throw new Error(result.error.message || 'عملیات حساب انجام نشد.');
      setMessage(emailFlow === 'sign-up' ? 'حساب ایجاد شد. برای تأیید ایمیل، صندوق ورودی را بررسی کنید.' : 'ورود انجام شد.');
      if (emailFlow === 'sign-in') {
        setMessage('ورود انجام شد؛ در حال انتقال به پنل کاربری…');
        window.location.assign('/account');
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'عملیات حساب انجام نشد.'); }
    finally { setBusy(false); }
  }

  return (
    <main className="cloud-account-screen" dir="rtl">
      <section className="cloud-account-card">
        <div className="cloud-account-mark"><img src="/daap-logo.png" alt="نشان داپ"/></div>
        <p className="cloud-account-brand">DAAP · حساب کاربری</p>
        <h1>ورود به فضای ابری داپ</h1>
        <p className="cloud-account-intro">برای استفاده از حساب چنددستگاهی، پس از آماده‌سازی سرویس ابری وارد شوید. دفترهای محلی شما همچنان مستقل و محفوظ هستند.</p>
        <div className="cloud-account-tabs">
          <button type="button" className={mode === 'phone' ? 'active' : ''} onClick={() => { setMode('phone'); setMessage(''); }}><MessageSquareText size={16}/> ورود با پیامک</button>
          <button type="button" className={mode === 'email' ? 'active' : ''} onClick={() => { setMode('email'); setMessage(''); }}><Mail size={16}/> ورود با ایمیل</button>
        </div>
        {mode === 'phone' ? (
          <div className="cloud-account-form">
            <label>شماره موبایل بین‌المللی<input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(normalizePhoneInput(event.target.value))} placeholder="+989121234567" autoComplete="tel" dir="ltr" maxLength={16} pattern="\+[1-9][0-9]{7,14}"/></label>
            {otpSent && <label>کد یک‌بارمصرف<input value={code} onChange={(event) => setCode(event.target.value)} placeholder="کد ۶ رقمی" inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={6}/></label>}
            {!otpSent ? <button type="button" className="cloud-account-submit" disabled={busy || (!smsDeliveryConfigured && !stagingTestAuthEnabled) || !E164_PHONE_PATTERN.test(phone.trim())} onClick={() => void sendOtp()}>{busy ? 'در حال ارسال…' : 'دریافت کد ورود'}</button> : <button type="button" className="cloud-account-submit" disabled={busy || code.trim().length !== 6} onClick={() => void verifyOtp()}>{busy ? 'در حال بررسی…' : 'تأیید و ورود'}</button>}
            {!smsDeliveryConfigured && !stagingTestAuthEnabled && <p className="cloud-account-message" role="status">ارسال پیامک ورود در حال حاضر پیکربندی نشده است.</p>}
            {stagingTestAuthEnabled && <p className="cloud-account-message" role="status">حالت آزمایشی فعال است: برای شماره‌های آزمایشی مجاز از کد ثابت 123456 استفاده کنید؛ پیامکی ارسال نمی‌شود.</p>}
            {otpSent && <button type="button" className="cloud-account-secondary" onClick={() => { setOtpSent(false); setCode(''); setMessage(''); }}>تغییر شماره</button>}
          </div>
        ) : (
          <>
            {!emailDeliveryConfigured && !stagingTestAuthEnabled && <p className="cloud-account-message" role="status">ورود ایمیلی برای حساب‌های تأییدشده برقرار است؛ ثبت‌نام جدید ایمیلی تا اتصال سرویس ایمیل غیرفعال است.</p>}
            {stagingTestAuthEnabled && <p className="cloud-account-message" role="status">ثبت‌نام ایمیلی در محیط آزمایشی فعال است. ارسال ایمیل واقعی فقط پس از تنظیم سرویس ایمیل انجام می‌شود.</p>}
            <form className="cloud-account-form" onSubmit={(event) => void submitEmail(event)}>
            {emailFlow === 'sign-up' && <label><UserRound size={15}/> نام و نام خانوادگی<input value={name} onChange={(event) => setName(event.target.value)} required minLength={2}/></label>}
            <label><Mail size={15}/> ایمیل<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" dir="ltr"/></label>
            <label><KeyRound size={15}/> رمز عبور<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={minimumPasswordLength} autoComplete={emailFlow === 'sign-up' ? 'new-password' : 'current-password'} dir="ltr"/></label>
            <button type="submit" className="cloud-account-submit" disabled={busy || password.length < minimumPasswordLength || (emailFlow === 'sign-up' && ((!emailDeliveryConfigured && !stagingTestAuthEnabled) || name.trim().length < 2))}>{busy ? 'در حال بررسی…' : emailFlow === 'sign-up' ? 'ساخت حساب' : 'ورود به حساب'}</button>
            <button type="button" className="cloud-account-secondary" onClick={() => { setEmailFlow(emailFlow === 'sign-in' ? 'sign-up' : 'sign-in'); setMessage(''); }}>{emailFlow === 'sign-in' ? 'ساخت حساب جدید' : 'قبلاً حساب ساخته‌ام'}</button>
            </form>
          </>
        )}
        {message && <p className="cloud-account-message" role="status">{message}</p>}
        {stagingTestAuthEnabled && <p className="cloud-account-message" role="status">رمز 123456 فقط برای حساب‌های محیط آزمایشی پذیرفته می‌شود و در محیط واقعی معتبر نیست.</p>}
        <p className="cloud-account-security"><ShieldCheck size={15}/> رمز عبور به‌صورت متن آشکار ذخیره نمی‌شود. ارسال ایمیل فقط پس از پیکربندی امن ارائه‌دهنده مربوط فعال خواهد بود.</p>
        <a className="cloud-account-back" href="/">بازگشت به دفترهای محلی</a>
      </section>
    </main>
  );
}
