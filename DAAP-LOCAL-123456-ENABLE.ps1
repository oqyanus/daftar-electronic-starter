$ErrorActionPreference = 'Stop'
$required = @('lib/server/dev-panel.ts','components/DevPanelAccess.tsx','components/DevPanelPreview.tsx','app/api/dev-panel-login/route.ts','app/account/layout.tsx')
foreach ($p in $required) { if (!(Test-Path $p)) { throw "Missing required file: $p. No changes made." } }
$adminLayout = 'app/admin/layout.tsx'
if (Test-Path $adminLayout) {
  $existing = Get-Content $adminLayout -Raw
  if ($existing -notmatch 'devPanelEnabled' -or $existing -notmatch 'DevPanelPreview' -or $existing -notmatch 'DevPanelAccess') { throw 'Admin layout already exists and needs a merge. No changes made.' }
}
$backup = 'DAAP-local-login-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup | Out-Null
if (Test-Path '.env.local') { Copy-Item '.env.local' (Join-Path $backup '.env.local') }
if (Test-Path $adminLayout) { Copy-Item $adminLayout (Join-Path $backup 'admin-layout.tsx') }
$envPath = '.env.local'
$lines = @()
if (Test-Path $envPath) { $lines = @(Get-Content $envPath) }
$lines = @($lines | Where-Object { $_ -notmatch '^\s*DAAP_DEV_PANEL_PASSWORD\s*=' -and $_ -notmatch '^\s*DAAP_DEV_PANEL_SECRET\s*=' })
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$secret = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
$lines += 'DAAP_DEV_PANEL_PASSWORD=123456'
$lines += "DAAP_DEV_PANEL_SECRET=$secret"
[IO.File]::WriteAllLines((Join-Path (Get-Location) $envPath), $lines, [Text.UTF8Encoding]::new($false))
if (!(Test-Path $adminLayout)) {
  New-Item -ItemType Directory -Force (Split-Path $adminLayout) | Out-Null
  $layout = @(
    "import type { ReactNode } from 'react';",
    "import { devPanelEnabled, hasDevPanelAccess } from '@/lib/server/dev-panel';",
    "import DevPanelAccess from '@/components/DevPanelAccess';",
    "import DevPanelPreview from '@/components/DevPanelPreview';",
    "export const dynamic = 'force-dynamic';",
    'export default async function AdminLayout({ children }: { children: ReactNode }) {',
    "  if (devPanelEnabled()) return (await hasDevPanelAccess()) ? <DevPanelPreview panel={'admin'} /> : <DevPanelAccess panel={'admin'} />;",
    '  return children;',
    '}'
  )
  [IO.File]::WriteAllLines((Join-Path (Get-Location) $adminLayout), $layout, [Text.UTF8Encoding]::new($false))
}
Write-Host 'LOCAL_PANEL_LOGIN_ENABLED=true'
Write-Host 'PASSWORD=123456 (local development only)'
Write-Host "BACKUP=$backup"
Write-Host 'Run npm run dev, then open /account or /admin.'
