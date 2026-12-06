$ErrorActionPreference = 'Stop'
$required = @('app/account/page.tsx','app/admin/page.tsx','lib/server/db.ts')
foreach ($p in $required) { if (!(Test-Path $p)) { throw "Missing project file: $p" } }
foreach ($p in @('app/account/layout.tsx','app/admin/layout.tsx')) {
  if (Test-Path $p) {
    $existing = [IO.File]::ReadAllText((Resolve-Path $p))
    if ($existing -notmatch 'DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1') { throw "Existing layout needs manual merge: $p. No files changed." }
  }
}
if ((Test-Path 'lib/server/dev-panel.ts') -and !([IO.File]::ReadAllText((Resolve-Path 'lib/server/dev-panel.ts')).Contains('DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1'))) { throw 'Existing dev-panel helper found; no files changed.' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = "DAAP-local-password-backup-$stamp"
New-Item -ItemType Directory -Path $backup | Out-Null
foreach ($p in @('app/account/page.tsx','app/admin/page.tsx','app/account/layout.tsx','app/admin/layout.tsx','lib/server/dev-panel.ts','components/DevPanelAccess.tsx','components/DevPanelPreview.tsx','app/api/dev-panel-login/route.ts','app/api/dev-panel-logout/route.ts','.env.local')) {
  if (Test-Path $p) {
    $dest = Join-Path $backup $p
    $parent = Split-Path $dest
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    Copy-Item $p $dest
  }
}

$envPath = '.env.local'
$envText = if (Test-Path $envPath) { [IO.File]::ReadAllText((Resolve-Path $envPath)) } else { '' }
$envText = [regex]::Replace($envText, '(?m)^DAAP_DEV_PANEL_PASSWORD=.*(?:\r?\n|$)', '')
$envText = [regex]::Replace($envText, '(?m)^DAAP_DEV_PANEL_SECRET=.*(?:\r?\n|$)', '')
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes); $rng.Dispose()
$secret = ([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
$envText = $envText.TrimEnd() + "`r`nDAAP_DEV_PANEL_PASSWORD=123456`r`nDAAP_DEV_PANEL_SECRET=$secret`r`n"
[IO.File]::WriteAllText($envPath, $envText, [Text.UTF8Encoding]::new($false))

$helper = @'
// DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
const COOKIE = 'daap_dev_panel';
export function devPanelEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.DAAP_DEV_PANEL_PASSWORD === '123456'
    && (process.env.DAAP_DEV_PANEL_SECRET?.length ?? 0) >= 32;
}
function token(): string {
  const secret = process.env.DAAP_DEV_PANEL_SECRET;
  if (!secret) throw new Error('Missing local panel secret');
  return createHmac('sha256', secret).update('DAAP_LOCAL_TEST_PASSWORD_LAYOUT_V1').digest('hex');
}
export async function hasDevPanelAccess(): Promise<boolean> {
  if (!devPanelEnabled()) return false;
  const supplied = (await cookies()).get(COOKIE)?.value ?? '';
  const expected = token();
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function createDevPanelToken(): string { return token(); }
export const DEV_PANEL_COOKIE = COOKIE;
'@

$access = @'
'use client';
import { useState, type FormEvent } from 'react';
export default function DevPanelAccess({ panel }: { panel: 'account' | 'admin' }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/dev-panel-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ورود انجام نشد.');
      window.location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'خطا در ورود'); }
    finally { setBusy(false); }
  }
  return <main dir="rtl" style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:20,background:'linear-gradient(145deg,#071a35,#153d65)',fontFamily:'Tahoma,Arial,sans-serif'}}>
    <form onSubmit={submit} style={{width:'min(100%,390px)',padding:28,borderRadius:20,background:'#fff',display:'grid',gap:15,boxShadow:'0 24px 70px #0005'}}>
      <img src="/daap-logo.png" alt="DAAP" style={{width:68,height:68,objectFit:'contain',justifySelf:'center'}} />
      <small style={{textAlign:'center',color:'#a77a29',fontWeight:700}}>DAAP · LOCAL TEST</small>
      <h1 style={{textAlign:'center',fontSize:21,color:'#172b45',margin:0}}>{panel === 'admin' ? 'ورود آزمایشی پنل مدیریت' : 'ورود آزمایشی پنل کاربری'}</h1>
      <p style={{textAlign:'center',fontSize:12,color:'#68788b',margin:0}}>رمز فقط در اجرای محلی فعال است.</p>
      <input type="password" inputMode="numeric" autoComplete="off" aria-label="رمز ورود" placeholder="رمز ورود" value={password} onChange={e=>setPassword(e.target.value)} required style={{padding:13,border:'1px solid #d8e0e9',borderRadius:10,textAlign:'center',fontSize:18}} />
      {error && <p role="alert" style={{color:'#b42318',margin:0,textAlign:'center'}}>{error}</p>}
      <button disabled={busy || !password} style={{padding:13,border:0,borderRadius:10,background:'#d6a64c',color:'#172b45',fontWeight:800}}>{busy ? 'در حال ورود...' : 'ورود'}</button>
      <a href="/" style={{textAlign:'center',color:'#42658b',fontSize:13}}>بازگشت به دفترها</a>
    </form>
  </main>;
}
'@

$login = @'
import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createDevPanelToken, devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export const runtime = 'nodejs';
export async function POST(request: NextRequest) {
  if (!devPanelEnabled()) return NextResponse.json({error:'Not available'}, {status:404});
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({error:'Forbidden'}, {status:403});
  const body = await request.json().catch(()=>null);
  const supplied = typeof body?.password === 'string' ? body.password : '';
  const expected = process.env.DAAP_DEV_PANEL_PASSWORD ?? '';
  const a=Buffer.from(supplied), b=Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a,b)) return NextResponse.json({error:'رمز ورود نادرست است.'},{status:401});
  const response=NextResponse.json({ok:true});
  response.cookies.set(DEV_PANEL_COOKIE,createDevPanelToken(),{httpOnly:true,secure:false,sameSite:'strict',path:'/',maxAge:4*60*60});
  return response;
}
'@

$logout = @'
import { NextResponse } from 'next/server';
import { devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export async function DELETE() {
  if (!devPanelEnabled()) return NextResponse.json({error:'Not available'},{status:404});
  const response=NextResponse.json({ok:true});
  response.cookies.set(DEV_PANEL_COOKIE,'',{httpOnly:true,secure:false,sameSite:'strict',path:'/',maxAge:0});
  return response;
}
'@

$preview = @'
'use client';
import { useState } from 'react';
export default function DevPanelPreview({ panel }: { panel: 'account' | 'admin' }) {
  const admin = panel === 'admin';
  const items = admin
    ? [['کاربران','حساب‌ها و وضعیت دسترسی'],['سازمان‌ها','فضاهای کاری و اعضا'],['اشتراک‌ها','طرح‌ها و اعتبار'],['پرداخت‌ها','تراکنش‌ها و وضعیت پرداخت'],['دستگاه‌ها','دستگاه‌های متصل'],['گزارش امنیتی','رویدادها و سوابق'],['تنظیمات','پیکربندی برنامه']]
    : [['مشخصات کاربری','اطلاعات حساب و امنیت'],['دفترهای من','دفترهای ذخیره‌شده روی دستگاه'],['دستگاه‌ها','دستگاه‌های متصل'],['همگام‌سازی','وضعیت پشتیبان رمزگذاری‌شده'],['اشتراک من','طرح و اعتبار'],['فضای ذخیره‌سازی','وضعیت فضای محلی و ابری']];
  const [busy, setBusy] = useState(false);
  async function logout() { setBusy(true); await fetch('/api/dev-panel-logout',{method:'DELETE'}); window.location.reload(); }
  return <main dir="rtl" style={{minHeight:'100vh',padding:24,background:'#f2f5f9',color:'#172b45',fontFamily:'Tahoma,Arial,sans-serif'}}>
    <div style={{maxWidth:1100,margin:'0 auto'}}>
      <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,flexWrap:'wrap',padding:'10px 0 22px'}}>
        <div style={{display:'flex',alignItems:'center',gap:12}}><img src="/daap-logo.png" alt="DAAP" style={{width:54,height:54,objectFit:'contain'}}/><div><small style={{color:'#a77a29',fontWeight:700}}>DAAP · LOCAL TEST</small><h1 style={{margin:'5px 0',fontSize:23}}>{admin?'پنل مدیریت':'پنل کاربری'}</h1></div></div>
        <button onClick={()=>void logout()} disabled={busy} style={{border:'1px solid #d5dde7',borderRadius:9,background:'#fff',padding:'10px 16px',cursor:'pointer'}}>{busy?'...':'خروج'}</button>
      </header>
      <section style={{borderRadius:14,padding:16,background:'#fff6df',border:'1px solid #ecd59e',marginBottom:20,color:'#76541e',fontSize:13,lineHeight:2}}><b>پیش‌نمایش محلی</b> — این صفحه برای آزمایش ورود و ظاهر پنل است؛ تا اتصال PostgreSQL، داده‌ها و عملیات واقعی فعال نیستند.</section>
      <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:14}}>{items.map(([title,detail])=><article key={title} style={{background:'#fff',border:'1px solid #e1e7ef',borderRadius:14,padding:20,boxShadow:'0 5px 18px #18395d0b'}}><h2 style={{fontSize:16,margin:'0 0 10px'}}>{title}</h2><p style={{color:'#738196',fontSize:12,lineHeight:1.9,margin:0}}>{detail}</p><small style={{display:'inline-block',marginTop:14,color:'#9a742e'}}>در انتظار اتصال به سرویس</small></article>)}</section>
      <footer style={{marginTop:22,display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap',color:'#8290a0',fontSize:11}}><span>دفترهای محلی و رمزگذاری‌شده مستقل باقی می‌مانند.</span><a href="/" style={{color:'#42658b'}}>بازگشت به دفترها</a></footer>
    </div>
  </main>;
}
'@

$accountLayout = @'
import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AccountLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="account" /> : <DevPanelAccess panel="account" />;
  return children;
}
'@
$adminLayout = @'
import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export default async function AdminLayout({children}:{children:ReactNode}) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="admin" /> : <DevPanelAccess panel="admin" />;
  return children;
}
'@

$files = @{
  'lib/server/dev-panel.ts' = $helper
  'components/DevPanelAccess.tsx' = $access
  'components/DevPanelPreview.tsx' = $preview
  'app/api/dev-panel-login/route.ts' = $login
  'app/api/dev-panel-logout/route.ts' = $logout
  'app/account/layout.tsx' = $accountLayout
  'app/admin/layout.tsx' = $adminLayout
}
foreach ($entry in $files.GetEnumerator()) {
  $parent = Split-Path $entry.Key
  if ($parent -and !(Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
  [IO.File]::WriteAllText($entry.Key,[string]$entry.Value,[Text.UTF8Encoding]::new($false))
}
Write-Host 'LOCAL_PANEL_PASSWORD_ENABLED=true'
Write-Host 'PASSWORD=123456 (development only; production disabled)'
Write-Host "BACKUP=$backup"
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED' }
Write-Host 'ALL_CHECKS_PASSED=true'
