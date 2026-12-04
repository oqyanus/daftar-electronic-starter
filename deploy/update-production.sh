#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

RELEASE_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PRODUCTION_ROOT="${DAAP_PRODUCTION_ROOT:-/opt/daap}"
ENV_FILE="${DAAP_ENV_FILE:-$PRODUCTION_ROOT/deploy/env.production}"
BACKUP_CONFIG="${DAAP_BACKUP_CONFIG:-$PRODUCTION_ROOT/deploy/backup.env}"
BACKUP_SCRIPT="$PRODUCTION_ROOT/deploy/backup.sh"
COMPOSE_FILE="$RELEASE_ROOT/deploy/compose.yml"
# Preserve the live VPS-specific image override when updating from a clean release.
# It is intentionally stored with production secrets/config, not in the Git release.
COMPOSE_OVERRIDE="${DAAP_COMPOSE_OVERRIDE:-$PRODUCTION_ROOT/deploy/compose.daap-production-image.yml}"
DB_CONTAINER="${DAAP_DB_CONTAINER:-deploy-db-1}"

fail() {
  printf 'DAAP production update stopped: %s\n' "$*" >&2
  exit 1
}

for command_name in docker python3 stat date mktemp rm awk sleep; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

[[ -d "$RELEASE_ROOT" && -f "$RELEASE_ROOT/Dockerfile" && -f "$COMPOSE_FILE" ]] || fail "release source is incomplete: $RELEASE_ROOT"
[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "production environment file is missing or is a symlink: $ENV_FILE"
[[ -f "$BACKUP_CONFIG" && ! -L "$BACKUP_CONFIG" ]] || fail "encrypted backup configuration is missing: $BACKUP_CONFIG"
[[ -f "$BACKUP_SCRIPT" && ! -L "$BACKUP_SCRIPT" ]] || fail "existing production backup script is missing: $BACKUP_SCRIPT"

mode="$(stat -c '%a' "$ENV_FILE")"
[[ "$mode" == "600" ]] || fail "production env permissions must be 600: $ENV_FILE"
backup_mode="$(stat -c '%a' "$BACKUP_CONFIG")"
[[ "$backup_mode" == "600" ]] || fail "backup env permissions must be 600: $BACKUP_CONFIG"

# Identify the live Compose project from the existing PostgreSQL container.
project="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$DB_CONTAINER" 2>/dev/null || true)"
[[ -n "$project" && "$project" != "<no value>" ]] || fail "cannot identify the live Compose project from $DB_CONTAINER"

db_status="$(docker inspect --format '{{.State.Status}}' "$DB_CONTAINER")"
db_health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$DB_CONTAINER")"
[[ "$db_status" == "running" ]] || fail "the existing PostgreSQL container is not running"
[[ "$db_health" == "healthy" ]] || fail "the existing PostgreSQL container is not healthy (status: $db_health)"

# Confirm there is exactly one live app and Caddy in this same Compose project.
service_container() {
  local service="$1"
  local -a ids=()
  mapfile -t ids < <(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$service")
  [[ "${#ids[@]}" -eq 1 ]] || fail "expected exactly one running $service container in Compose project $project"
  printf '%s' "${ids[0]}"
}

app_container="$(service_container app)"
caddy_container="$(service_container caddy)"
app_health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$app_container")"
[[ "$app_health" == "healthy" ]] || fail "the currently running app is not healthy (status: $app_health); no update was attempted"

# Ensure the live DB data is on the expected existing Compose volume; never recreate DB.
db_volume="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}{{end}}' "$DB_CONTAINER")"
[[ -n "$db_volume" ]] || fail "the live database has no named Docker volume at /var/lib/postgresql/data"
volume_project="$(docker volume inspect --format '{{ index .Labels "com.docker.compose.project" }}' "$db_volume" 2>/dev/null || true)"
volume_key="$(docker volume inspect --format '{{ index .Labels "com.docker.compose.volume" }}' "$db_volume" 2>/dev/null || true)"
[[ "$volume_project" == "$project" && "$volume_key" == "daap_postgres" ]] || fail "database volume labels do not match the live project; refusing to risk user data"

compose=(docker compose --project-name "$project" --project-directory "$RELEASE_ROOT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
if [[ -e "$COMPOSE_OVERRIDE" || -L "$COMPOSE_OVERRIDE" ]]; then
  [[ -f "$COMPOSE_OVERRIDE" && ! -L "$COMPOSE_OVERRIDE" ]] || fail "production Compose override must be a regular non-symlink file: $COMPOSE_OVERRIDE"
  compose+=(-f "$COMPOSE_OVERRIDE")
  printf 'DAAP: preserving the live production Compose override %s.\n' "$COMPOSE_OVERRIDE"
fi
"${compose[@]}" config --quiet || fail "the new production Compose configuration is invalid"
compose_config="$("${compose[@]}" config --format json)"
app_image="$(printf '%s' "$compose_config" | python3 -c 'import json, sys; print(json.load(sys.stdin)["services"]["app"]["image"])')"
expected_db_values="$(printf '%s' "$compose_config" | python3 -c '
import json, sys
config = json.load(sys.stdin)
services = config.get("services", {})
db = services.get("db", {})
app = services.get("app", {})
env = app.get("environment") or {}
if db.get("ports"):
    raise SystemExit("PostgreSQL must not publish host ports")
if str(env.get("DAAP_ENVIRONMENT", "production")).lower() != "production":
    raise SystemExit("DAAP_ENVIRONMENT must be production")
if str(env.get("DAAP_ENABLE_TEST_AUTH", "false")).lower() != "false":
    raise SystemExit("test authentication must be disabled in production")
sms_provider = str(env.get("DAAP_SMS_PROVIDER", "webhook")).lower()
if sms_provider == "kavenegar":
    if not str(env.get("DAAP_SMS_API_KEY", "")).strip():
        raise SystemExit("Kavenegar API key is missing")
elif sms_provider == "webhook":
    if not str(env.get("DAAP_SMS_WEBHOOK_URL", "")).startswith("https://") or not str(env.get("DAAP_SMS_WEBHOOK_TOKEN", "")).strip():
        raise SystemExit("secure SMS webhook URL/token are missing")
else:
    raise SystemExit("unsupported production SMS provider")
email_provider = str(env.get("DAAP_EMAIL_PROVIDER", "disabled")).lower()
if email_provider == "disabled":
    pass
elif email_provider == "resend":
    if not str(env.get("DAAP_EMAIL_API_KEY", "")).strip() or not str(env.get("DAAP_EMAIL_FROM", "")).strip():
        raise SystemExit("Resend API key or sender is missing")
elif email_provider == "webhook":
    if not str(env.get("DAAP_EMAIL_WEBHOOK_URL", "")).startswith("https://") or not str(env.get("DAAP_EMAIL_WEBHOOK_TOKEN", "")).strip():
        raise SystemExit("secure email webhook URL/token are missing")
elif email_provider == "gmail":
    gmail_address = str(env.get("DAAP_GMAIL_ADDRESS", "")).strip().lower()
    gmail_password = "".join(str(env.get("DAAP_GMAIL_APP_PASSWORD", "")).split())
    gmail_port = str(env.get("DAAP_GMAIL_SMTP_PORT", "587")).strip()
    email_from = str(env.get("DAAP_EMAIL_FROM", "")).strip() or gmail_address
    if "<" in email_from and ">" in email_from:
        email_from = email_from.rsplit("<", 1)[1].split(">", 1)[0].strip()
    if not gmail_address.endswith("@gmail.com") or "@" not in gmail_address or any(ch.isspace() for ch in gmail_address):
        raise SystemExit("DAAP_GMAIL_ADDRESS must be a Gmail address")
    if len(gmail_password) != 16:
        raise SystemExit("DAAP_GMAIL_APP_PASSWORD must be a 16-character Google App Password")
    if gmail_port not in ("465", "587"):
        raise SystemExit("DAAP_GMAIL_SMTP_PORT must be 465 or 587")
    if email_from.lower() != gmail_address:
        raise SystemExit("DAAP_EMAIL_FROM must match DAAP_GMAIL_ADDRESS")
else:
    raise SystemExit("unsupported production email provider")
db_env = db.get("environment") or {}
app_env = app.get("environment") or {}
name = str(db_env.get("POSTGRES_DB", ""))
user = str(db_env.get("POSTGRES_USER", ""))
password = str(db_env.get("POSTGRES_PASSWORD", ""))
auth_secret = str(app_env.get("BETTER_AUTH_SECRET", ""))
if not name or not user or not password or not auth_secret:
    raise SystemExit("production database/auth configuration is incomplete")
print(name)
print(user)
print(password)
print(auth_secret)
')" || fail "production configuration checks failed"
mapfile -t expected_db <<< "$expected_db_values"
[[ "${#expected_db[@]}" -eq 4 ]] || fail "could not read expected production database/auth identity"

live_db_values="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$DB_CONTAINER" | awk -F= '
  $1 == "POSTGRES_DB" { db = substr($0, index($0, "=") + 1) }
  $1 == "POSTGRES_USER" { user = substr($0, index($0, "=") + 1) }
  $1 == "POSTGRES_PASSWORD" { password = substr($0, index($0, "=") + 1) }
  END { if (db == "" || user == "" || password == "") exit 1; print db "\n" user "\n" password }
')" || fail "could not inspect the live database identity"
mapfile -t live_db <<< "$live_db_values"
[[ "${#live_db[@]}" -eq 3 ]] || fail "could not inspect the live database identity"
[[ "${live_db[0]}" == "${expected_db[0]}" && "${live_db[1]}" == "${expected_db[1]}" && "${live_db[2]}" == "${expected_db[2]}" ]] || fail "new Compose database credentials/identity differ from the live database; refusing to risk an outage"

live_auth_secret="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$app_container" | awk -F= '$1 == "BETTER_AUTH_SECRET" {sub(/^[^=]*=/, ""); print; exit}')"
[[ -n "$live_auth_secret" && "$live_auth_secret" == "${expected_db[3]}" ]] || fail "BETTER_AUTH_SECRET differs from the live app; refusing to invalidate existing sessions"

compose_db_container="$("${compose[@]}" ps -q db)"
[[ "$compose_db_container" == "$DB_CONTAINER" || "$compose_db_container" == "$(docker inspect --format '{{.Id}}' "$DB_CONTAINER")" ]] || fail "new Compose file does not resolve to the existing PostgreSQL container"

# Preserve the current app image for automatic rollback.
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
rollback_tag="daap-rollback:${project}-${timestamp}"
old_image_id="$(docker inspect --format '{{.Image}}' "$app_container")"
docker image tag "$old_image_id" "$rollback_tag"
rollback_override="$(mktemp /tmp/daap-rollback.XXXXXX.yaml)"
cat > "$rollback_override" <<YAML
services:
  app:
    image: $rollback_tag
    pull_policy: never
YAML
rollback_compose=(docker compose --project-name "$project" --project-directory "$RELEASE_ROOT" --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
if [[ -f "$COMPOSE_OVERRIDE" && ! -L "$COMPOSE_OVERRIDE" ]]; then
  rollback_compose+=(-f "$COMPOSE_OVERRIDE")
fi
rollback_compose+=(-f "$rollback_override")

deployment_started=0
deployment_succeeded=0

wait_for_app_health() {
  local -a compose_args=("$@")
  local container_id status
  for ((attempt = 0; attempt < 90; attempt++)); do
    container_id="$("${compose_args[@]}" ps -q app 2>/dev/null || true)"
    if [[ -n "$container_id" ]]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container_id" 2>/dev/null || printf 'missing')"
      [[ "$status" == "healthy" ]] && return 0
      [[ "$status" == "unhealthy" || "$status" == "exited" || "$status" == "dead" ]] && return 1
    fi
    sleep 2
  done
  return 1
}

rollback_app() {
  printf 'DAAP: restoring the previous app image; PostgreSQL and Caddy remain untouched.\n' >&2
  if ! "${rollback_compose[@]}" up -d --no-deps --no-build app; then
    printf 'CRITICAL: automatic app rollback command failed. Preserve the DB volume and inspect the app container.\n' >&2
    return 1
  fi
  if wait_for_app_health "${rollback_compose[@]}"; then
    printf 'DAAP_ROLLBACK_OK: previous app image is healthy again.\n' >&2
    return 0
  fi
  printf 'CRITICAL: previous app image did not become healthy. Do not modify the database volume.\n' >&2
  return 1
}

cleanup() {
  local exit_code=$?
  trap - EXIT
  if [[ "$deployment_started" -eq 1 && "$deployment_succeeded" -eq 0 ]]; then
    rollback_app || true
  fi
  [[ -z "${rollback_override:-}" ]] || rm -f -- "$rollback_override"
  exit "$exit_code"
}
trap cleanup EXIT

case "${DAAP_SKIP_IMAGE_BUILD:-0}" in
  1)
    docker image inspect "$app_image" >/dev/null 2>&1 || fail "preloaded production image is missing: $app_image; load the GitHub offline image before running the updater"
    printf 'DAAP: using the preloaded offline app image %s.\n' "$app_image"
    ;;
  0)
    printf 'DAAP: building the new app image while the current app remains online.\n'
    "${compose[@]}" build app
    ;;
  *)
    fail "DAAP_SKIP_IMAGE_BUILD must be 0 or 1"
    ;;
esac

printf 'DAAP: creating an encrypted PostgreSQL backup before replacing the app.\n'
COMPOSE_PROJECT_NAME="$project" DAAP_ENV_FILE="$ENV_FILE" DAAP_BACKUP_CONFIG="$BACKUP_CONFIG" bash "$BACKUP_SCRIPT"

printf 'DAAP: replacing only the app service; PostgreSQL and Caddy will not be recreated.\n'
deployment_started=1
"${compose[@]}" up -d --no-deps --no-build app

if ! wait_for_app_health "${compose[@]}"; then
  fail "the new app did not become healthy; automatic rollback will run"
fi

deployment_succeeded=1
printf 'DAAP_PRODUCTION_APP_UPDATED\n'
printf 'Compose project: %s\n' "$project"
printf 'Existing PostgreSQL volume preserved: %s\n' "$db_volume"
printf 'Caddy container left untouched: %s\n' "$caddy_container"
printf 'Previous app image retained for rollback: %s\n' "$rollback_tag"
printf 'The app container healthcheck reports healthy; public HTTPS/DNS and real provider delivery must still be verified separately.\n'
