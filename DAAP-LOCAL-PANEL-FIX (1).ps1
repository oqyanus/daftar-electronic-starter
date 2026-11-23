$ErrorActionPreference = 'Stop'
$required = @(
  'lib/server/dev-panel.ts',
  'components/DevPanelAccess.tsx',
  'app/account/layout.tsx',
  'app/api/dev-panel-login/route.ts'
)
foreach ($p in $required) { if (!(Test-Path $p)) { throw "Missing file: $p. No changes made." } }
$adminLayout = 'app/admin/layout.tsx'
if (Test-Path $adminLayout) {
  $layoutText = [IO.File]::ReadAllText((Join-Path (Get-Location) $adminLayout))
  if ($layoutText -notmatch 'DevPanelPreview' -or $layoutText -notmatch 'DevPanelAccess' -or $layoutText -notmatch 'devPanelEnabled') {
    throw 'Admin layout exists but is not wired to local access. No changes made.'
  }
} else {
  New-Item -ItemType Directory -Force 'app/admin' | Out-Null
}
$backup = 'DAAP-local-panel-fix-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup | Out-Null
Copy-Item 'components/DevPanelAccess.tsx' (Join-Path $backup 'DevPanelAccess.tsx')
if (Test-Path '.env.local') { Copy-Item '.env.local' (Join-Path $backup '.env.local') }
if (Test-Path $adminLayout) { Copy-Item $adminLayout (Join-Path $backup 'admin-layout.tsx') }

$envFiles = @('.env.local')
if (Test-Path '.env.development.local') { $envFiles += '.env.development.local' }
$existingLines = @()
foreach ($file in $envFiles) {
  if (Test-Path $file) { $existingLines += @(Get-Content -LiteralPath $file -Encoding UTF8) }
}
$secretLine = $existingLines | Where-Object { $_ -match '^\s*DAAP_DEV_PANEL_SECRET\s*=' } | Select-Object -First 1
$secret = ''
if ($secretLine) { $secret = ($secretLine -split '=', 2)[1].Trim() }
if ($secret.Length -lt 32) {
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  $secret = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
}
foreach ($file in $envFiles) {
  if (Test-Path $file) { Copy-Item $file (Join-Path $backup ((Split-Path $file -Leaf) + '.before')) }
  $lines = @()
  if (Test-Path $file) { $lines = @(Get-Content -LiteralPath $file -Encoding UTF8) }
  $lines = @($lines | Where-Object { $_ -notmatch '^\s*DAAP_DEV_PANEL_PASSWORD\s*=' -and $_ -notmatch '^\s*DAAP_DEV_PANEL_SECRET\s*=' })
  $lines += 'DAAP_DEV_PANEL_PASSWORD=123456'
  $lines += "DAAP_DEV_PANEL_SECRET=$secret"
  [IO.File]::WriteAllLines((Join-Path (Get-Location) $file), $lines, [Text.UTF8Encoding]::new($false))
}

$component = @'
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
'@
[IO.File]::WriteAllText((Join-Path (Get-Location) 'components/DevPanelAccess.tsx'), $component, [Text.UTF8Encoding]::new($false))

if (!(Test-Path $adminLayout)) {
  $layout = @'
import type { ReactNode } from 'react';
import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';
import DevPanelAccess from '@/components/DevPanelAccess';
import DevPanelPreview from '@/components/DevPanelPreview';
export const dynamic = 'force-dynamic';
export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel="admin" /> : <DevPanelAccess panel="admin" />;
  return children;
}
'@
  [IO.File]::WriteAllText((Join-Path (Get-Location) $adminLayout), $layout, [Text.UTF8Encoding]::new($false))
}

Write-Host 'LOCAL_LOGIN_CONFIGURED=true'
Write-Host 'PASSWORD=123456'
Write-Host 'PERSIAN_LOGIN_TEXT_FIXED=true'
Write-Host "BACKUP=$backup"
Write-Host 'IMPORTANT: Stop the old server with Ctrl+C, then run npm run dev.'
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED' }
Write-Host 'ALL_CHECKS_PASSED=true'
