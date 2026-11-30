'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { getCurrentDeviceIdentity, registerCurrentDevice, rotateCurrentDeviceIdentity } from '@/lib/client-device';
import Link from 'next/link';
import { authClient } from '@/lib/auth-client';

type AccountData = {
  summary: { cloudDocuments: number; cloudBytes: number; activeSubscriptions: number; pendingPayments: number; activeDevices: number };
  subscriptions: Array<{ id: string; status: string; amount: string; currencyCode: string; startsAt: string | null; endsAt: string | null; createdAt: string; planTitle: string | null; planTier: string | null }>;
  payments: Array<{ id: string; provider: string; amount: string; currencyCode: string; status: string; providerReference: string | null; createdAt: string }>;
  devices: Array<{ id: string; deviceKey: string; deviceName: string | null; platform: string; lastSeenAt: string; createdAt: string; revokedAt: string | null }>;
  memberships: Array<{ id: string; organizationName: string; organizationStatus: string; role: string; status: string; createdAt: string }>;
  plans: Array<{ id: string; code: string; tier: string; title: string; durationMonths: number | null; durationDays: number | null; trialDays: number; features: string[]; isNegotiable: boolean }>;
  prices: Array<{ id: string; planId: string; currencyCode: string; amount: string }>;
  hasUsedFreeTrial: boolean;
  sandboxPaymentsEnabled: boolean;
  sandboxProviders: Array<{ id: string; code: string; title: string; supportedCurrencies: string[] }>;
};

const faDate = (v: string | null) => v ? new Date(v).toLocaleDateString('fa-IR') : '—';
const money = (v: string, c: string) => `${Number(v).toLocaleString('fa-IR')} ${c}`;
const paymentProviderLabel = (provider: string) => provider.startsWith('sandbox:')
  ? 'درگاه آزمایشی · بدون وجه واقعی'
  : provider;
const subscriptionStatusLabel = (status: string) => ({
  pending: 'در انتظار بررسی',
  active: 'فعال',
  cancelled: 'لغوشده',
  rejected: 'ردشده',
  expired: 'پایان‌یافته',
  sandbox_approved: 'تأیید آزمایشی · بدون اشتراک واقعی',
  sandbox_declined: 'رد آزمایشی',
}[status] || status);

export default function AccountDashboard({ user, data, dataError, hasPassword = true }: { user: { id: string; name: string; email: string }; data: AccountData | null; dataError: string; hasPassword?: boolean }) {
  const [name, setName] = useState(user.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [sessions, setSessions] = useState<Array<{ id: string; userAgent: string | null; createdAt: string; updatedAt: string; expiresAt: string; isCurrent: boolean }>>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsBusy, setSessionsBusy] = useState('');
  const [sessionsError, setSessionsError] = useState('');
  const [sessionsMessage, setSessionsMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(dataError);
  const [tab, setTab] = useState('home');
  const [currentDeviceKey, setCurrentDeviceKey] = useState('');
  const [deviceRegistrationError, setDeviceRegistrationError] = useState('');
  const router = useRouter();

  useEffect(() => {
    let active = true;
    try {
      const identity = getCurrentDeviceIdentity();
      setCurrentDeviceKey(identity.deviceKey);
      void registerCurrentDevice()
        .then(() => { if (active) router.refresh(); })
        .catch((cause) => {
          if (active) setDeviceRegistrationError(cause instanceof Error ? cause.message : 'ثبت دستگاه انجام نشد.');
        });
    } catch (cause) {
      setDeviceRegistrationError(cause instanceof Error ? cause.message : 'مرورگر نمی‌تواند شناسه امن دستگاه بسازد.');
    }
    return () => { active = false; };
  }, [router]);

  async function registerDeviceAgain() {
    setDeviceRegistrationError('');
    try {
      const identity = rotateCurrentDeviceIdentity();
      setCurrentDeviceKey(identity.deviceKey);
      await registerCurrentDevice();
      setMessage('این دستگاه دوباره ثبت شد.');
      router.refresh();
    } catch (cause) {
      setDeviceRegistrationError(cause instanceof Error ? cause.message : 'ثبت دوباره دستگاه انجام نشد.');
    }
  }

  async function api(path: string, method: string, body?: unknown) {
    setBusy(path); setMessage('');
    try {
      const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'درخواست انجام نشد.');
      setMessage(result.message || 'عملیات با موفقیت انجام شد.');
      window.location.reload();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'خطای نامشخص'); }
    finally { setBusy(''); }
  }

  async function startSandboxPayment(planId: string, currencyCode: string, providerId: string) {
    const requestId = window.crypto.randomUUID();
    await api('/api/account/payments/sandbox', 'POST', { planId, currencyCode, providerId, requestId });
  }

  async function simulateSandboxPayment(paymentId: string, result: 'approved' | 'declined') {
    const message = result === 'approved'
      ? 'نتیجه آزمایشی تأیید شود؟ در این آزمون هیچ پولی جابه‌جا نمی‌شود.'
      : 'نتیجه آزمایشی رد پرداخت ثبت شود؟ هیچ پولی جابه‌جا نمی‌شود.';
    if (!window.confirm(message)) return;
    await api(`/api/account/payments/sandbox/${paymentId}/simulate`, 'POST', { result });
  }

  const paymentStatusLabel = (status: string) => ({
    pending: 'در انتظار',
    succeeded: 'موفق',
    failed: 'ناموفق',
    refunded: 'برگشت‌خورده',
  }[status] || status);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    await api('/api/account/profile', 'PATCH', { name });
  }

  async function loadSessions() {
    setSessionsLoading(true);
    setSessionsError('');
    setSessionsMessage('');
    try {
      const response = await fetch('/api/account/sessions', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'فهرست نشست‌ها دریافت نشد.');
      setSessions(Array.isArray(result.sessions) ? result.sessions : []);
    } catch (cause) {
      setSessionsError(cause instanceof Error ? cause.message : 'دریافت نشست‌ها انجام نشد.');
    } finally {
      setSessionsLoading(false);
    }
  }

  async function revokeAccountSession(id: string) {
    if (!window.confirm('از این دستگاه خارج شود؟ نشست انتخاب‌شده دیگر نمی‌تواند وارد حساب شود.')) return;
    setSessionsBusy(id);
    setSessionsError('');
    setSessionsMessage('');
    try {
      const response = await fetch(`/api/account/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'خروج از نشست انجام نشد.');
      setSessionsMessage(result.message || 'نشست انتخاب‌شده لغو شد.');
      setSessions((current) => current.filter((item) => item.id !== id));
    } catch (cause) {
      setSessionsError(cause instanceof Error ? cause.message : 'لغو نشست انجام نشد.');
    } finally {
      setSessionsBusy('');
    }
  }

  async function revokeOtherAccountSessions() {
    const otherSessions = sessions.filter((item) => !item.isCurrent);
    if (!otherSessions.length) return;
    if (!window.confirm(`از ${otherSessions.length.toLocaleString('fa-IR')} نشست دیگر خارج شود؟ نشست این دستگاه فعال می‌ماند.`)) return;
    setSessionsBusy('others');
    setSessionsError('');
    setSessionsMessage('');
    try {
      const response = await fetch('/api/account/sessions/revoke-others', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'خروج از نشست‌های دیگر انجام نشد.');
      await loadSessions();
      setSessionsMessage(result.message || 'نشست‌های دیگر لغو شدند.');
    } catch (cause) {
      setSessionsError(cause instanceof Error ? cause.message : 'خروج از نشست‌های دیگر انجام نشد.');
    } finally {
      setSessionsBusy('');
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    setPasswordError('');
    setPasswordMessage('');
    if (newPassword !== confirmPassword) {
      setPasswordError('رمز جدید و تکرار آن یکسان نیستند.');
      return;
    }
    if (newPassword.trim().length < 12 || newPassword.length > 128) {
      setPasswordError('رمز جدید باید حداقل ۱۲ و حداکثر ۱۲۸ نویسه داشته باشد.');
      return;
    }
    if (hasPassword && !currentPassword) {
      setPasswordError('برای تغییر رمز، رمز فعلی را وارد کنید.');
      return;
    }

    setPasswordBusy(true);
    try {
      if (hasPassword) {
        const result = await authClient.changePassword({
          currentPassword,
          newPassword,
          revokeOtherSessions: true,
        });
        if (result.error) throw new Error(result.error.message || 'تغییر رمز انجام نشد.');
      } else {
        const response = await fetch('/api/account/password/set', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'ایجاد رمز عبور انجام نشد.');
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('رمز عبور با موفقیت ثبت شد. نشست‌های دیگر حساب نیز لغو شدند.');
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : 'تغییر رمز عبور انجام نشد.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function signOut() {
    setBusy('signout');
    await authClient.signOut();
    window.location.assign('/account');
  }

  const tabs = [['home', 'نمای کلی'], ['plans', 'طرح‌ها و اشتراک'], ['devices', 'دستگاه‌ها'], ['sessions', 'نشست‌های ورود'], ['payments', 'پرداخت‌ها'], ['organizations', 'سازمان‌ها'], ['profile', 'مشخصات و امنیت']];
  return <main className="daap-panel-screen" dir="rtl">
    <div className="daap-panel-wrap">
      <header className="daap-panel-header"><Link href="/" className="daap-panel-brand"><img src="/daap-logo.png" alt="DAAP"/><span>دفتر الکترونیک داپ</span></Link><div className="daap-panel-user"><span>{user.name || 'کاربر داپ'}</span><button onClick={() => void signOut()} disabled={busy === 'signout'}>خروج</button></div></header>
      <section className="daap-panel-welcome"><div><small>فضای ابری و حساب کاربری</small><h1>خوش آمدید، {user.name || 'کاربر داپ'}</h1><p>{user.email}</p></div><div className="daap-panel-safe">دفترها آفلاین در دسترس‌اند · اتصال ابری عملیاتی نشده است</div></section>
      {message && <div className="daap-panel-message" role="status">{message}</div>}
      <nav className="daap-panel-tabs">{tabs.map(([id, label]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => { setTab(id); if (id === 'sessions') void loadSessions(); }}>{label}</button>)}</nav>
      {!data ? <section className="daap-panel-card"><h2>اطلاعات ابری هنوز در دسترس نیست</h2><p>امکان استفاده آفلاین از دفترها برقرار است. برای همگام‌سازی، اتصال پایگاه داده ابری باید فعال شود.</p></section> : <>
        {tab === 'home' && <>
          <div className="daap-panel-stats">
            <article><small>اسناد ثبت‌شده در فضای ابری</small><strong>{data.summary.cloudDocuments.toLocaleString('fa-IR')}</strong><span>{(data.summary.cloudBytes / 1024 / 1024).toFixed(2)} مگابایت</span></article>
            <article><small>اشتراک فعال</small><strong>{data.summary.activeSubscriptions.toLocaleString('fa-IR')}</strong><span>طرح‌های در حال استفاده</span></article>
            <article><small>دستگاه‌های فعال</small><strong>{data.summary.activeDevices.toLocaleString('fa-IR')}</strong><span>دستگاه‌های همگام‌سازی</span></article>
            <article><small>پرداخت در انتظار</small><strong>{data.summary.pendingPayments.toLocaleString('fa-IR')}</strong><span>تراکنش نیازمند پیگیری</span></article>
          </div>
          <div className="daap-panel-grid-two"><section className="daap-panel-card"><h2>آخرین اشتراک‌ها</h2>{data.subscriptions.slice(0,5).map(x => <div className="daap-panel-row" key={x.id}><span>{x.planTitle || 'طرح اشتراک'}</span><b>{subscriptionStatusLabel(x.status)}</b><small>{faDate(x.createdAt)}</small></div>)}{!data.subscriptions.length && <p className="daap-panel-muted">هنوز اشتراکی ثبت نشده است.</p>}</section><section className="daap-panel-card"><h2>آخرین پرداخت‌ها</h2>{data.payments.slice(0,5).map(x => <div className="daap-panel-row" key={x.id}><span>{money(x.amount,x.currencyCode)}</span><b>{subscriptionStatusLabel(x.status)}</b><small>{faDate(x.createdAt)}</small></div>)}{!data.payments.length && <p className="daap-panel-muted">تراکنشی ثبت نشده است.</p>}</section></div>
          <section className="daap-panel-card"><h2>حریم خصوصی و نگهداری اطلاعات</h2><p>دفترها به‌صورت محلی در مرورگر نگهداری می‌شوند و ذخیره‌سازی اصلی Vault از رمزگذاری استفاده می‌کند. با این حال، نسخه‌های قدیمی نگهداری‌شده برای بازیابی ممکن است هنوز در برخی بخش‌های IndexedDB رمزنگاری‌نشده باشند؛ بنابراین نباید رمزگذاری کامل همه نسخه‌های روی دستگاه را فرض کرد. کد همگام‌سازی و API ابری آماده توسعه است، اما تا اتصال پایگاه داده ابری، همگام‌سازی واقعی فعال نیست. لغو یک دستگاه، محتوای محلی آن را پاک نمی‌کند.</p></section>
        </>}
        {tab === 'plans' && <section className="daap-panel-card"><h2>طرح‌ها و اشتراک‌ها</h2><p className="daap-panel-muted">طرح رایگان پنج‌روزه در صورت واجد شرایط بودن همان لحظه فعال می‌شود؛ درخواست طرح‌های پولی پس از بررسی مدیریت تعیین تکلیف می‌شود. پرداخت آزمایشی فقط برای بررسی گردش کار است و هیچ وجهی دریافت یا منتقل نمی‌کند.</p>{data.sandboxPaymentsEnabled && <div className="daap-panel-message" role="status">حالت پرداخت آزمایشی فعال است. فقط ارائه‌دهندگان «آزمایشی» در این بخش دیده می‌شوند؛ نتیجه شبیه‌سازی به معنی پرداخت واقعی نیست.</div>}<div className="daap-panel-plan-grid">{data.plans.map(plan => <article key={plan.id}><small>{plan.tier}</small><h3>{plan.title}</h3><p>{plan.durationMonths ? `${plan.durationMonths} ماه` : plan.durationDays ? `${plan.durationDays} روز` : 'مدت توافقی'}</p><ul>{plan.features.map((f,i)=><li key={i}>{f}</li>)}</ul>{data.prices.filter(p=>p.planId===plan.id).map(price=><div className="daap-panel-row" key={price.id}><span>{money(price.amount,price.currencyCode)}</span>{data.sandboxPaymentsEnabled && data.sandboxProviders.filter(provider=>provider.supportedCurrencies.includes(price.currencyCode)).map(provider=><button key={provider.id} disabled={!!busy} onClick={()=>void startSandboxPayment(plan.id,price.currencyCode,provider.id)}>پرداخت آزمایشی · {provider.title}</button>)}</div>)}<button disabled={!!busy || (plan.tier==='free' && data.hasUsedFreeTrial)} onClick={()=>void api('/api/account/subscriptions','POST',{planId:plan.id,currencyCode:data.prices.find(price=>price.planId===plan.id)?.currencyCode || 'IRR'})}>{plan.tier==='free'?(data.hasUsedFreeTrial?'دوره آزمایشی قبلاً استفاده شده':'فعال‌سازی دوره آزمایشی رایگان'):'درخواست اشتراک برای بررسی مدیریت'}</button></article>)}</div><h3>سوابق اشتراک</h3>{data.subscriptions.map(x=><div className="daap-panel-row" key={x.id}><span>{x.planTitle} · {money(x.amount,x.currencyCode)}</span><b>{x.status}</b><small>ثبت: {faDate(x.createdAt)} · پایان: {faDate(x.endsAt)}</small></div>)}</section>}
        {tab === 'devices' && <section className="daap-panel-card"><h2>دستگاه‌های متصل</h2><p className="daap-panel-muted">لغو دستگاه، دسترسی همگام‌سازی ابری آن دستگاه را نیز مسدود می‌کند.</p>{deviceRegistrationError && <p className="daap-panel-message" role="alert">{deviceRegistrationError}</p>}{data.devices.map(x=><div className="daap-panel-row" key={x.id}><span>{x.deviceName || x.platform}{x.deviceKey===currentDeviceKey?' · این دستگاه':''}</span><small>{x.platform} · آخرین فعالیت {faDate(x.lastSeenAt)}</small><b>{x.revokedAt ? 'لغوشده' : 'فعال'}</b>{!x.revokedAt && <button disabled={!!busy} onClick={()=>void api(`/api/account/devices/${x.id}`,'DELETE')}>لغو دستگاه</button>}{x.revokedAt && x.deviceKey===currentDeviceKey && <button className="daap-panel-action" disabled={!!busy} onClick={()=>void registerDeviceAgain()}>ثبت مجدد همین دستگاه</button>}</div>)}{!data.devices.length && <p>دستگاهی ثبت نشده است.</p>}</section>}
        {tab === 'sessions' && <section className="daap-panel-card"><div className="daap-panel-section-heading"><div><h2>نشست‌های فعال حساب</h2><p className="daap-panel-muted">هر مرورگر یا دستگاهی که هنوز وارد حساب شماست، در این فهرست نمایش داده می‌شود. شناسه‌های امنیتی نشست به مرورگر ارسال یا نمایش داده نمی‌شوند.</p></div><div><button type="button" disabled={sessionsLoading || !!sessionsBusy} onClick={() => void loadSessions()}>به‌روزرسانی</button><button type="button" disabled={sessionsLoading || !!sessionsBusy || !sessions.some(item => !item.isCurrent)} onClick={() => void revokeOtherAccountSessions()}>خروج از همه دستگاه‌های دیگر</button></div></div>{sessionsError && <p className="daap-panel-message" role="alert">{sessionsError}</p>}{sessionsMessage && <p className="daap-panel-message" role="status">{sessionsMessage}</p>}{sessionsLoading ? <p>در حال دریافت نشست‌ها…</p> : sessions.length ? sessions.map(item => <article className="daap-panel-row" key={item.id}><div><strong>{item.isCurrent ? 'این دستگاه · نشست فعلی' : 'دستگاه دیگر'}</strong><small dir="ltr">{(item.userAgent || 'مشخصات مرورگر در دسترس نیست').slice(0, 240)}</small><small>زمان ورود: {new Date(item.createdAt).toLocaleString('fa-IR')}</small><small>آخرین به‌روزرسانی: {new Date(item.updatedAt).toLocaleString('fa-IR')}</small><small>اعتبار تا: {new Date(item.expiresAt).toLocaleString('fa-IR')}</small></div>{item.isCurrent ? <b>فعال در این دستگاه</b> : <button type="button" className="daap-panel-action danger" disabled={!!sessionsBusy} onClick={() => void revokeAccountSession(item.id)}>{sessionsBusy === item.id ? 'در حال خروج…' : 'خروج از این نشست'}</button>}</article>) : <p className="daap-panel-muted">نشست فعالی پیدا نشد.</p>}</section>}
        {tab === 'payments' && <section className="daap-panel-card"><h2>تاریخچه پرداخت‌ها</h2><p className="daap-panel-muted">هر ردیفی که با عنوان «درگاه آزمایشی» مشخص شده فقط نتیجه شبیه‌سازی است؛ حتی در صورت تأیید، اشتراک واقعی یا دسترسی پولی ایجاد نمی‌کند و هیچ تراکنش بانکی یا رمزارزی انجام نمی‌شود.</p>{data.payments.map(x=><div className="daap-panel-row" key={x.id}><span>{money(x.amount,x.currencyCode)} · {paymentProviderLabel(x.provider)}</span><b>{paymentStatusLabel(x.status)}</b><small>{faDate(x.createdAt)} · {x.providerReference || 'بدون کد پیگیری'}</small>{x.provider.startsWith('sandbox:') && x.status==='pending' && <div><button disabled={!!busy} onClick={()=>void simulateSandboxPayment(x.id,'approved')}>شبیه‌سازی تأیید</button><button className="daap-panel-action danger" disabled={!!busy} onClick={()=>void simulateSandboxPayment(x.id,'declined')}>شبیه‌سازی رد</button></div>}</div>)}{!data.payments.length && <p>هنوز پرداختی ثبت نشده است.</p>}</section>}
        {tab === 'organizations' && <section className="daap-panel-card"><h2>سازمان‌ها و عضویت‌ها</h2>{data.memberships.map(x=><div className="daap-panel-row" key={x.id}><span>{x.organizationName}</span><b>{x.role} · {x.status}</b><small>وضعیت سازمان: {x.organizationStatus}</small></div>)}{!data.memberships.length && <p>عضویت سازمانی ثبت نشده است.</p>}</section>}
        {tab === 'profile' && <section className="daap-panel-card"><h2>مشخصات حساب</h2><form className="daap-panel-form" onSubmit={saveProfile}><label>نام نمایشی<input value={name} onChange={e=>setName(e.target.value)} minLength={2} maxLength={100} required/></label><label>ایمیل<input value={user.email} readOnly dir="ltr"/></label><button disabled={!!busy || name.trim().length<2}>ذخیره مشخصات</button></form><div className="daap-panel-security"><h3>{hasPassword ? 'تغییر رمز عبور' : 'ایجاد رمز عبور'}</h3><p>{hasPassword ? 'برای تغییر رمز، ابتدا رمز فعلی را وارد کنید.' : 'حساب شما با کد یک‌بارمصرف ایجاد شده است و هنوز رمز عبور ندارد؛ یک رمز شخصی بسازید.'} رمز جدید باید حداقل ۱۲ نویسه داشته باشد. پس از ثبت، نشست‌های دیگر حساب لغو می‌شوند.</p><form className="daap-panel-form" onSubmit={savePassword}>{hasPassword && <label>رمز فعلی<input type="password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} autoComplete="current-password" maxLength={128} required/></label>}<label>رمز جدید<input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required/></label><label>تکرار رمز جدید<input type="password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={12} maxLength={128} required/></label><button disabled={passwordBusy || newPassword.trim().length<12 || newPassword.length>128 || !confirmPassword || (hasPassword && !currentPassword)}>{passwordBusy ? 'در حال ثبت رمز…' : hasPassword ? 'تغییر رمز و خروج از نشست‌های دیگر' : 'ثبت رمز و خروج از نشست‌های دیگر'}</button></form>{passwordError && <p className="daap-panel-message" role="alert">{passwordError}</p>}{passwordMessage && <p className="daap-panel-message" role="status">{passwordMessage}</p>}</div><div className="daap-panel-security"><h3>امنیت و نگهداری اطلاعات</h3><p>از رمز عبور قوی استفاده کنید و دستگاه‌های ناشناس را از بخش دستگاه‌ها لغو کنید. Vault برای ذخیره‌سازی اصلی دفترها رمزگذاری محلی دارد، اما ممکن است نسخه‌های قدیمی بازیابی در IndexedDB باقی مانده باشند. تا بررسی و پاک‌سازی کنترل‌شده آن نسخه‌ها، امنیت رمزگذاری‌شده همه کپی‌های محلی را فرض نکنید.</p></div></section>}
      </>}
      <footer className="daap-panel-footer"><Link href="/">بازگشت به دفترها</Link><span>DAAP · Offline-first workspace</span></footer>
    </div>
  </main>;
}