$ErrorActionPreference = 'Stop'
$accountPath = 'app/account/page.tsx'
$adminPath = 'app/admin/page.tsx'
if (!(Test-Path $accountPath) -or !(Test-Path $adminPath)) { throw 'Run this script from the DAAP project root.' }
$account = [IO.File]::ReadAllText((Resolve-Path $accountPath))
$admin = [IO.File]::ReadAllText((Resolve-Path $adminPath))
if ($account.Contains('DAAP_LOCAL_TEST_PASSWORD_GATE') -or $admin.Contains('DAAP_LOCAL_TEST_PASSWORD_GATE')) { throw 'Local test password is already installed.' }
if ($account -notmatch 'export\s+default\s+function\s+AccountPage\s*\(') { throw 'Unexpected account page structure; no files changed.' }
if ($admin -notmatch 'export\s+default\s+async\s+function\s+AdminPage\s*\(') { throw 'Unexpected admin page structure; no files changed.' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "DAAP-local-password-backup-$stamp"
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item $accountPath,$adminPath -Destination $backup
if (Test-Path '.env.local') { Copy-Item '.env.local' (Join-Path $backup '.env.local') }
foreach ($p in @('lib/server/dev-panel.ts','app/api/dev-panel-login/route.ts','app/api/dev-panel-logout/route.ts','components/DevPanelAccess.tsx','components/DevPanelPreview.tsx')) {
  if (Test-Path $p) { $dest = Join-Path $backup $p; $parent = Split-Path $dest; New-Item -ItemType Directory -Force -Path $parent | Out-Null; Copy-Item $p $dest }
}

# Add or replace only the two dedicated local-development variables in .env.local.
$envPath = '.env.local'
$envText = if (Test-Path $envPath) { [IO.File]::ReadAllText((Resolve-Path $envPath)) } else { '' }
$envText = [regex]::Replace($envText, '(?m)^DAAP_DEV_PANEL_PASSWORD=.*(?:\r?\n|$)', '')
$envText = [regex]::Replace($envText, '(?m)^DAAP_DEV_PANEL_SECRET=.*(?:\r?\n|$)', '')
$random = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($random)
$rng.Dispose()
$secret = ([BitConverter]::ToString($random)).Replace('-', '').ToLowerInvariant()
$envText = $envText.TrimEnd() + "`r`nDAAP_DEV_PANEL_PASSWORD=123456`r`nDAAP_DEV_PANEL_SECRET=$secret`r`n"
[IO.File]::WriteAllText($envPath, $envText, [Text.UTF8Encoding]::new($false))

$devHelper = @'
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

const COOKIE = 'daap_dev_panel';
export function devPanelEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.DAAP_DEV_PANEL_PASSWORD === '123456'
    && Boolean(process.env.DAAP_DEV_PANEL_SECRET);
}
export function createDevPanelToken(): string {
  const secret = process.env.DAAP_DEV_PANEL_SECRET;
  if (!secret) throw new Error('DAAP_DEV_PANEL_SECRET is missing');
  return createHmac('sha256', secret).update('DAAP_LOCAL_TEST_PASSWORD_GATE_V1').digest('hex');
}
export async function hasDevPanelAccess(): Promise<boolean> {
  if (!devPanelEnabled()) return false;
  const supplied = (await cookies()).get(COOKIE)?.value ?? '';
  const expected = createDevPanelToken();
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export { COOKIE as DEV_PANEL_COOKIE };
'@

$loginRoute = @'
import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createDevPanelToken, devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';

export const runtime = 'nodejs';
export async function POST(request: NextRequest) {
  if (!devPanelEnabled()) return NextResponse.json({ error: 'Not available' }, { status: 404 });
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await request.json().catch(() => null);
  const supplied = typeof body?.password === 'string' ? body.password : '';
  const expected = process.env.DAAP_DEV_PANEL_PASSWORD ?? '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: 'رمز ورود نادرست است.' }, { status: 401 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEV_PANEL_COOKIE, createDevPanelToken(), {
    httpOnly: true, secure: false, sameSite: 'strict', path: '/', maxAge: 8 * 60 * 60,
  });
  return response;
}
'@

$logoutRoute = @'
import { NextRequest, NextResponse } from 'next/server';
import { devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export async function DELETE(_request: NextRequest) {
  if (!devPanelEnabled()) return NextResponse.json({ error: 'Not available' }, { status: 404 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEV_PANEL_COOKIE, '', { httpOnly: true, secure: false, sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}
'@

$accessComponent = @'
'use client';
import { useState, type FormEvent } from 'react';

export default function DevPanelAccess({ panel }: { panel: 'account' | 'admin' }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/dev-panel-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ورود انجام نشد.');
      window.location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'خطا در ورود'); }
    finally { setBusy(false); }
  }
  return <main dir="rtl" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20, background: 'linear-gradient(145deg,#071a35,#153d65)' }}>
    <form onSubmit={submit} style={{ width: 'min(100%,390px)', padding: 30, borderRadius: 22, background: '#fff', boxShadow: '0 24px 70px #0005', display: 'grid', gap: 16 }}>
      <img src="/daap-logo.png" alt="DAAP" style={{ width: 76, height: 76, objectFit: 'contain', justifySelf: 'center' }}/>
      <small style={{ textAlign: 'center', color: '#b18432', fontWeight: 700 }}>DAAP · LOCAL TEST</small>
      <h1 style={{ textAlign: 'center', color: '#172b45', margin: 0, fontSize: 22 }}>{panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}</h1>
      <p style={{ textAlign: 'center', color: '#68788b', margin: 0, fontSize: 13 }}>این رمز فقط در محیط توسعه محلی فعال است.</p>
      <input aria-label="رمز ورود" type="password" inputMode="numeric" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} placeholder="رمز ورود" maxLength={32} required style={{ border: '1px solid #d8e0e9', borderRadius: 10, padding: 13, fontSize: 17, textAlign: 'center' }}/>
      {error && <p role="alert" style={{ color: '#b42318', margin: 0, textAlign: 'center' }}>{error}</p>}
      <button disabled={busy || !password} style={{ border: 0, borderRadius: 10, padding: 13, background: '#d6a64c', color: '#172b45', fontWeight: 800, cursor: 'pointer' }}>{busy ? 'در حال ورود...' : 'ورود'}</button>
      <a href="/" style={{ textAlign: 'center', color: '#42658b', fontSize: 13 }}>بازگشت به دفترها</a>
    </form>
  </main>;
}
'@

$previewComponent = @'
'use client';
import { useState } from 'react';

export default function DevPanelPreview({ panel }: { panel: 'account' | 'admin' }) {
  const admin = panel === 'admin';
  const items = admin
    ? [['کاربران','مدیریت حساب‌ها و وضعیت دسترسی'],['سازمان‌ها','اعضا و فضای کاری سازمانی'],['اشتراک‌ها','طرح‌ها، تمدید و وضعیت اشتراک'],['پرداخت‌ها','تراکنش‌ها و وضعیت پرداخت'],['دستگاه‌ها','نشست‌ها و دستگاه‌های متصل'],['گزارش امنیتی','رویدادها و سوابق مدیریتی'],['تنظیمات','پیکربندی عمومی برنامه']]
    : [['مشخصات کاربری','اطلاعات حساب و امنیت'],['دفترهای من','دفترهای ذخیره‌شده روی دستگاه'],['دستگاه‌ها','دستگاه‌های متصل به فضای ابری'],['همگام‌سازی','وضعیت نسخه پشتیبان رمزگذاری‌شده'],['اشتراک من','طرح و تاریخ اعتبار'],['فضای ذخیره‌سازی','وضعیت فضای محلی و ابری']];
  const [busy, setBusy] = useState(false);
  async function logout() { setBusy(true); await fetch('/api/dev-panel-logout', { method: 'DELETE' }); window.location.reload(); }
  return <main dir="rtl" style={{ minHeight: '100vh', padding: 24, background: '#f2f5f9', color: '#172b45', fontFamily: 'Tahoma,Arial,sans-serif' }}>
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', padding: '10px 0 22px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><img src="/daap-logo.png" alt="DAAP" style={{ width: 54, height: 54, objectFit: 'contain' }}/><div><small style={{ color: '#a77a29', fontWeight: 700 }}>DAAP · LOCAL TEST</small><h1 style={{ margin: '5px 0', fontSize: 23 }}>{admin ? 'پنل مدیریت' : 'پنل کاربری'}</h1></div></div>
        <button onClick={() => void logout()} disabled={busy} style={{ border: '1px solid #d5dde7', borderRadius: 9, background: '#fff', padding: '10px 16px', cursor: 'pointer' }}>{busy ? '...' : 'خروج'}</button>
      </header>
      <section style={{ borderRadius: 14, padding: 16, background: '#fff6df', border: '1px solid #ecd59e', marginBottom: 20, color: '#76541e', fontSize: 13, lineHeight: 2 }}><b>محیط آزمایشی محلی</b> — این صفحه فقط برای آزمایش ورود و چیدمان پنل است؛ داده‌ها نمونه‌اند و عملیات پایگاه داده/ابری انجام نمی‌شود.</section>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 14 }}>
        {items.map(([title, detail]) => <article key={title} style={{ background: '#fff', border: '1px solid #e1e7ef', borderRadius: 14, padding: 20, boxShadow: '0 5px 18px #18395d0b' }}><h2 style={{ fontSize: 16, margin: '0 0 10px' }}>{title}</h2><p style={{ color: '#738196', fontSize: 12, lineHeight: 1.9, margin: 0 }}>{detail}</p><small style={{ display: 'inline-block', marginTop: 14, color: '#9a742e' }}>آماده اتصال به سرویس اصلی</small></article>)}
      </section>
      <footer style={{ marginTop: 22, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', color: '#8290a0', fontSize: 11 }}><span>دفترهای محلی مستقل و رمزگذاری‌شده باقی می‌مانند.</span><a href="/" style={{ color: '#42658b' }}>بازگشت به برنامه</a></footer>
    </div>
  </main>;
}
'@

# Preserve the normal production pages; only local development uses this password preview.
$account = $account -replace 'export\s+default\s+function\s+AccountPage\s*\(', 'function ProductionAccountPage('
$account += @'

// DAAP_LOCAL_TEST_PASSWORD_GATE
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AccountPage() {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="account" /> : <DevPanelAccess panel="account" />;
  return <ProductionAccountPage />;
}
'@
$admin = $admin -replace 'export\s+default\s+async\s+function\s+AdminPage\s*\(', 'async function ProductionAdminPage('
$admin += @'

// DAAP_LOCAL_TEST_PASSWORD_GATE
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AdminPage() {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="admin" /> : <DevPanelAccess panel="admin" />;
  return <ProductionAdminPage />;
}
'@

$files = @{
  'lib/server/dev-panel.ts' = $devHelper
  'app/api/dev-panel-login/route.ts' = $loginRoute
  'app/api/dev-panel-logout/route.ts' = $logoutRoute
  'components/DevPanelAccess.tsx' = $accessComponent
  'components/DevPanelPreview.tsx' = $previewComponent
  $accountPath = $account
  $adminPath = $admin
}
foreach ($entry in $files.GetEnumerator()) {
  $parent = Split-Path $entry.Key
  if ($parent -and !(Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  [IO.File]::WriteAllText($entry.Key, [string]$entry.Value, [Text.UTF8Encoding]::new($false))
}
Write-Host 'LOCAL_TEST_PASSWORD_INSTALLED=true'
Write-Host 'PASSWORD=123456 (development only; never enabled in production)'
Write-Host "BACKUP=$backup"
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED' }
Write-Host 'ALL_CHECKS_PASSED=true'
