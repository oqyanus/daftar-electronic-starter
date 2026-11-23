$ErrorActionPreference = 'Stop'

$filePath = Join-Path (Get-Location) 'components\NotebookApp.tsx'
if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
    throw 'NotebookApp.tsx was not found. Run this script from the DAAP project root.'
}

$source = [System.IO.File]::ReadAllText($filePath, [System.Text.Encoding]::UTF8)
$newline = if ($source.Contains("`r`n")) { "`r`n" } else { "`n" }
$sourceNormalized = $source -replace "`r`n", "`n"

$oldBlock = @'
  const refresh = useCallback(async () => {
    const items = await listNotebooks();
    setNotebooks(items);
    setReady(true);
  }, []);
'@

$newBlock = @'
  const refresh = useCallback(async () => {
    let timeoutId: ReturnType<typeof window.setTimeout> | undefined;
    try {
      const items = await Promise.race([
        listNotebooks(),
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error('Local database request timed out')),
            10000
          );
        }),
      ]);
      setNotebooks(items);
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      setReady(true);
    }
  }, []);
'@

$oldBlock = $oldBlock -replace "`r`n", "`n"
$newBlock = $newBlock -replace "`r`n", "`n"
$count = ([regex]::Matches($sourceNormalized, [regex]::Escape($oldBlock))).Count
if ($count -ne 1) {
    throw "Expected exactly one refresh block, found $count. No source changes were made."
}

$backupPath = "$filePath.backup-ready-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
Copy-Item -LiteralPath $filePath -Destination $backupPath
$updated = $sourceNormalized.Replace($oldBlock, $newBlock).Replace("`n", $newline)
[System.IO.File]::WriteAllText($filePath, $updated, [System.Text.UTF8Encoding]::new($false))

Write-Host 'PATCH_APPLIED=true'
Write-Host "BACKUP=$backupPath"
Write-Host 'Running TypeScript check...'
& npm run typecheck
$checkExit = $LASTEXITCODE
if ($checkExit -ne 0) {
    throw "TypeScript check failed with exit code $checkExit. The backup is available at $backupPath"
}
Write-Host 'TYPECHECK_PASSED=true'
