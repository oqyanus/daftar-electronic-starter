$ErrorActionPreference = 'Stop'
if (!(Test-Path 'package.json') -or !(Test-Path 'lib\server\schema.ts') -or !(Test-Path 'lib\server\authorization.ts')) {
  throw 'Run this script from G:\DAAP\daftar-electronic-starter'
}

$files = [ordered]@{
'lib/server/panels.ts' = @'
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from './db';
import {
  auditLogs, bulkImportJobs, cloudDocuments, organizationMemberships,
  organizations, paymentTransactions, planPrices, subscriptionPlans,
  subscriptions, systemSettings, user, userDevices,
} from './schema';

export async function getAccountPanelData(userId: string) {
  const db = getDb();
  const [subs, payments, devices, memberships, docs, plans, prices] = await Promise.all([
    db.select({ id: subscriptions.id, status: subscriptions.status, amount: subscriptions.amount, currencyCode: subscriptions.currencyCode, startsAt: subscriptions.startsAt, endsAt: subscriptions.endsAt, createdAt: subscriptions.createdAt, planTitle: subscriptionPlans.title, planTier: subscriptionPlans.tier })
      .from(subscriptions).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).where(eq(subscriptions.userId, userId)).orderBy(desc(subscriptions.createdAt)).limit(20),
    db.select({ id: paymentTransactions.id, provider: paymentTransactions.provider, amount: paymentTransactions.amount, currencyCode: paymentTransactions.currencyCode, status: paymentTransactions.status, providerReference: paymentTransactions.providerReference, createdAt: paymentTransactions.createdAt })
      .from(paymentTransactions).where(eq(paymentTransactions.userId, userId)).orderBy(desc(paymentTransactions.createdAt)).limit(20),
    db.select({ id: userDevices.id, deviceName: userDevices.deviceName, platform: userDevices.platform, lastSeenAt: userDevices.lastSeenAt, createdAt: userDevices.createdAt, revokedAt: userDevices.revokedAt })
      .from(userDevices).where(eq(userDevices.userId, userId)).orderBy(desc(userDevices.lastSeenAt)).limit(30),
    db.select({ id: organizationMemberships.id, organizationName: organizations.name, organizationStatus: organizations.status, role: organizationMemberships.role, status: organizationMemberships.status, createdAt: organizationMemberships.createdAt })
      .from(organizationMemberships).innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id)).where(eq(organizationMemberships.userId, userId)).orderBy(desc(organizationMemberships.createdAt)).limit(20),
    db.select({ documents: count(), bytes: sql<number>`coalesce(sum(octet_length(${cloudDocuments.encryptedPayload})), 0)` })
      .from(cloudDocuments).where(and(eq(cloudDocuments.userId, userId), isNull(cloudDocuments.deletedAt))),
    db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, tier: subscriptionPlans.tier, title: subscriptionPlans.title, durationMonths: subscriptionPlans.durationMonths, durationDays: subscriptionPlans.durationDays, trialDays: subscriptionPlans.trialDays, features: subscriptionPlans.features, isNegotiable: subscriptionPlans.isNegotiable })
      .from(subscriptionPlans).where(eq(subscriptionPlans.enabled, true)).orderBy(subscriptionPlans.sortOrder).limit(50),
    db.select({ id: planPrices.id, planId: planPrices.planId, currencyCode: planPrices.currencyCode, amount: planPrices.amount })
      .from(planPrices).where(eq(planPrices.enabled, true)).limit(100),
  ]);
  const activeSubscriptions = subs.filter((x) => x.status === 'active').length;
  const pendingPayments = payments.filter((x) => x.status === 'pending').length;
  const activeDevices = devices.filter((x) => !x.revokedAt).length;
  return {
    summary: { cloudDocuments: Number(docs[0]?.documents ?? 0), cloudBytes: Number(docs[0]?.bytes ?? 0), activeSubscriptions, pendingPayments, activeDevices },
    subscriptions: subs.map((x) => ({ ...x, amount: String(x.amount), startsAt: x.startsAt?.toISOString() ?? null, endsAt: x.endsAt?.toISOString() ?? null, createdAt: x.createdAt.toISOString() })),
    payments: payments.map((x) => ({ ...x, amount: String(x.amount), createdAt: x.createdAt.toISOString() })),
    devices: devices.map((x) => ({ ...x, lastSeenAt: x.lastSeenAt.toISOString(), createdAt: x.createdAt.toISOString(), revokedAt: x.revokedAt?.toISOString() ?? null })),
    memberships: memberships.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    plans: plans.map((x) => ({ ...x, features: x.features ?? [] })),
    prices: prices.map((x) => ({ ...x, amount: String(x.amount) })),
  };
}

export async function getAdminPanelData() {
  const db = getDb();
  const [usersCount, activeUsers, bannedUsers, organizationsCount, subscriptionsCount, pendingSubscriptions, paymentsCount, pendingPayments, documentsCount, users, subscriptionsRows, payments, organizationsRows, plans, prices, audits, imports, settings] = await Promise.all([
    db.select({ value: count() }).from(user),
    db.select({ value: count() }).from(user).where(eq(user.banned, false)),
    db.select({ value: count() }).from(user).where(eq(user.banned, true)),
    db.select({ value: count() }).from(organizations),
    db.select({ value: count() }).from(subscriptions),
    db.select({ value: count() }).from(subscriptions).where(eq(subscriptions.status, 'pending')),
    db.select({ value: count() }).from(paymentTransactions),
    db.select({ value: count() }).from(paymentTransactions).where(eq(paymentTransactions.status, 'pending')),
    db.select({ value: count() }).from(cloudDocuments).where(isNull(cloudDocuments.deletedAt)),
    db.select({ id: user.id, name: user.name, email: user.email, phoneNumber: user.phoneNumber, role: user.role, banned: user.banned, createdAt: user.createdAt }).from(user).orderBy(desc(user.createdAt)).limit(100),
    db.select({ id: subscriptions.id, status: subscriptions.status, amount: subscriptions.amount, currencyCode: subscriptions.currencyCode, createdAt: subscriptions.createdAt, userId: user.id, userName: user.name, planTitle: subscriptionPlans.title, planTier: subscriptionPlans.tier }).from(subscriptions).leftJoin(user, eq(subscriptions.userId, user.id)).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).orderBy(desc(subscriptions.createdAt)).limit(100),
    db.select({ id: paymentTransactions.id, status: paymentTransactions.status, provider: paymentTransactions.provider, amount: paymentTransactions.amount, currencyCode: paymentTransactions.currencyCode, providerReference: paymentTransactions.providerReference, createdAt: paymentTransactions.createdAt, userName: user.name, userId: user.id }).from(paymentTransactions).leftJoin(user, eq(paymentTransactions.userId, user.id)).orderBy(desc(paymentTransactions.createdAt)).limit(100),
    db.select({ id: organizations.id, name: organizations.name, slug: organizations.slug, status: organizations.status, ownerUserId: organizations.ownerUserId, ownerName: user.name, createdAt: organizations.createdAt }).from(organizations).leftJoin(user, eq(organizations.ownerUserId, user.id)).orderBy(desc(organizations.createdAt)).limit(100),
    db.select({ id: subscriptionPlans.id, code: subscriptionPlans.code, tier: subscriptionPlans.tier, title: subscriptionPlans.title, durationMonths: subscriptionPlans.durationMonths, durationDays: subscriptionPlans.durationDays, trialDays: subscriptionPlans.trialDays, features: subscriptionPlans.features, enabled: subscriptionPlans.enabled, isNegotiable: subscriptionPlans.isNegotiable, sortOrder: subscriptionPlans.sortOrder }).from(subscriptionPlans).orderBy(subscriptionPlans.sortOrder).limit(100),
    db.select({ id: planPrices.id, planId: planPrices.planId, currencyCode: planPrices.currencyCode, amount: planPrices.amount, enabled: planPrices.enabled }).from(planPrices).limit(200),
    db.select({ id: auditLogs.id, action: auditLogs.action, entityType: auditLogs.entityType, entityId: auditLogs.entityId, actorUserId: auditLogs.actorUserId, createdAt: auditLogs.createdAt, metadata: auditLogs.metadata }).from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100),
    db.select({ id: bulkImportJobs.id, fileName: bulkImportJobs.fileName, status: bulkImportJobs.status, totalRows: bulkImportJobs.totalRows, createdCount: bulkImportJobs.createdCount, skippedCount: bulkImportJobs.skippedCount, failedCount: bulkImportJobs.failedCount, createdAt: bulkImportJobs.createdAt }).from(bulkImportJobs).orderBy(desc(bulkImportJobs.createdAt)).limit(50),
    db.select({ key: systemSettings.key, value: systemSettings.value, updatedAt: systemSettings.updatedAt }).from(systemSettings).orderBy(systemSettings.key).limit(100),
  ]);
  return {
    summary: { users: Number(usersCount[0]?.value ?? 0), activeUsers: Number(activeUsers[0]?.value ?? 0), bannedUsers: Number(bannedUsers[0]?.value ?? 0), organizations: Number(organizationsCount[0]?.value ?? 0), subscriptions: Number(subscriptionsCount[0]?.value ?? 0), pendingSubscriptions: Number(pendingSubscriptions[0]?.value ?? 0), payments: Number(paymentsCount[0]?.value ?? 0), pendingPayments: Number(pendingPayments[0]?.value ?? 0), cloudDocuments: Number(documentsCount[0]?.value ?? 0) },
    users: users.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    subscriptions: subscriptionsRows.map((x) => ({ ...x, amount: String(x.amount), createdAt: x.createdAt.toISOString() })),
    payments: payments.map((x) => ({ ...x, amount: String(x.amount), createdAt: x.createdAt.toISOString() })),
    organizations: organizationsRows.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    plans: plans.map((x) => ({ ...x, features: x.features ?? [] })),
    prices: prices.map((x) => ({ ...x, amount: String(x.amount) })),
    audits: audits.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    imports: imports.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
    settings: settings.filter((x) => !/(secret|token|password|private|api.?key)/i.test(x.key)).map((x) => ({ ...x, updatedAt: x.updatedAt.toISOString() })),
  };
}
'@
'app/account/page.tsx' = @'
import Link from 'next/link';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { headers } from 'next/headers';
import CloudAccountPanel from '@/components/CloudAccountPanel';
import AccountDashboard from '@/components/AccountDashboard';
import { getAccountPanelData } from '@/lib/server/panels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'حساب کاربری | DAAP' };

export default async function AccountPage() {
  if (!isCloudAuthConfigured()) return <CloudAccountPanel />;
  try {
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: await headers() });
    if (!current?.user?.id) return <CloudAccountPanel />;
    let data: Awaited<ReturnType<typeof getAccountPanelData>> | null = null;
    let dataError = '';
    try { data = await getAccountPanelData(current.user.id); }
    catch { dataError = 'اتصال به پایگاه داده ابری برقرار نیست. دفترهای محلی شما مستقل و محفوظ هستند.'; }
    return <AccountDashboard user={{ id: current.user.id, name: current.user.name, email: current.user.email }} data={data} dataError={dataError} />;
  } catch {
    return <main className="daap-panel-screen" dir="rtl"><section className="daap-panel-card"><h1>حساب ابری در دسترس نیست</h1><p>برای ورود، اتصال سرویس ابری و پایگاه داده باید پیکربندی شود.</p><Link href="/">بازگشت به دفترها</Link></section></main>;
  }
}
'@
'components/AccountDashboard.tsx' = @'
'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { authClient } from '@/lib/auth-client';

type AccountData = {
  summary: { cloudDocuments: number; cloudBytes: number; activeSubscriptions: number; pendingPayments: number; activeDevices: number };
  subscriptions: Array<{ id: string; status: string; amount: string; currencyCode: string; startsAt: string | null; endsAt: string | null; createdAt: string; planTitle: string | null; planTier: string | null }>;
  payments: Array<{ id: string; provider: string; amount: string; currencyCode: string; status: string; providerReference: string | null; createdAt: string }>;
  devices: Array<{ id: string; deviceName: string | null; platform: string; lastSeenAt: string; createdAt: string; revokedAt: string | null }>;
  memberships: Array<{ id: string; organizationName: string; organizationStatus: string; role: string; status: string; createdAt: string }>;
  plans: Array<{ id: string; code: string; tier: string; title: string; durationMonths: number | null; durationDays: number | null; trialDays: number; features: string[]; isNegotiable: boolean }>;
  prices: Array<{ id: string; planId: string; currencyCode: string; amount: string }>;
};

const faDate = (v: string | null) => v ? new Date(v).toLocaleDateString('fa-IR') : '—';
const money = (v: string, c: string) => `${Number(v).toLocaleString('fa-IR')} ${c}`;

export default function AccountDashboard({ user, data, dataError }: { user: { id: string; name: string; email: string }; data: AccountData | null; dataError: string }) {
  const [name, setName] = useState(user.name || '');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(dataError);
  const [tab, setTab] = useState('home');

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

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    await api('/api/account/profile', 'PATCH', { name });
  }

  async function signOut() {
    setBusy('signout');
    await authClient.signOut();
    window.location.assign('/account');
  }

  const tabs = [['home', 'نمای کلی'], ['plans', 'طرح‌ها و اشتراک'], ['devices', 'دستگاه‌ها'], ['payments', 'پرداخت‌ها'], ['organizations', 'سازمان‌ها'], ['profile', 'مشخصات و امنیت']];
  return <main className="daap-panel-screen" dir="rtl">
    <div className="daap-panel-wrap">
      <header className="daap-panel-header"><Link href="/" className="daap-panel-brand"><img src="/daap-logo.png" alt="DAAP"/><span>دفتر الکترونیک داپ</span></Link><div className="daap-panel-user"><span>{user.name || 'کاربر داپ'}</span><button onClick={() => void signOut()} disabled={busy === 'signout'}>خروج</button></div></header>
      <section className="daap-panel-welcome"><div><small>فضای ابری و حساب کاربری</small><h1>خوش آمدید، {user.name || 'کاربر داپ'}</h1><p>{user.email}</p></div><div className="daap-panel-safe">ذخیره محلی فعال · محتوای ابری رمزگذاری‌شده</div></section>
      {message && <div className="daap-panel-message" role="status">{message}</div>}
      <nav className="daap-panel-tabs">{tabs.map(([id, label]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}</nav>
      {!data ? <section className="daap-panel-card"><h2>اطلاعات ابری هنوز در دسترس نیست</h2><p>امکان استفاده آفلاین از دفترها برقرار است. برای همگام‌سازی، اتصال پایگاه داده ابری باید فعال شود.</p></section> : <>
        {tab === 'home' && <>
          <div className="daap-panel-stats">
            <article><small>سندهای رمزگذاری‌شده ابری</small><strong>{data.summary.cloudDocuments.toLocaleString('fa-IR')}</strong><span>{(data.summary.cloudBytes / 1024 / 1024).toFixed(2)} مگابایت</span></article>
            <article><small>اشتراک فعال</small><strong>{data.summary.activeSubscriptions.toLocaleString('fa-IR')}</strong><span>طرح‌های در حال استفاده</span></article>
            <article><small>دستگاه‌های فعال</small><strong>{data.summary.activeDevices.toLocaleString('fa-IR')}</strong><span>دستگاه‌های همگام‌سازی</span></article>
            <article><small>پرداخت در انتظار</small><strong>{data.summary.pendingPayments.toLocaleString('fa-IR')}</strong><span>تراکنش نیازمند پیگیری</span></article>
          </div>
          <div className="daap-panel-grid-two"><section className="daap-panel-card"><h2>آخرین اشتراک‌ها</h2>{data.subscriptions.slice(0,5).map(x => <div className="daap-panel-row" key={x.id}><span>{x.planTitle || 'طرح اشتراک'}</span><b>{x.status}</b><small>{faDate(x.createdAt)}</small></div>)}{!data.subscriptions.length && <p className="daap-panel-muted">هنوز اشتراکی ثبت نشده است.</p>}</section><section className="daap-panel-card"><h2>آخرین پرداخت‌ها</h2>{data.payments.slice(0,5).map(x => <div className="daap-panel-row" key={x.id}><span>{money(x.amount,x.currencyCode)}</span><b>{x.status}</b><small>{faDate(x.createdAt)}</small></div>)}{!data.payments.length && <p className="daap-panel-muted">تراکنشی ثبت نشده است.</p>}</section></div>
          <section className="daap-panel-card"><h2>حریم خصوصی و نگهداری اطلاعات</h2><p>محتوای دفترها پیش از ارسال در دستگاه شما رمزگذاری می‌شود. سرور فقط داده رمزگذاری‌شده را دریافت می‌کند و به متن یا دست‌خط خام دسترسی ندارد. حذف یا لغو دستگاه، محتوای محلی آن دستگاه را پاک نمی‌کند.</p></section>
        </>}
        {tab === 'plans' && <section className="daap-panel-card"><h2>طرح‌ها و اشتراک‌ها</h2><p className="daap-panel-muted">درخواست طرح ثبت می‌شود و پس از بررسی مدیریت فعال خواهد شد؛ این مرحله به‌تنهایی پرداخت بانکی انجام نمی‌دهد.</p><div className="daap-panel-plan-grid">{data.plans.map(plan => <article key={plan.id}><small>{plan.tier}</small><h3>{plan.title}</h3><p>{plan.durationMonths ? `${plan.durationMonths} ماه` : plan.durationDays ? `${plan.durationDays} روز` : 'مدت توافقی'}</p><ul>{plan.features.map((f,i)=><li key={i}>{f}</li>)}</ul>{data.prices.filter(p=>p.planId===plan.id).map(p=><p key={p.id}>{money(p.amount,p.currencyCode)}</p>)}<button disabled={!!busy} onClick={()=>void api('/api/account/subscriptions','POST',{planId:plan.id,currencyCode:data.prices.find(p=>p.planId===plan.id)?.currencyCode || 'IRR'})}>درخواست این طرح</button></article>)}</div><h3>سوابق اشتراک</h3>{data.subscriptions.map(x=><div className="daap-panel-row" key={x.id}><span>{x.planTitle} · {money(x.amount,x.currencyCode)}</span><b>{x.status}</b><small>{faDate(x.createdAt)}</small></div>)}</section>}
        {tab === 'devices' && <section className="daap-panel-card"><h2>دستگاه‌های متصل</h2><p className="daap-panel-muted">لغو دستگاه، دسترسی همگام‌سازی آن را غیرفعال می‌کند.</p>{data.devices.map(x=><div className="daap-panel-row" key={x.id}><span>{x.deviceName || x.platform}</span><small>{x.platform} · آخرین فعالیت {faDate(x.lastSeenAt)}</small><b>{x.revokedAt ? 'لغوشده' : 'فعال'}</b>{!x.revokedAt && <button disabled={!!busy} onClick={()=>void api(`/api/account/devices/${x.id}`,'DELETE')}>لغو دستگاه</button>}</div>)}{!data.devices.length && <p>دستگاهی ثبت نشده است.</p>}</section>}
        {tab === 'payments' && <section className="daap-panel-card"><h2>تاریخچه پرداخت‌ها</h2>{data.payments.map(x=><div className="daap-panel-row" key={x.id}><span>{money(x.amount,x.currencyCode)} · {x.provider}</span><b>{x.status}</b><small>{faDate(x.createdAt)} · {x.providerReference || 'بدون کد پیگیری'}</small></div>)}{!data.payments.length && <p>هنوز پرداختی ثبت نشده است.</p>}</section>}
        {tab === 'organizations' && <section className="daap-panel-card"><h2>سازمان‌ها و عضویت‌ها</h2>{data.memberships.map(x=><div className="daap-panel-row" key={x.id}><span>{x.organizationName}</span><b>{x.role} · {x.status}</b><small>وضعیت سازمان: {x.organizationStatus}</small></div>)}{!data.memberships.length && <p>عضویت سازمانی ثبت نشده است.</p>}</section>}
        {tab === 'profile' && <section className="daap-panel-card"><h2>مشخصات حساب</h2><form className="daap-panel-form" onSubmit={saveProfile}><label>نام نمایشی<input value={name} onChange={e=>setName(e.target.value)} minLength={2} maxLength={100} required/></label><label>ایمیل<input value={user.email} readOnly dir="ltr"/></label><button disabled={!!busy || name.trim().length<2}>ذخیره مشخصات</button></form><div className="daap-panel-security"><h3>امنیت حساب</h3><p>از رمز عبور قوی استفاده کنید و دستگاه‌های ناشناس را از بخش دستگاه‌ها لغو کنید. محتوای دفترها در سمت کاربر رمزگذاری می‌شود.</p></div></section>}
      </>}
      <footer className="daap-panel-footer"><Link href="/">بازگشت به دفترها</Link><span>DAAP · Offline-first workspace</span></footer>
    </div>
  </main>;
}
'@
'app/admin/page.tsx' = @'
import Link from 'next/link';
import { headers } from 'next/headers';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';
import { isCurrentUserAdmin } from '@/lib/server/authorization';
import { getAdminPanelData } from '@/lib/server/panels';
import AdminDashboard from '@/components/AdminDashboard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'پنل مدیریت | DAAP' };

function Notice({ title, body }: { title: string; body: string }) {
  return <main className="daap-panel-screen" dir="rtl"><section className="daap-panel-card daap-panel-notice"><img src="/daap-logo.png" alt="DAAP"/><h1>{title}</h1><p>{body}</p><Link href="/account">حساب کاربری</Link><Link href="/">بازگشت به دفترها</Link></section></main>;
}

export default async function AdminPage() {
  if (!isCloudAuthConfigured()) return <Notice title="پنل مدیریت آماده اتصال نیست" body="برای فعال‌سازی مدیریت ابری، سرویس احراز هویت و پایگاه داده PostgreSQL باید پیکربندی شوند. دفترهای محلی بدون این اتصال قابل استفاده‌اند." />;
  try {
    const auth = getAuth();
    const current = await auth.api.getSession({ headers: await headers() });
    if (!current?.user) return <Notice title="ورود مدیر لازم است" body="برای دسترسی به مرکز مدیریت، ابتدا با حساب مجاز وارد شوید." />;
    if (!(await isCurrentUserAdmin())) return <Notice title="دسترسی مجاز نیست" body="این حساب مجوز مدیریت DAAP را ندارد." />;
    const data = await getAdminPanelData();
    return <AdminDashboard data={data} currentUserId={current.user.id} />;
  } catch {
    return <Notice title="داده‌های مدیریت در دسترس نیست" body="اتصال پایگاه داده یا ساختار جداول آماده نیست. هیچ مهاجرت یا تغییری در پایگاه داده به‌صورت خودکار اجرا نشده است." />;
  }
}
'@
'components/AdminDashboard.tsx' = @'
'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';

type Data = {
 summary: Record<string,number>;
 users: Array<{id:string;name:string;email:string;phoneNumber:string|null;role:string;banned:boolean;createdAt:string}>;
 subscriptions: Array<{id:string;status:string;amount:string;currencyCode:string;createdAt:string;userId:string|null;userName:string|null;planTitle:string|null;planTier:string|null}>;
 payments: Array<{id:string;status:string;provider:string;amount:string;currencyCode:string;providerReference:string|null;createdAt:string;userName:string|null;userId:string|null}>;
 organizations: Array<{id:string;name:string;slug:string;status:string;ownerUserId:string;ownerName:string|null;createdAt:string}>;
 plans: Array<{id:string;code:string;tier:string;title:string;durationMonths:number|null;durationDays:number|null;trialDays:number;features:string[];enabled:boolean;isNegotiable:boolean;sortOrder:number}>;
 prices: Array<{id:string;planId:string;currencyCode:string;amount:string;enabled:boolean}>;
 audits: Array<{id:string;action:string;entityType:string|null;entityId:string|null;actorUserId:string|null;createdAt:string;metadata:unknown}>;
 imports: Array<{id:string;fileName:string;status:string;totalRows:number;createdCount:number;skippedCount:number;failedCount:number;createdAt:string}>;
 settings: Array<{key:string;value:unknown;updatedAt:string}>;
};
const date = (v:string) => new Date(v).toLocaleString('fa-IR');
const amount = (v:string,c:string) => `${Number(v).toLocaleString('fa-IR')} ${c}`;

export default function AdminDashboard({data,currentUserId}:{data:Data;currentUserId:string}) {
 const [tab,setTab]=useState('overview'); const [busy,setBusy]=useState(''); const [message,setMessage]=useState('');
 async function api(path:string,body:unknown,method='PATCH') {
  setBusy(path); setMessage('');
  try { const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const x=await r.json().catch(()=>({})); if(!r.ok) throw new Error(x.error||'عملیات انجام نشد'); setMessage(x.message||'ثبت شد'); window.location.reload(); }
  catch(e){setMessage(e instanceof Error?e.message:'خطای نامشخص');} finally{setBusy('');}
 }
 async function createPlan(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);await api('/api/admin/plans',{code:f.get('code'),tier:f.get('tier'),title:f.get('title'),durationDays:Number(f.get('durationDays')||0)||null,durationMonths:Number(f.get('durationMonths')||0)||null,currencyCode:f.get('currencyCode'),amount:String(f.get('amount')||'0'),features:String(f.get('features')||'').split('\n').map(x=>x.trim()).filter(Boolean)},'POST');}
 async function saveSetting(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);let value:unknown;try{value=JSON.parse(String(f.get('value')));}catch{setMessage('مقدار باید JSON معتبر باشد.');return;}await api('/api/admin/settings',{key:f.get('key'),value},'PATCH');}
 const tabs=[['overview','نمای کلی'],['users','کاربران'],['plans','طرح‌ها'],['subscriptions','اشتراک‌ها'],['payments','پرداخت‌ها'],['organizations','سازمان‌ها'],['imports','ورود گروهی'],['audit','رخدادهای امنیتی'],['settings','تنظیمات']];
 return <main className="daap-panel-screen" dir="rtl"><div className="daap-panel-wrap daap-admin-wrap">
  <header className="daap-panel-header"><Link href="/" className="daap-panel-brand"><img src="/daap-logo.png" alt="DAAP"/><span>DAAP · مرکز مدیریت</span></Link><Link href="/account" className="daap-admin-account-link">حساب من</Link></header>
  <section className="daap-panel-welcome"><div><small>CONTROL CENTER</small><h1>مرکز مدیریت داپ</h1><p>کاربران، اشتراک‌ها، پرداخت‌ها و سازمان‌ها</p></div><span className="daap-panel-safe">دسترسی مدیر تأیید شده</span></section>
  {message&&<div className="daap-panel-message" role="status">{message}</div>}
  <nav className="daap-panel-tabs">{tabs.map(([id,label])=><button key={id} className={tab===id?'active':''} onClick={()=>setTab(id)}>{label}</button>)}</nav>
  {tab==='overview'&&<><div className="daap-panel-stats">{[['کل کاربران',data.summary.users],['کاربران فعال',data.summary.activeUsers],['مسدودشده',data.summary.bannedUsers],['سازمان‌ها',data.summary.organizations],['اشتراک‌های در انتظار',data.summary.pendingSubscriptions],['پرداخت‌های در انتظار',data.summary.pendingPayments],['سندهای ابری رمزگذاری‌شده',data.summary.cloudDocuments]].map(([k,v])=><article key={String(k)}><small>{k}</small><strong>{Number(v).toLocaleString('fa-IR')}</strong></article>)}</div><div className="daap-panel-grid-two"><section className="daap-panel-card"><h2>کاربران تازه</h2>{data.users.slice(0,6).map(x=><div className="daap-panel-row" key={x.id}><span>{x.name}</span><small>{x.email}</small><b>{x.banned?'مسدود':'فعال'}</b></div>)}</section><section className="daap-panel-card"><h2>درخواست‌های اشتراک</h2>{data.subscriptions.filter(x=>x.status==='pending').slice(0,6).map(x=><div className="daap-panel-row" key={x.id}><span>{x.userName||x.userId} · {x.planTitle}</span><b>{amount(x.amount,x.currencyCode)}</b></div>)}{!data.subscriptions.some(x=>x.status==='pending')&&<p>درخواستی در انتظار نیست.</p>}</section></div></>}
  {tab==='users'&&<section className="daap-panel-card"><h2>مدیریت کاربران</h2><div className="daap-panel-table-wrap"><table className="daap-panel-table"><thead><tr><th>نام</th><th>ایمیل</th><th>تلفن</th><th>نقش</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{data.users.map(x=><tr key={x.id}><td>{x.name}</td><td dir="ltr">{x.email}</td><td dir="ltr">{x.phoneNumber||'—'}</td><td>{x.role}</td><td>{x.banned?'مسدود':'فعال'}</td><td>{x.id===currentUserId?<small>حساب جاری</small>:<><button className="daap-panel-action" disabled={!!busy} onClick={()=>void api(`/api/admin/users/${x.id}`,{banned:!x.banned})}>{x.banned?'رفع مسدودی':'مسدودسازی'}</button><button className="daap-panel-action secondary" disabled={!!busy} onClick={()=>void api(`/api/admin/users/${x.id}`,{role:x.role.split(',').includes('admin')?'user':'admin'})}>{x.role.split(',').includes('admin')?'حذف مدیریت':'اعطای مدیریت'}</button></>}</td></tr>)}</tbody></table></div></section>}
  {tab==='plans'&&<><section className="daap-panel-card"><h2>طرح‌های اشتراک</h2>{data.plans.map(p=><div className="daap-panel-row" key={p.id}><span>{p.title} · {p.tier} · {p.code}</span><b>{p.enabled?'فعال':'غیرفعال'}</b><small>{p.durationMonths?`${p.durationMonths} ماه`:p.durationDays?`${p.durationDays} روز`:'مدت توافقی'} · {data.prices.filter(x=>x.planId===p.id).map(x=>amount(x.amount,x.currencyCode)).join(' / ')}</small><button className="daap-panel-action" disabled={!!busy} onClick={()=>void api(`/api/admin/plans/${p.id}`,{enabled:!p.enabled})}>{p.enabled?'غیرفعال‌سازی':'فعال‌سازی'}</button></div>)}</section><section className="daap-panel-card"><h2>تعریف طرح جدید</h2><form className="daap-panel-form grid" onSubmit={createPlan}><label>کد انگلیسی<input name="code" pattern="[a-z0-9-]+" required/></label><label>سطح طرح<input name="tier" placeholder="free / personal / pro / organization" required/></label><label>عنوان<input name="title" required/></label><label>مدت (روز)<input name="durationDays" type="number" min="1"/></label><label>مدت (ماه)<input name="durationMonths" type="number" min="1"/></label><label>ارز<input name="currencyCode" defaultValue="IRR" required/></label><label>مبلغ<input name="amount" type="number" min="0" step="0.01" defaultValue="0" required/></label><label className="wide">امکانات، هر مورد در یک خط<textarea name="features" rows={4}/></label><button disabled={!!busy}>ثبت طرح</button></form></section></>}
  {tab==='subscriptions'&&<section className="daap-panel-card"><h2>درخواست‌ها و اشتراک‌ها</h2><div className="daap-panel-table-wrap"><table className="daap-panel-table"><thead><tr><th>کاربر</th><th>طرح</th><th>مبلغ</th><th>وضعیت</th><th>تاریخ</th><th>عملیات</th></tr></thead><tbody>{data.subscriptions.map(x=><tr key={x.id}><td>{x.userName||x.userId}</td><td>{x.planTitle||'—'}</td><td>{amount(x.amount,x.currencyCode)}</td><td>{x.status}</td><td>{date(x.createdAt)}</td><td>{x.status==='pending'&&<><button className="daap-panel-action" disabled={!!busy} onClick={()=>void api(`/api/admin/subscriptions/${x.id}`,{status:'active'})}>تأیید و فعال‌سازی</button><button className="daap-panel-action danger" disabled={!!busy} onClick={()=>void api(`/api/admin/subscriptions/${x.id}`,{status:'rejected'})}>رد درخواست</button></>}</td></tr>)}</tbody></table></div></section>}
  {tab==='payments'&&<section className="daap-panel-card"><h2>تراکنش‌های پرداخت</h2><div className="daap-panel-table-wrap"><table className="daap-panel-table"><thead><tr><th>کاربر</th><th>درگاه</th><th>مبلغ</th><th>وضعیت</th><th>شناسه پیگیری</th><th>عملیات</th></tr></thead><tbody>{data.payments.map(x=><tr key={x.id}><td>{x.userName||x.userId}</td><td>{x.provider}</td><td>{amount(x.amount,x.currencyCode)}</td><td>{x.status}</td><td>{x.providerReference||'—'}</td><td>{x.status==='pending'&&<><button className="daap-panel-action" disabled={!!busy} onClick={()=>void api(`/api/admin/payments/${x.id}`,{status:'succeeded'})}>تأیید ثبت پرداخت</button><button className="daap-panel-action danger" disabled={!!busy} onClick={()=>void api(`/api/admin/payments/${x.id}`,{status:'failed'})}>ناموفق</button></>}</td></tr>)}</tbody></table></div><p className="daap-panel-muted">تأیید دستی صرفاً وضعیت ثبت‌شده را تغییر می‌دهد و جایگزین استعلام قطعی از درگاه پرداخت نیست.</p></section>}
  {tab==='organizations'&&<section className="daap-panel-card"><h2>سازمان‌ها</h2>{data.organizations.map(x=><div className="daap-panel-row" key={x.id}><span>{x.name} · {x.ownerName||x.ownerUserId}</span><b>{x.status}</b><small>{x.slug} · {date(x.createdAt)}</small><button className="daap-panel-action" disabled={!!busy} onClick={()=>void api(`/api/admin/organizations/${x.id}`,{status:x.status==='active'?'suspended':'active'})}>{x.status==='active'?'تعلیق':'فعال‌سازی'}</button></div>)}</section>}
  {tab==='imports'&&<section className="daap-panel-card"><h2>سوابق ورود گروهی</h2>{data.imports.map(x=><div className="daap-panel-row" key={x.id}><span>{x.fileName}</span><b>{x.status}</b><small>کل: {x.totalRows} · ایجاد: {x.createdCount} · رد: {x.skippedCount} · خطا: {x.failedCount} · {date(x.createdAt)}</small></div>)}{!data.imports.length&&<p>هنوز عملیات ورود گروهی ثبت نشده است.</p>}<p className="daap-panel-muted">این بخش فعلاً سوابق کارهای ثبت‌شده را نمایش می‌دهد؛ ابزار ورود Excel پس از تعریف سیاست دعوت و ایجاد کاربر فعال می‌شود.</p></section>}
  {tab==='audit'&&<section className="daap-panel-card"><h2>رخدادهای امنیتی و مدیریتی</h2>{data.audits.map(x=><div className="daap-panel-row" key={x.id}><span>{x.action}</span><small>{x.entityType||'—'} · {x.entityId||'—'} · مدیر: {x.actorUserId||'سیستم'}</small><b>{date(x.createdAt)}</b></div>)}{!data.audits.length&&<p>رخدادی ثبت نشده است.</p>}</section>}
  {tab==='settings'&&<><section className="daap-panel-card"><h2>تنظیمات ثبت‌شده</h2>{data.settings.map(x=><div className="daap-panel-row" key={x.key}><span>{x.key}</span><code>{JSON.stringify(x.value)}</code><small>{date(x.updatedAt)}</small></div>)}</section><section className="daap-panel-card"><h2>افزودن یا تغییر تنظیم</h2><form className="daap-panel-form" onSubmit={saveSetting}><label>کلید تنظیم<input name="key" pattern="[a-zA-Z][a-zA-Z0-9_.-]{1,63}" required placeholder="workspace.max_devices"/></label><label>مقدار JSON<textarea name="value" rows={4} required defaultValue={'true'}/></label><button disabled={!!busy}>ذخیره تنظیم</button></form><p className="daap-panel-muted">کلیدهای حاوی رمز، توکن و اطلاعات خصوصی در این صفحه نمایش داده نمی‌شوند.</p></section></>}
  <footer className="daap-panel-footer"><Link href="/">بازگشت به دفترها</Link><span>DAAP · مدیریت امن</span></footer>
 </div></main>;
}
'@
'lib/server/panel-guards.ts' = @'
import { randomUUID } from 'node:crypto';
import { getCurrentCloudSession, isCurrentUserAdmin } from './authorization';
import { getDb } from './db';
import { auditLogs } from './schema';

export async function getPanelActor() {
  const current = await getCurrentCloudSession();
  return current?.user?.id ? { id: current.user.id } : null;
}

export async function isPanelAdmin() {
  return isCurrentUserAdmin();
}

export async function writePanelAudit(actorUserId: string, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await getDb().insert(auditLogs).values({ id: randomUUID(), actorUserId, action, entityType, entityId, metadata });
}
'@
'app/api/account/profile/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { user } from '@/lib/server/schema';

export async function PATCH(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const body = await request.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 100) return NextResponse.json({ error: 'نام باید بین ۲ تا ۱۰۰ نویسه باشد.' }, { status: 400 });
    await getDb().update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, actor.id));
    return NextResponse.json({ message: 'مشخصات حساب ذخیره شد.' });
  } catch { return NextResponse.json({ error: 'ذخیره مشخصات انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/account/devices/[id]/route.ts' = @'
import { and, eq, isNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { userDevices } from '@/lib/server/schema';

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const { id } = await context.params;
    const rows = await getDb().update(userDevices).set({ revokedAt: new Date() }).where(and(eq(userDevices.id, id), eq(userDevices.userId, actor.id), isNull(userDevices.revokedAt))).returning({ id: userDevices.id });
    if (!rows.length) return NextResponse.json({ error: 'دستگاه پیدا نشد یا قبلاً لغو شده است.' }, { status: 404 });
    return NextResponse.json({ message: 'دسترسی همگام‌سازی دستگاه لغو شد.' });
  } catch { return NextResponse.json({ error: 'لغو دستگاه انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/account/subscriptions/route.ts' = @'
import { and, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { planPrices, subscriptionPlans, subscriptions } from '@/lib/server/schema';

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ابتدا وارد حساب شوید.' }, { status: 401 });
    const body = await request.json();
    if (typeof body.planId !== 'string' || typeof body.currencyCode !== 'string') return NextResponse.json({ error: 'طرح و ارز را انتخاب کنید.' }, { status: 400 });
    const db = getDb();
    const [plan] = await db.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, body.planId), eq(subscriptionPlans.enabled, true))).limit(1);
    if (!plan) return NextResponse.json({ error: 'طرح انتخاب‌شده فعال نیست.' }, { status: 404 });
    const [price] = await db.select().from(planPrices).where(and(eq(planPrices.planId, plan.id), eq(planPrices.currencyCode, body.currencyCode), eq(planPrices.enabled, true))).limit(1);
    if (!price && !plan.isNegotiable) return NextResponse.json({ error: 'برای این طرح و ارز، قیمت فعالی تعریف نشده است.' }, { status: 400 });
    const existing = await db.select({ id: subscriptions.id }).from(subscriptions).where(and(eq(subscriptions.userId, actor.id), inArray(subscriptions.status, ['pending', 'active']))).limit(1);
    if (existing.length) return NextResponse.json({ error: 'برای این حساب یک اشتراک فعال یا در انتظار بررسی وجود دارد.' }, { status: 409 });
    await db.insert(subscriptions).values({ id: randomUUID(), userId: actor.id, planId: plan.id, status: 'pending', currencyCode: body.currencyCode, amount: String(price?.amount ?? 0) });
    return NextResponse.json({ message: 'درخواست اشتراک ثبت شد و پس از بررسی مدیریت تعیین تکلیف می‌شود.' }, { status: 201 });
  } catch { return NextResponse.json({ error: 'ثبت درخواست اشتراک انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/users/[id]/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { user } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params;
    if (id === actor.id) return NextResponse.json({ error: 'مدیر نمی‌تواند نقش یا وضعیت حساب خودش را از این بخش تغییر دهد.' }, { status: 400 });
    const body = await request.json();
    const update: Partial<typeof user.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.banned === 'boolean') { update.banned = body.banned; update.banReason = body.banned ? 'تعلیق توسط مدیریت DAAP' : null; update.banExpires = null; }
    if (body.role === 'admin' || body.role === 'user') update.role = body.role;
    if (Object.keys(update).length === 1) return NextResponse.json({ error: 'تغییر معتبری ارسال نشده است.' }, { status: 400 });
    const db = getDb();
    const [target] = await db.select({ id: user.id, role: user.role }).from(user).where(eq(user.id, id)).limit(1);
    if (!target) return NextResponse.json({ error: 'کاربر پیدا نشد.' }, { status: 404 });
    if (body.role === 'user' && target.role.split(',').map(x=>x.trim()).includes('admin')) {
      const admins = await db.select({ id: user.id, role: user.role }).from(user);
      if (admins.filter(x=>x.role.split(',').map(v=>v.trim()).includes('admin')).length <= 1) return NextResponse.json({ error: 'آخرین مدیر سامانه قابل حذف نیست.' }, { status: 409 });
    }
    await db.update(user).set(update).where(eq(user.id, id));
    await writePanelAudit(actor.id, 'user.updated', 'user', id, { banned: update.banned, role: update.role });
    return NextResponse.json({ message: 'کاربر به‌روزرسانی شد.' });
  } catch { return NextResponse.json({ error: 'به‌روزرسانی کاربر انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/subscriptions/[id]/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { subscriptionPlans, subscriptions } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['active','rejected','cancelled'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const [row] = await db.select({ id: subscriptions.id, status: subscriptions.status, planId: subscriptions.planId, durationDays: subscriptionPlans.durationDays, durationMonths: subscriptionPlans.durationMonths }).from(subscriptions).leftJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id)).where(eq(subscriptions.id, id)).limit(1);
    if (!row) return NextResponse.json({ error: 'اشتراک پیدا نشد.' }, { status: 404 });
    const now = new Date(); let endsAt: Date | null = null;
    if (body.status === 'active') { if (row.durationDays) endsAt = new Date(now.getTime()+row.durationDays*86400000); else if (row.durationMonths) { endsAt = new Date(now); endsAt.setMonth(endsAt.getMonth()+row.durationMonths); } }
    await db.update(subscriptions).set({ status: body.status, startsAt: body.status==='active'?now:null, endsAt: body.status==='active'?endsAt:null, updatedAt: now }).where(eq(subscriptions.id,id));
    await writePanelAudit(actor.id, 'subscription.status_changed', 'subscription', id, { from: row.status, to: body.status });
    return NextResponse.json({ message: body.status==='active'?'اشتراک فعال شد.':'درخواست اشتراک تعیین تکلیف شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت اشتراک انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/payments/[id]/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { paymentTransactions } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['succeeded','failed'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const [row] = await db.select({ id: paymentTransactions.id, status: paymentTransactions.status }).from(paymentTransactions).where(eq(paymentTransactions.id,id)).limit(1);
    if (!row) return NextResponse.json({ error: 'تراکنش پیدا نشد.' }, { status: 404 });
    await db.update(paymentTransactions).set({ status: body.status, updatedAt: new Date() }).where(eq(paymentTransactions.id,id));
    await writePanelAudit(actor.id, 'payment.status_changed', 'payment', id, { from: row.status, to: body.status, manual: true });
    return NextResponse.json({ message: 'وضعیت تراکنش ثبت شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت پرداخت انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/organizations/[id]/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { organizations } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (!['active','suspended'].includes(body.status)) return NextResponse.json({ error: 'وضعیت نامعتبر است.' }, { status: 400 });
    const db = getDb();
    const rows = await db.update(organizations).set({ status: body.status, updatedAt: new Date() }).where(eq(organizations.id,id)).returning({ id: organizations.id });
    if (!rows.length) return NextResponse.json({ error: 'سازمان پیدا نشد.' }, { status: 404 });
    await writePanelAudit(actor.id, 'organization.status_changed', 'organization', id, { status: body.status });
    return NextResponse.json({ message: 'وضعیت سازمان تغییر کرد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت سازمان انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/plans/route.ts' = @'
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { planPrices, subscriptionPlans } from '@/lib/server/schema';

export async function POST(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const body = await request.json();
    const code = typeof body.code==='string'?body.code.trim():''; const title = typeof body.title==='string'?body.title.trim():''; const tier = typeof body.tier==='string'?body.tier.trim():'';
    const amount = Number(body.amount); const currencyCode = typeof body.currencyCode==='string'?body.currencyCode.trim().toUpperCase():'';
    if (!/^[a-z0-9-]{2,40}$/.test(code) || title.length<2 || title.length>100 || !tier || tier.length>40 || !currencyCode || !Number.isFinite(amount) || amount<0) return NextResponse.json({ error: 'اطلاعات طرح معتبر نیست.' }, { status: 400 });
    const durationDays = Number.isInteger(body.durationDays)&&body.durationDays>0?body.durationDays:null; const durationMonths = Number.isInteger(body.durationMonths)&&body.durationMonths>0?body.durationMonths:null;
    if (durationDays && durationMonths) return NextResponse.json({ error: 'مدت را فقط بر حسب روز یا ماه وارد کنید.' }, { status: 400 });
    const db = getDb(); const id = randomUUID(); const features = Array.isArray(body.features)?body.features.filter((x:unknown): x is string => typeof x==='string').slice(0,30):[];
    await db.transaction(async tx => {
      await tx.insert(subscriptionPlans).values({ id, code, tier, title, durationDays, durationMonths, features, enabled:true, sortOrder:0 });
      await tx.insert(planPrices).values({ id:randomUUID(), planId:id, currencyCode, amount:String(amount), enabled:true });
    });
    await writePanelAudit(actor.id, 'subscription_plan.created', 'subscription_plan', id, { code, currencyCode, amount });
    return NextResponse.json({ message: 'طرح و قیمت آن ثبت شد.' }, { status: 201 });
  } catch { return NextResponse.json({ error: 'ثبت طرح انجام نشد؛ کد طرح یا ارز ممکن است تکراری یا تعریف‌نشده باشد.' }, { status: 503 }); }
}
'@
'app/api/admin/settings/route.ts' = @'
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { systemSettings } from '@/lib/server/schema';

export async function PATCH(request: Request) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const body = await request.json(); const key = typeof body.key==='string'?body.key.trim():'';
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{1,63}$/.test(key) || /(secret|token|password|private|api.?key)/i.test(key)) return NextResponse.json({ error: 'کلید تنظیم نامعتبر است.' }, { status: 400 });
    const value = body.value; const serialized = JSON.stringify(value);
    if (serialized===undefined || serialized.length>4000) return NextResponse.json({ error: 'مقدار تنظیم بیش از حد بزرگ یا نامعتبر است.' }, { status: 400 });
    const db = getDb();
    await db.insert(systemSettings).values({ key, value, updatedBy:actor.id, updatedAt:new Date() }).onConflictDoUpdate({ target:systemSettings.key, set:{ value, updatedBy:actor.id, updatedAt:new Date() } });
    await writePanelAudit(actor.id, 'system_setting.updated', 'system_setting', key);
    return NextResponse.json({ message: 'تنظیم ذخیره شد.' });
  } catch { return NextResponse.json({ error: 'ذخیره تنظیم انجام نشد.' }, { status: 503 }); }
}
'@
'app/api/admin/plans/[id]/route.ts' = @'
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getPanelActor, isPanelAdmin, writePanelAudit } from '@/lib/server/panel-guards';
import { getDb } from '@/lib/server/db';
import { subscriptionPlans } from '@/lib/server/schema';

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await getPanelActor();
    if (!actor) return NextResponse.json({ error: 'ورود لازم است.' }, { status: 401 });
    if (!(await isPanelAdmin())) return NextResponse.json({ error: 'دسترسی مجاز نیست.' }, { status: 403 });
    const { id } = await context.params; const body = await request.json();
    if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: 'وضعیت طرح نامعتبر است.' }, { status: 400 });
    const rows = await getDb().update(subscriptionPlans).set({ enabled: body.enabled, updatedAt: new Date() }).where(eq(subscriptionPlans.id, id)).returning({ id: subscriptionPlans.id });
    if (!rows.length) return NextResponse.json({ error: 'طرح پیدا نشد.' }, { status: 404 });
    await writePanelAudit(actor.id, 'subscription_plan.status_changed', 'subscription_plan', id, { enabled: body.enabled });
    return NextResponse.json({ message: body.enabled ? 'طرح فعال شد.' : 'طرح غیرفعال شد.' });
  } catch { return NextResponse.json({ error: 'تغییر وضعیت طرح انجام نشد.' }, { status: 503 }); }
}
'@
}

$css = @'

/* DAAP account and administration panels */
.daap-panel-screen{min-height:100vh;padding:28px 18px;background:radial-gradient(circle at 15% 0%,#174879 0,transparent 32%),linear-gradient(145deg,#071a33,#102d50 58%,#0a203c);color:#eaf3ff}
.daap-panel-wrap{max-width:1240px;margin:auto}.daap-admin-wrap{max-width:1440px}
.daap-panel-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 2px 20px;border-bottom:1px solid #ffffff20}
.daap-panel-brand{display:flex;align-items:center;gap:12px;color:#f2d58e;text-decoration:none;font-weight:800}.daap-panel-brand img{width:42px;height:42px;object-fit:contain}
.daap-panel-user{display:flex;align-items:center;gap:12px}.daap-panel-user button,.daap-admin-account-link{border:1px solid #ffffff35;border-radius:9px;background:#ffffff0c;color:#eaf3ff;padding:9px 14px;text-decoration:none;cursor:pointer}
.daap-panel-welcome{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:28px 4px}.daap-panel-welcome small{color:#65e4d0;font-weight:700}.daap-panel-welcome h1{margin:6px 0;color:#f4d98d;font-size:clamp(23px,3vw,34px)}.daap-panel-welcome p{margin:6px 0;color:#b9cce3;font-size:13px}.daap-panel-safe{border:1px solid #56d7b855;background:#0e947a25;color:#80edc9;border-radius:22px;padding:9px 14px;font-size:11px}
.daap-panel-tabs{display:flex;gap:7px;overflow:auto;padding:5px 0 15px}.daap-panel-tabs button{flex:0 0 auto;border:1px solid #ffffff22;background:#ffffff09;color:#c4d7ec;border-radius:9px;padding:10px 14px;cursor:pointer}.daap-panel-tabs button.active{background:linear-gradient(135deg,#f1d78e,#c9973f);color:#152943;border-color:#f8df9f;font-weight:800}
.daap-panel-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:12px;margin-bottom:14px}.daap-panel-stats article,.daap-panel-card{border:1px solid #c5dcf126;background:linear-gradient(145deg,#173b63eF,#0e294beF);border-radius:16px;box-shadow:0 12px 30px #0002}.daap-panel-stats article{padding:16px}.daap-panel-stats small,.daap-panel-stats span{display:block;color:#adc4df;font-size:11px}.daap-panel-stats strong{display:block;color:#f2d58e;font-size:26px;margin:8px 0}.daap-panel-stats span{font-size:10px}
.daap-panel-card{padding:20px;margin-bottom:14px;min-width:0}.daap-panel-card h2{margin:0 0 14px;color:#f2d58e;font-size:17px}.daap-panel-card h3{color:#d9e9fb}.daap-panel-card p{color:#bfd2e8;font-size:12px;line-height:2}.daap-panel-muted{color:#9fb5cf!important;font-size:11px!important}
.daap-panel-grid-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.daap-panel-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:11px 2px;border-bottom:1px solid #ffffff14;color:#e4effb;font-size:12px}.daap-panel-row:last-child{border-bottom:0}.daap-panel-row small{color:#9fb5cf;font-size:10px}.daap-panel-row b{color:#84e8c8;font-size:11px}.daap-panel-form{display:grid;gap:13px;max-width:620px}.daap-panel-form.grid{max-width:none;grid-template-columns:repeat(2,minmax(0,1fr))}.daap-panel-form label{display:grid;gap:7px;color:#c8d9ec;font-size:11px}.daap-panel-form input,.daap-panel-form textarea{width:100%;border:1px solid #b4cce033;background:#071c35;color:#f2f7ff;border-radius:8px;padding:11px;min-width:0}.daap-panel-form button,.daap-panel-plan-grid button{border:0;border-radius:9px;background:linear-gradient(135deg,#f0d58e,#c7953d);color:#182d46;padding:11px 16px;font-weight:800;cursor:pointer}.daap-panel-plan-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.daap-panel-plan-grid article{border:1px solid #d2e5f129;border-radius:13px;padding:15px;background:#061b34a8}.daap-panel-plan-grid article small{color:#71e0cd}.daap-panel-plan-grid h3{color:#f2d58e}.daap-panel-plan-grid li,.daap-panel-plan-grid p{font-size:11px;color:#c3d6eb;line-height:1.9}.daap-panel-table-wrap{width:100%;overflow:auto}.daap-panel-table{width:100%;border-collapse:collapse;min-width:760px;font-size:11px}.daap-panel-table th,.daap-panel-table td{padding:12px 10px;border-bottom:1px solid #ffffff18;text-align:right;white-space:nowrap}.daap-panel-table th{color:#f2d58e;background:#ffffff09}.daap-panel-table td{color:#dce9f7}.daap-panel-action{border:1px solid #60dabb55;background:#0c8b7133;color:#8ef0ce;border-radius:7px;padding:7px 9px;margin:2px;cursor:pointer}.daap-panel-action.secondary{border-color:#e4c47755;background:#b8862c22;color:#f0d58e}.daap-panel-action.danger{border-color:#ff878755;background:#b83f4a22;color:#ffb0b0}.daap-panel-message{margin:12px 0;padding:12px;border:1px solid #80edc966;background:#0b8c7025;color:#a4f2d6;border-radius:10px;font-size:12px}.daap-panel-footer{display:flex;justify-content:space-between;gap:12px;padding:20px 4px;color:#99b0ca;font-size:10px}.daap-panel-footer a,.daap-panel-notice a{color:#f0d58e;text-decoration:none}.daap-panel-notice{max-width:600px;margin:12vh auto;text-align:center;padding:30px}.daap-panel-notice img{width:70px;height:70px;object-fit:contain}.daap-panel-notice h1{color:#f2d58e}.daap-panel-notice a{display:inline-block;margin:10px}
@media(max-width:720px){.daap-panel-screen{padding:14px 10px}.daap-panel-welcome{align-items:flex-start;flex-direction:column}.daap-panel-grid-two{grid-template-columns:1fr}.daap-panel-form.grid{grid-template-columns:1fr}.daap-panel-form .wide{grid-column:auto}.daap-panel-header{align-items:flex-start}.daap-panel-user{font-size:11px}.daap-panel-brand img{width:36px;height:36px}}
'@

$targets = @($files.Keys) + @('app/globals.css')
$backup = 'DAAP-panels-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup | Out-Null
foreach ($relative in $targets) {
  $path = $relative.Replace('/', '\')
  if (Test-Path $path) {
    $destination = Join-Path $backup $path
    $parent = Split-Path $destination -Parent
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    Copy-Item $path $destination -Force
  }
}
foreach ($relative in $files.Keys) {
  $path = $relative.Replace('/', '\')
  $parent = Split-Path $path -Parent
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  [IO.File]::WriteAllText((Join-Path (Get-Location) $path), $files[$relative], [Text.UTF8Encoding]::new($false))
}
$cssPath = 'app\globals.css'
$currentCss = [IO.File]::ReadAllText($cssPath)
if (!$currentCss.Contains('/* DAAP account and administration panels */')) {
  [IO.File]::AppendAllText($cssPath, $css, [Text.UTF8Encoding]::new($false))
}
Write-Host 'PANELS_PATCH_APPLIED=true'
Write-Host "BACKUP=$backup"
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED - backup is available' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED - backup is available' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED - backup is available' }
Write-Host 'ALL_CHECKS_PASSED=true'
