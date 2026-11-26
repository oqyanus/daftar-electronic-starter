#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/compose.yml"
ENV_FILE="${DAAP_ENV_FILE:-$ROOT_DIR/deploy/env.production}"
BACKUP_CONFIG="${DAAP_BACKUP_CONFIG:-$ROOT_DIR/deploy/backup.env}"

fail() {
  printf 'DAAP restore error: %s\n' "$*" >&2
  exit 1
}

[[ "$#" -eq 1 ]] || fail "usage: DAAP_BACKUP_AGE_IDENTITY=/path/to/identity DAAP_RESTORE_CONFIRM=OVERWRITE_DAAP_DATABASE bash deploy/restore.sh /path/to/backup.dump.age"
ARCHIVE_FILE="$1"
[[ -f "$ARCHIVE_FILE" ]] || fail "encrypted backup file not found: $ARCHIVE_FILE"
[[ -f "$ENV_FILE" ]] || fail "production env file not found: $ENV_FILE"
[[ -f "$BACKUP_CONFIG" ]] || fail "backup config not found: $BACKUP_CONFIG"

: "${DAAP_BACKUP_AGE_IDENTITY:?Set DAAP_BACKUP_AGE_IDENTITY to the protected age identity file}"
[[ -f "$DAAP_BACKUP_AGE_IDENTITY" ]] || fail "age identity file not found"
[[ "${DAAP_RESTORE_CONFIRM:-}" == "OVERWRITE_DAAP_DATABASE" ]] || fail "restore is destructive; set DAAP_RESTORE_CONFIRM=OVERWRITE_DAAP_DATABASE to continue"

for command_name in docker age; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

set -a
# shellcheck disable=SC1090
. "$BACKUP_CONFIG"
set +a
: "${DAAP_BACKUP_AGE_RECIPIENT:?Set DAAP_BACKUP_AGE_RECIPIENT in deploy/backup.env}"

compose() {
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
}

# Preserve the current database before any destructive restore operation.
bash "$ROOT_DIR/deploy/backup.sh"

app_stopped=0
restart_app() {
  if [[ "$app_stopped" -eq 1 ]]; then
    compose start app >/dev/null || printf 'Warning: app could not be restarted automatically. Run docker compose start app.\n' >&2
    app_stopped=0
  fi
}
trap restart_app EXIT

compose stop app
app_stopped=1

# Decryption is streamed to pg_restore; no plaintext dump is written to disk.
age --decrypt --identity "$DAAP_BACKUP_AGE_IDENTITY" "$ARCHIVE_FILE" \
  | compose exec -T db sh -c 'pg_restore --clean --if-exists --exit-on-error --single-transaction --no-owner --no-acl --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"'

compose start app
app_stopped=0
trap - EXIT

printf 'DAAP database restore completed from: %s\n' "$ARCHIVE_FILE"
