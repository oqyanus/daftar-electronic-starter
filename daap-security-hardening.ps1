# DAAP security hardening - controlled one-run script
# Run from: G:\DAAP\daftar-electronic-starter
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$root = (Get-Location).Path
$expectedRoot = 'G:\DAAP\daftar-electronic-starter'
if (-not (Test-Path -LiteralPath (Join-Path $root 'package.json'))) {
    throw 'package.json not found. Run this script from the DAAP project root.'
}
if ((Split-Path -Leaf $root) -ne 'daftar-electronic-starter') {
    throw 'Wrong directory. Run from G:\DAAP\daftar-electronic-starter.'
}

$targets = @(
    'lib\server\auth.ts',
    'lib\server\authorization.ts',
    'app\admin\page.tsx',
    'scripts\promote-admin.mjs'
)
foreach ($file in $targets) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $file))) {
        throw "Required file missing: $file. No changes made."
    }
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Read-Utf8([string]$relativePath) {
    return [System.IO.File]::ReadAllText((Join-Path $root $relativePath), [System.Text.Encoding]::UTF8)
}
function Write-Utf8([string]$relativePath, [string]$content) {
    [System.IO.File]::WriteAllText((Join-Path $root $relativePath), $content, $utf8NoBom)
}

# Preflight all exact transformations before touching any file.
$auth = Read-Utf8 'lib\server\auth.ts'
$oldSynthetic = @'
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        role: 'user',
        banned: false,
        banReason: null,
        banExpires: null,
        ...additionalFields,
        id,
      }),
'@
$newSynthetic = @'
      customSyntheticUser: ({ coreFields, additionalFields, id }) => ({
        ...coreFields,
        ...additionalFields,
        role: 'user',
        banned: false,
        banReason: null,
        banExpires: null,
        id,
      }),
'@
if (-not $auth.Contains($oldSynthetic)) {
    throw 'Preflight failed: customSyntheticUser block differs from the reviewed version. No changes made.'
}

$adminPage = Read-Utf8 'app\admin\page.tsx'
$oldAdminImport = "import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';"
$newAdminImport = "import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';`r`nimport { isCurrentUserAdmin } from '@/lib/server/authorization';"
if (-not $adminPage.Contains($oldAdminImport)) {
    throw 'Preflight failed: admin page import differs from the reviewed version. No changes made.'
}
$oldRoleBlock = @'
  const roles = String((current.user as unknown as { role?: string }).role || 'user').split(',').map((role) => role.trim());
  if (!roles.includes('admin')) {
'@
$newRoleBlock = @'
  if (!(await isCurrentUserAdmin())) {
'@
if (-not $adminPage.Contains($oldRoleBlock)) {
    throw 'Preflight failed: admin page role-check block differs from the reviewed version. No changes made.'
}

# Ensure the schema exports the user table used by the fresh database role check.
$schema = Read-Utf8 'lib\server\schema.ts'
if ($schema -notmatch 'export\s+(const|let)\s+user\b') {
    throw 'Preflight failed: could not confirm an exported user table in lib/server/schema.ts. No changes made.'
}

# All preflight checks passed. Create a complete, timestamped backup before edits.
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path (Split-Path $root -Parent) "DAAP-security-hardening-backup-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
foreach ($file in $targets) {
    $destination = Join-Path $backup $file
    New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $file) -Destination $destination
}
Write-Output "BACKUP_CREATED=$backup"

# 1) Ensure user-supplied additional fields can never override privileged defaults.
$auth = $auth.Replace($oldSynthetic, $newSynthetic)
Write-Utf8 'lib\server\auth.ts' $auth

# 2) Resolve the current role from PostgreSQL on each server-side authorization check,
# rather than trusting a potentially stale role embedded in a session cookie.
$authorization = @'
import { eq } from 'drizzle-orm';
import { headers } from 'next/headers';
import { getAuth } from './auth';
import { getDb } from './db';
import { user } from './schema';

export async function getCurrentCloudSession() {
  const auth = getAuth();
  return auth.api.getSession({ headers: await headers() });
}

export async function isCurrentUserAdmin(): Promise<boolean> {
  const current = await getCurrentCloudSession();
  if (!current?.user?.id) return false;

  const rows = await getDb()
    .select({ role: user.role, banned: user.banned })
    .from(user)
    .where(eq(user.id, current.user.id))
    .limit(1);

  const account = rows[0];
  if (!account || account.banned) return false;

  const roles = String(account.role || 'user')
    .split(',')
    .map((role) => role.trim());

  return roles.includes('admin');
}
'@
Write-Utf8 'lib\server\authorization.ts' $authorization

# 3) Use the shared, fresh-database authorization check for the admin page.
$adminPage = $adminPage.Replace($oldAdminImport, $newAdminImport)
$adminPage = $adminPage.Replace($oldRoleBlock, $newRoleBlock)
Write-Utf8 'app\admin\page.tsx' $adminPage

# 4) Replace unrestricted promotion with a one-time, explicitly approved bootstrap.
#    The script requires a verified account, no existing admin, a transaction lock,
#    and an atomic audit-log insert. It never prints credentials.
$promote = @'
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: '.env.local' });

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Usage: npm run admin:promote -- admin@example.com');
  process.exit(1);
}

if (process.env.DAAP_ALLOW_ADMIN_BOOTSTRAP !== 'true') {
  console.error('Bootstrap blocked. Set DAAP_ALLOW_ADMIN_BOOTSTRAP=true locally for this one-time operation.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not configured in .env.local.');
  process.exit(1);
}

const ssl = (process.env.DATABASE_SSL || 'require').toLowerCase() === 'disable'
  ? false
  : { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' };

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl,
  max: 1,
  connectionTimeoutMillis: 10000,
});

const client = await pool.connect();
let transactionOpen = false;

try {
  await client.query('BEGIN');
  transactionOpen = true;

  // Serialize bootstrap attempts, including attempts from separate processes.
  await client.query("SELECT pg_advisory_xact_lock(hashtext('daap-admin-bootstrap-v1'))");

  const existingAdmin = await client.query(
    `SELECT id FROM "user"
     WHERE role = 'admin'
        OR role LIKE 'admin,%'
        OR role LIKE '%,admin,%'
        OR role LIKE '%,admin'
     LIMIT 1`,
  );
  if (existingAdmin.rowCount > 0) {
    throw new Error('ADMIN_ALREADY_EXISTS: bootstrap is one-time only.');
  }

  const target = await client.query(
    `SELECT id, email, email_verified, banned
     FROM "user"
     WHERE lower(email) = $1
     FOR UPDATE`,
    [email],
  );

  if (target.rowCount !== 1) {
    throw new Error('TARGET_ACCOUNT_NOT_FOUND_OR_NOT_UNIQUE');
  }
  if (target.rows[0].email_verified !== true) {
    throw new Error('TARGET_EMAIL_NOT_VERIFIED');
  }
  if (target.rows[0].banned === true) {
    throw new Error('TARGET_ACCOUNT_IS_BANNED');
  }

  const userId = target.rows[0].id;
  await client.query(
    `UPDATE "user" SET role = 'admin', updated_at = now() WHERE id = $1`,
    [userId],
  );

  await client.query(
    `INSERT INTO audit_logs
       (id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
     VALUES ($1, NULL, $2, $3, $4, $5::jsonb, now())`,
    [
      randomUUID(),
      'admin.bootstrap',
      'user',
      userId,
      JSON.stringify({ method: 'one_time_cli_bootstrap', email }),
    ],
  );

  await client.query('COMMIT');
  transactionOpen = false;
  console.log('Initial administrator successfully created. Disable DAAP_ALLOW_ADMIN_BOOTSTRAP immediately.');
} catch (error) {
  if (transactionOpen) {
    try { await client.query('ROLLBACK'); } catch { /* preserve original failure */ }
  }
  console.error('Administrator bootstrap failed:', error instanceof Error ? error.message : 'UNKNOWN_ERROR');
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
'@
Write-Utf8 'scripts\promote-admin.mjs' $promote

Write-Output 'SOURCE_CHANGES_APPLIED=true'
Write-Output 'RUNNING_TYPECHECK...'
& npm run typecheck
if ($LASTEXITCODE -ne 0) {
    Write-Output 'TYPECHECK_FAILED=true'
    Write-Output "Backup retained at: $backup"
    exit $LASTEXITCODE
}

Write-Output 'RUNNING_TESTS...'
& npm test
if ($LASTEXITCODE -ne 0) {
    Write-Output 'TESTS_FAILED=true'
    Write-Output "Backup retained at: $backup"
    exit $LASTEXITCODE
}

Write-Output 'RUNNING_BUILD...'
& npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Output 'BUILD_FAILED=true'
    Write-Output "Backup retained at: $backup"
    exit $LASTEXITCODE
}

Write-Output 'HARDENING_AND_VALIDATION_COMPLETED=true'
Write-Output "BACKUP_PATH=$backup"
Write-Output 'DATABASE_AND_MIGRATIONS_UNTOUCHED=true'
