$ErrorActionPreference = 'Stop'
$sourcePath = Join-Path $PSScriptRoot 'components\NotebookApp.tsx'

if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
    Write-Host 'ERROR: components\NotebookApp.tsx was not found.' -ForegroundColor Red
    exit 10
}

$content = [System.IO.File]::ReadAllText($sourcePath, [System.Text.Encoding]::UTF8)
$oldLine = 'let timeoutId: ReturnType<typeof window.setTimeout> | undefined;'
$newLine = 'let timeoutId: number | undefined;'
$count = ([regex]::Matches($content, [regex]::Escape($oldLine))).Count

if ($count -eq 0) {
    if ($content.Contains($newLine)) {
        Write-Host 'The timeout type is already corrected. Running TypeScript check.'
    } else {
        Write-Host 'ERROR: The expected timeout declaration was not found. No files changed.' -ForegroundColor Red
        exit 11
    }
} elseif ($count -ne 1) {
    Write-Host 'ERROR: The timeout declaration appears more than once. No files changed.' -ForegroundColor Red
    exit 12
} else {
    $backupPath = $sourcePath + '.backup-timeout-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Copy-Item -LiteralPath $sourcePath -Destination $backupPath
    $updated = $content.Replace($oldLine, $newLine)
    [System.IO.File]::WriteAllText($sourcePath, $updated, [System.Text.UTF8Encoding]::new($false))
    Write-Host ('Backup created: ' + $backupPath)
}

Write-Host 'Running npm.cmd run typecheck...'
$npm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
if (-not $npm) {
    Write-Host 'ERROR: npm.cmd was not found on PATH. No TypeScript result is available.' -ForegroundColor Red
    if ($backupPath -and (Test-Path -LiteralPath $backupPath)) {
        Copy-Item -LiteralPath $backupPath -Destination $sourcePath -Force
        Write-Host 'Original source restored.'
    }
    exit 13
}

& $npm.Source run typecheck
$checkExit = $LASTEXITCODE
if ($checkExit -ne 0) {
    if ($backupPath -and (Test-Path -LiteralPath $backupPath)) {
        Copy-Item -LiteralPath $backupPath -Destination $sourcePath -Force
        Write-Host 'TypeScript check failed. Original source restored.' -ForegroundColor Yellow
    }
    exit $checkExit
}

Write-Host 'TYPECHECK PASSED' -ForegroundColor Green
exit 0
