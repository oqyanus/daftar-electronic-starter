#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="${DAAP_PRODUCTION_ROOT:-/opt/daap}"
ENV_FILE="${DAAP_ENV_FILE:-$ROOT_DIR/deploy/env.production}"
BACKUP_CONFIG="${DAAP_BACKUP_CONFIG:-$ROOT_DIR/deploy/backup.env}"
DB_CONTAINER="${DAAP_DB_CONTAINER:-deploy-db-1}"

fail() {
  printf 'DAAP full backup stopped: %s\n' "$*" >&2
  exit 1
}

[[ "$EUID" -eq 0 ]] || fail "run this script as root"
for command_name in docker age tar gzip sha256sum du df python3 date mkdir chmod head rm awk stat sync find basename wc hostname; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

[[ -d "$ROOT_DIR" && ! -L "$ROOT_DIR" ]] || fail "production root is missing or is a symlink"
[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "production env file is missing or is a symlink"
[[ -f "$BACKUP_CONFIG" && ! -L "$BACKUP_CONFIG" ]] || fail "backup configuration is missing or is a symlink"
[[ "$(stat -c '%a' "$ENV_FILE")" == "600" ]] || fail "production env permissions must be 600"
[[ "$(stat -c '%a' "$BACKUP_CONFIG")" == "600" ]] || fail "backup config permissions must be 600"

# Load only the root-owned, mode-600 backup configuration.
set -a
# shellcheck disable=SC1090
. "$BACKUP_CONFIG"
set +a

: "${DAAP_BACKUP_AGE_RECIPIENT:?Set DAAP_BACKUP_AGE_RECIPIENT in deploy/backup.env}"
[[ "$DAAP_BACKUP_AGE_RECIPIENT" == age1* ]] || fail "invalid age public recipient"
BACKUP_DIR="${DAAP_BACKUP_DIR:-/var/backups/daap}"
[[ "$BACKUP_DIR" != "$ROOT_DIR" && "$BACKUP_DIR" != "$ROOT_DIR/"* ]] || fail "backup output must be outside the production source directory"
[[ ! -L "$BACKUP_DIR" ]] || fail "backup output directory must not be a symlink"

if [[ -n "${DAAP_BACKUP_RCLONE_REMOTE:-}" ]]; then
  command -v rclone >/dev/null 2>&1 || fail "rclone is required by DAAP_BACKUP_RCLONE_REMOTE"
  [[ "$DAAP_BACKUP_RCLONE_REMOTE" == *:* ]] || fail "rclone remote must use remote:path syntax"
fi

mkdir -p -- "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
[[ -d "$BACKUP_DIR" && ! -L "$BACKUP_DIR" ]] || fail "backup output path is not a real directory"

# Identify and validate the currently running production services.
project="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$DB_CONTAINER" 2>/dev/null || true)"
[[ -n "$project" && "$project" != "<no value>" ]] || fail "cannot identify the live Compose project from $DB_CONTAINER"

service_container() {
  local service="$1"
  local -a ids=()
  mapfile -t ids < <(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service")
  [[ "${#ids[@]}" -eq 1 ]] || fail "expected exactly one running $service container in Compose project $project"
  printf '%s' "${ids[0]}"
}

APP_CONTAINER="$(service_container app)"
CADDY_CONTAINER="$(service_container caddy)"
for pair in "$DB_CONTAINER:db" "$APP_CONTAINER:app"; do
  id="${pair%%:*}"
  name="${pair##*:}"
  status="$(docker inspect --format '{{.State.Status}}' "$id")"
  health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id")"
  [[ "$status" == running && "$health" == healthy ]] || fail "$name container is not healthy"
done
[[ "$(docker inspect --format '{{.State.Status}}' "$CADDY_CONTAINER")" == running ]] || fail "Caddy container is not running"

APP_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$APP_CONTAINER")"
DB_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$DB_CONTAINER")"
CADDY_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$CADDY_CONTAINER")"
for image_name in "$APP_IMAGE" "$DB_IMAGE" "$CADDY_IMAGE"; do
  docker image inspect "$image_name" >/dev/null 2>&1 || fail "required running image is missing locally: $image_name"
done

# Caddy data/config are Docker volumes; the PostgreSQL data volume is backed up
# consistently via pg_dump below, never by archiving its live data directory.
mapfile -t CADDY_MOUNTS < <(docker inspect "$CADDY_CONTAINER" | python3 -c '
import json,sys
obj=json.load(sys.stdin)[0]
for m in obj.get("Mounts",[]):
    if m.get("Type")=="volume" and m.get("Destination") in ("/data","/config"):
        print(m["Name"] + "\t" + m["Destination"])
')
[[ "${#CADDY_MOUNTS[@]}" -ge 2 ]] || fail "Caddy data/config volumes were not found"

# Conservative free-space check before writing any backup.
SOURCE_BYTES="$(du -sb "$ROOT_DIR" | awk '{print $1}')"
DB_BYTES="$(docker exec "$DB_CONTAINER" sh -c 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT pg_database_size(current_database())"')"
[[ "$DB_BYTES" =~ ^[0-9]+$ ]] || fail "could not determine PostgreSQL database size"
CADDY_BYTES=0
for mount_line in "${CADDY_MOUNTS[@]}"; do
  IFS=$'\t' read -r volume_name destination <<< "$mount_line"
  mountpoint="$(docker volume inspect --format '{{.Mountpoint}}' "$volume_name")"
  volume_bytes="$(du -sb "$mountpoint" | awk '{print $1}')"
  CADDY_BYTES=$((CADDY_BYTES + volume_bytes))
done
IMAGE_BYTES=0
for image_name in "$APP_IMAGE" "$DB_IMAGE" "$CADDY_IMAGE"; do
  image_bytes="$(docker image inspect --format '{{.Size}}' "$image_name")"
  IMAGE_BYTES=$((IMAGE_BYTES + image_bytes))
done
AVAILABLE_BYTES="$(df -PB1 "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
REQUIRED_BYTES=$((SOURCE_BYTES + DB_BYTES + CADDY_BYTES + IMAGE_BYTES + 268435456))
[[ "$AVAILABLE_BYTES" =~ ^[0-9]+$ ]] || fail "could not determine free disk space"
(( AVAILABLE_BYTES > REQUIRED_BYTES )) || fail "insufficient free disk space for a conservative full backup estimate"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
run_name="daap-full-$timestamp"
OUT_DIR="$BACKUP_DIR/$run_name"
mkdir -m 700 -- "$OUT_DIR"
TMP_FILES=()
cleanup() {
  local file
  for file in "${TMP_FILES[@]}"; do
    [[ -z "$file" ]] || rm -f -- "$file"
  done
}
trap cleanup EXIT

write_age_header_check() {
  local file="$1"
  [[ -s "$file" ]] || fail "encrypted backup file is empty: $(basename "$file")"
  [[ "$(head -n 1 "$file")" == "age-encryption.org/v1" ]] || fail "invalid age envelope: $(basename "$file")"
  chmod 600 "$file"
}

printf 'DAAP full backup\nCreated UTC: %s\nHostname: %s\nCompose project: %s\nDB container: %s\nApp container: %s\nCaddy container: %s\nApp image: %s\nDB image: %s\nCaddy image: %s\n' \
  "$timestamp" "$(hostname)" "$project" "$DB_CONTAINER" "$APP_CONTAINER" "$CADDY_CONTAINER" "$APP_IMAGE" "$DB_IMAGE" "$CADDY_IMAGE" > "$OUT_DIR/manifest.txt"
for mount_line in "${CADDY_MOUNTS[@]}"; do
  printf 'Caddy volume: %s\n' "$mount_line" >> "$OUT_DIR/manifest.txt"
done
chmod 600 "$OUT_DIR/manifest.txt"

printf '1/5 Backing up all files under %s (including hidden files and local secrets), encrypted with age...\n' "$ROOT_DIR"
tmp="$OUT_DIR/.source-config.tar.age.tmp"
TMP_FILES+=("$tmp")
tar --numeric-owner --xattrs --acls -C "$(dirname "$ROOT_DIR")" -cpf - "$(basename "$ROOT_DIR")" | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
write_age_header_check "$tmp"
mv -- "$tmp" "$OUT_DIR/daap-source-config.tar.age"

printf '2/5 Backing up PostgreSQL with pg_dump (not a raw live-volume copy)...\n'
tmp="$OUT_DIR/.postgres.dump.age.tmp"
TMP_FILES+=("$tmp")
docker exec "$DB_CONTAINER" sh -c 'pg_dump --format=custom --no-owner --no-acl --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
write_age_header_check "$tmp"
mv -- "$tmp" "$OUT_DIR/daap-postgres.dump.age"

tmp="$OUT_DIR/.postgres-globals.sql.age.tmp"
TMP_FILES+=("$tmp")
docker exec "$DB_CONTAINER" sh -c 'pg_dumpall --globals-only --username="$POSTGRES_USER"' | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
write_age_header_check "$tmp"
mv -- "$tmp" "$OUT_DIR/daap-postgres-globals.sql.age"

printf '3/5 Backing up Caddy certificate/data and config volumes...\n'
for mount_line in "${CADDY_MOUNTS[@]}"; do
  IFS=$'\t' read -r volume_name destination <<< "$mount_line"
  safe_name="${destination#/}"
  safe_name="${safe_name//\//-}"
  tmp="$OUT_DIR/.$safe_name.tar.age.tmp"
  TMP_FILES+=("$tmp")
  docker exec "$CADDY_CONTAINER" tar -C "$destination" -cpf - . | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
  write_age_header_check "$tmp"
  mv -- "$tmp" "$OUT_DIR/daap-caddy-$safe_name.tar.age"
done

printf '4/5 Saving the exact running Docker images (app, PostgreSQL, Caddy), encrypted...\n'
tmp="$OUT_DIR/.docker-images.tar.gz.age.tmp"
TMP_FILES+=("$tmp")
docker image save "$APP_IMAGE" "$DB_IMAGE" "$CADDY_IMAGE" | gzip -1 | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
write_age_header_check "$tmp"
mv -- "$tmp" "$OUT_DIR/daap-docker-images.tar.gz.age"

if [[ -f /root/.config/rclone/rclone.conf && ! -L /root/.config/rclone/rclone.conf ]]; then
  printf '5/5 Encrypting the configured rclone credentials for restore...\n'
  tmp="$OUT_DIR/.rclone-config.tar.age.tmp"
  TMP_FILES+=("$tmp")
  tar --numeric-owner --xattrs --acls -C /root -cpf - .config/rclone/rclone.conf | age --encrypt --recipient "$DAAP_BACKUP_AGE_RECIPIENT" > "$tmp"
  write_age_header_check "$tmp"
  mv -- "$tmp" "$OUT_DIR/daap-rclone-config.tar.age"
else
  printf '5/5 No root rclone config file found; no rclone credential file was added.\n'
fi

sha256sum "$OUT_DIR"/*.age > "$OUT_DIR/SHA256SUMS"
printf 'Backup set: %s\nEncrypted files: %s\n' "$run_name" "$(find "$OUT_DIR" -maxdepth 1 -type f -name '*.age' | wc -l)" >> "$OUT_DIR/manifest.txt"
chmod 600 "$OUT_DIR/SHA256SUMS" "$OUT_DIR/manifest.txt"

if [[ -n "${DAAP_BACKUP_RCLONE_REMOTE:-}" ]]; then
  printf 'Uploading encrypted full backup set to configured off-site remote...\n'
  remote_dir="${DAAP_BACKUP_RCLONE_REMOTE%/}/$run_name"
  while IFS= read -r -d '' file; do
    remote_file="$remote_dir/$(basename "$file")"
    rclone copyto "$file" "$remote_file"
    rclone check "$file" "$remote_file" --one-way
  done < <(find "$OUT_DIR" -maxdepth 1 -type f -print0)
  printf 'Off-site encrypted backup verified: %s\n' "$remote_dir" > "$OUT_DIR/COMPLETE.txt"
else
  printf 'LOCAL_ONLY: off-site remote is not configured in deploy/backup.env.\n' > "$OUT_DIR/COMPLETE.txt"
fi

chmod 600 "$OUT_DIR/COMPLETE.txt"
sync
printf '\nDAAP_FULL_BACKUP_COMPLETE\n'
printf 'Backup directory: %s\n' "$OUT_DIR"
printf 'Encryption: age (all archives encrypted before storage/upload)\n'
if [[ -n "${DAAP_BACKUP_RCLONE_REMOTE:-}" ]]; then
  printf 'Off-site copy: verified\n'
else
  printf 'Off-site copy: NOT configured; this copy is only on the VPS\n'
fi
printf 'No containers were stopped or restarted.\n'
