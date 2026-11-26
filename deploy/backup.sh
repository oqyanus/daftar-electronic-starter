#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/compose.yml"
ENV_FILE="${DAAP_ENV_FILE:-$ROOT_DIR/deploy/env.production}"
BACKUP_CONFIG="${DAAP_BACKUP_CONFIG:-$ROOT_DIR/deploy/backup.env}"

fail() {
  printf 'DAAP backup error: %s\n' "$*" >&2
  exit 1
}

[[ -f "$ENV_FILE" ]] || fail "production env file not found: $ENV_FILE"
[[ -f "$BACKUP_CONFIG" ]] || fail "backup config not found: $BACKUP_CONFIG (copy deploy/backup.env.example)"

# This is a locally administered, permission-restricted configuration file.
set -a
# shellcheck disable=SC1090
. "$BACKUP_CONFIG"
set +a

: "${DAAP_BACKUP_AGE_RECIPIENT:?Set DAAP_BACKUP_AGE_RECIPIENT in deploy/backup.env}"
[[ "$DAAP_BACKUP_AGE_RECIPIENT" == age1* ]] || fail "DAAP_BACKUP_AGE_RECIPIENT must be an age1 public recipient"

DAAP_BACKUP_KEEP_DAYS="${DAAP_BACKUP_KEEP_DAYS:-14}"
[[ "$DAAP_BACKUP_KEEP_DAYS" =~ ^[1-9][0-9]{0,2}$ ]] || fail "DAAP_BACKUP_KEEP_DAYS must be an integer from 1 to 999"

BACKUP_DIR="${DAAP_BACKUP_DIR:-/var/backups/daap}"

for command_name in docker age date find mktemp mv chmod head rm basename; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

if [[ -n "${DAAP_BACKUP_RCLONE_REMOTE:-}" ]]; then
  command -v rclone >/dev/null 2>&1 || fail "rclone is required when DAAP_BACKUP_RCLONE_REMOTE is configured"
  [[ "$DAAP_BACKUP_RCLONE_REMOTE" == *:* ]] || fail "DAAP_BACKUP_RCLONE_REMOTE must use rclone remote:path syntax"
fi

[[ ! -L "$BACKUP_DIR" ]] || fail "backup path must not be a symlink"
mkdir -p -- "$BACKUP_DIR"
[[ -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" ]] || fail "backup path must be a real directory, not a symlink"
chmod 700 "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="$BACKUP_DIR/daap-postgres-$timestamp.dump.age"
tmp_file="$(mktemp "$BACKUP_DIR/.daap-postgres-$timestamp.XXXXXX")"
cleanup() {
  [[ -z "${tmp_file:-}" ]] || rm -f -- "$tmp_file"
}
trap cleanup EXIT

# The plaintext database dump is streamed directly into age and is never written to disk.
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db \
  sh -c 'pg_dump --format=custom --no-owner --no-acl --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' \
  | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp_file"

[[ -s "$tmp_file" ]] || fail "encrypted backup is empty"
[[ "$(head -n 1 "$tmp_file")" == "age-encryption.org/v1" ]] || fail "backup does not have a valid age envelope"

mv -- "$tmp_file" "$backup_file"
tmp_file=""
chmod 600 "$backup_file"

# Retention is limited to this script's own encrypted backup filename pattern.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'daap-postgres-*.dump.age' \
  -mtime "+$DAAP_BACKUP_KEEP_DAYS" -delete

printf 'Encrypted DAAP database backup created: %s\n' "$backup_file"

# Optional off-site replication. The file is already age-encrypted before it leaves this VPS.
if [[ -n "${DAAP_BACKUP_RCLONE_REMOTE:-}" ]]; then
  remote_file="${DAAP_BACKUP_RCLONE_REMOTE%/}/$(basename -- "$backup_file")"
  if ! rclone copyto --immutable "$backup_file" "$remote_file"; then
    fail "local encrypted backup exists, but off-site upload failed: $remote_file"
  fi
  if ! rclone check "$backup_file" "$remote_file" --one-way; then
    fail "off-site encrypted backup verification failed: $remote_file"
  fi
  printf 'Off-site encrypted backup verified: %s\n' "$remote_file"
fi
