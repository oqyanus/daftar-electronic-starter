$ErrorActionPreference = 'Stop'

$projectRoot = (Get-Location).Path
$relativePath = 'components\NotebookApp.tsx'
$filePath = Join-Path $projectRoot $relativePath

if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
    throw "فایل پیدا نشد: $filePath`nاین اسکریپت را از ریشه پروژه اجرا کنید."
}

$source = [System.IO.File]::ReadAllText($filePath, [System.Text.Encoding]::UTF8)
$pattern = '(?m)^  const refresh = useCallback\(async \(\) => \{\r?\n    const items = await listNotebooks\(\);\r?\n    setNotebooks\(items\);\r?\n    setReady\(true\);\r?\n  \}, \[\]\);'

$matchList = [regex]::Matches($source, $pattern)
if ($matchList.Count -ne 1) {
    throw "PATCH_STOPPED: الگوی تابع refresh دقیقاً یک‌بار پیدا نشد (تعداد: $($matchList.Count)). هیچ فایلی تغییر نکرد."
}

$replacement = @'
  const refresh = useCallback(async () => {
    let timeoutId: number | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error('مهلت دسترسی به حافظه محلی تمام شد')),
          10000
        );
      });
      const items = await Promise.race([listNotebooks(), timeout]);
      setNotebooks(items);
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setReady(true);
    }
  }, []);
'@
$replacement = $replacement.TrimEnd([char[]]@([char]13, [char]10))

$backupPath = "$filePath.backup-ready-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $filePath -Destination $backupPath
$updated = [regex]::Replace($source, $pattern, $replacement, 1)
[System.IO.File]::WriteAllText($filePath, $updated, [System.Text.UTF8Encoding]::new($false))

Write-Host 'PATCH_APPLIED=true' -ForegroundColor Green
Write-Host "BACKUP=$backupPath"
Write-Host 'TYPECHECK_STARTING...'
& npm run typecheck
if ($LASTEXITCODE -ne 0) {
    throw "TypeScript typecheck failed with exit code $LASTEXITCODE. Backup: $backupPath"
}
Write-Host 'TYPECHECK_PASSED=true' -ForegroundColor Green
