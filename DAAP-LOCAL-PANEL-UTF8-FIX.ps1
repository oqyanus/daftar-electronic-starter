$ErrorActionPreference = 'Stop'
$files = @('app\api\dev-panel-login\route.ts', 'components\DevPanelPreview.tsx')
foreach ($file in $files) { if (!(Test-Path $file)) { throw "Missing file: $file" } }
$cp = [Text.Encoding]::GetEncoding(1252)
$utf8Strict = New-Object System.Text.UTF8Encoding($false, $true)
$pattern = '[\u0080-\u00FF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018\u2019\u201A\u201C\u201D\u201E\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]+'
$updated = @{}
foreach ($file in $files) {
    $source = [IO.File]::ReadAllText((Resolve-Path $file), [Text.Encoding]::UTF8)
    $before = [regex]::Matches($source, '[\u0600-\u06FF]').Count
    $fixed = [regex]::Replace($source, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{
        param($m)
        try {
            $bytes = $cp.GetBytes($m.Value)
            $candidate = $utf8Strict.GetString($bytes)
            $arabic = [regex]::Matches($candidate, '[\u0600-\u06FF]').Count
            if ($arabic -gt 0 -and $arabic -gt ([regex]::Matches($m.Value, '[\u0600-\u06FF]').Count)) { return $candidate }
        } catch { }
        return $m.Value
    })
    $after = [regex]::Matches($fixed, '[\u0600-\u06FF]').Count
    if ($after -le $before) { throw "UTF-8 repair check failed for $file; no files changed" }
    $updated[$file] = $fixed
}
$route = $updated['app\api\dev-panel-login\route.ts']
$old = 'const supplied = typeof body?.password === ''string'' ? body.password : '''';'
$new = @'
const rawPassword = typeof body?.password === 'string' ? body.password : '';
  const normalizeDigits = (value: string) => value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .trim();
  const supplied = normalizeDigits(rawPassword);
'@.TrimEnd()
if (!$route.Contains($old)) { throw 'Login route structure mismatch; no files changed' }
$route = $route.Replace($old, $new)
$route = $route.Replace("const expected = process.env.DAAP_DEV_PANEL_PASSWORD ?? '';", "const expected = normalizeDigits(process.env.DAAP_DEV_PANEL_PASSWORD ?? '');")
$updated['app\api\dev-panel-login\route.ts'] = $route
$backup = 'DAAP-local-panel-encoding-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Path $backup | Out-Null
foreach ($file in $files) { Copy-Item $file -Destination $backup }
foreach ($file in $files) { [IO.File]::WriteAllText((Join-Path (Get-Location) $file), $updated[$file], (New-Object System.Text.UTF8Encoding($false))) }
Write-Host 'PERSIAN_TEXT_UTF8_REPAIRED=true'
Write-Host 'LOCAL_PASSWORD_DIGIT_NORMALIZATION=true'
Write-Host "BACKUP=$backup"
npm run typecheck
if ($LASTEXITCODE -ne 0) { throw 'TYPECHECK_FAILED' }
npm run test
if ($LASTEXITCODE -ne 0) { throw 'TEST_FAILED' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'BUILD_FAILED' }
Write-Host 'ALL_CHECKS_PASSED=true'
