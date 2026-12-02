#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${DAAP_ENV_FILE:-$ROOT_DIR/deploy/env.production}"
COMPOSE_FILE="$ROOT_DIR/deploy/compose.yml"

fail() {
  printf 'DAAP preflight error: %s\n' "$*" >&2
  exit 1
}

warn() {
  printf 'DAAP preflight warning: %s\n' "$*" >&2
}

[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "production env file is missing or is a symlink: $ENV_FILE"

mode="$(stat -c '%a' "$ENV_FILE")" || fail "cannot inspect production env file permissions"
mode="${mode: -3}"
[[ "$mode" =~ ^[0-7]{3}$ ]] || fail "cannot read production env file permissions"
(( (8#$mode & 077) == 0 )) || fail "production env file is readable or writable by group/others; run chmod 600 deploy/env.production"

read_env() {
  local key="$1"
  local line value=""
  local count=0

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" == "$key="* ]] || continue
    value="${line#*=}"
    count=$((count + 1))
  done < "$ENV_FILE"

  (( count == 1 )) || fail "expected exactly one $key entry in $ENV_FILE"
  printf '%s' "$value"
}

read_optional_env() {
  local key="$1"
  local line value=""
  local count=0

  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" == "$key="* ]] || continue
    value="${line#*=}"
    count=$((count + 1))
  done < "$ENV_FILE"

  (( count <= 1 )) || fail "duplicate $key entries in $ENV_FILE"
  printf '%s' "$value"
}

domain="$(read_env DAAP_DOMAIN)"
db_name="$(read_env POSTGRES_DB)"
db_user="$(read_env POSTGRES_USER)"
db_password="$(read_env POSTGRES_PASSWORD)"
auth_secret="$(read_env BETTER_AUTH_SECRET)"

[[ "$domain" =~ ^[A-Za-z0-9.-]+$ ]] || fail "DAAP_DOMAIN must be a DNS hostname, not a URL or IP address"
[[ "$domain" == *.* && "$domain" != .* && "$domain" != *. && "$domain" != *..* ]] || fail "DAAP_DOMAIN must be a fully qualified DNS hostname"
[[ "$domain" =~ [A-Za-z] ]] || fail "DAAP_DOMAIN must contain a DNS name, not only numbers"
IFS='.' read -r -a domain_labels <<< "$domain"
for label in "${domain_labels[@]}"; do
  [[ "$label" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$ ]] || fail "DAAP_DOMAIN contains an invalid DNS label"
done

[[ "$db_name" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]] || fail "POSTGRES_DB contains unsupported characters"
[[ "$db_user" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]] || fail "POSTGRES_USER contains unsupported characters"
[[ "$db_password" =~ ^[A-Fa-f0-9]{64}$ ]] || fail "POSTGRES_PASSWORD must be a 64-character hexadecimal secret from openssl rand -hex 32"
[[ "$auth_secret" =~ ^[A-Fa-f0-9]{64}$ ]] || fail "BETTER_AUTH_SECRET must be a different 64-character hexadecimal secret from openssl rand -hex 32"
[[ "$db_password" != "$auth_secret" ]] || fail "POSTGRES_PASSWORD and BETTER_AUTH_SECRET must be different"
[[ "$db_password" != *replace* && "$auth_secret" != *replace* ]] || fail "replace the example placeholder secrets before deployment"

validate_optional_webhook() {
  local label="$1"
  local url_key="$2"
  local token_key="$3"
  local url token

  url="$(read_optional_env "$url_key")"
  token="$(read_optional_env "$token_key")"
  if [[ -n "$url" || -n "$token" ]]; then
    [[ "$url" == https://* ]] || fail "$label webhook must use HTTPS"
    [[ -n "$token" ]] || fail "$label webhook token is missing"
  fi
}

sms_provider="$(read_optional_env DAAP_SMS_PROVIDER)"
sms_api_key="$(read_optional_env DAAP_SMS_API_KEY)"
sms_template="$(read_optional_env DAAP_SMS_TEMPLATE)"
sms_provider="${sms_provider:-webhook}"
sms_provider="${sms_provider,,}"

case "$sms_provider" in
  kavenegar)
    [[ -n "$sms_api_key" ]] || fail "DAAP_SMS_API_KEY is required when DAAP_SMS_PROVIDER=kavenegar"
    [[ "${#sms_api_key}" -le 256 && ! "$sms_api_key" =~ [[:space:]] ]] || fail "DAAP_SMS_API_KEY has an invalid format"
    sms_template="${sms_template:-daaplogin}"
    [[ "$sms_template" =~ ^[A-Za-z][A-Za-z0-9-]{2,49}$ ]] || fail "DAAP_SMS_TEMPLATE has an invalid Kavenegar template format"
    ;;
  webhook)
    sms_webhook_url="$(read_optional_env DAAP_SMS_WEBHOOK_URL)"
    sms_webhook_token="$(read_optional_env DAAP_SMS_WEBHOOK_TOKEN)"
    [[ "$sms_webhook_url" == https://* ]] || fail "DAAP_SMS_WEBHOOK_URL must use HTTPS when DAAP_SMS_PROVIDER=webhook"
    [[ -n "$sms_webhook_token" ]] || fail "DAAP_SMS_WEBHOOK_TOKEN is required when DAAP_SMS_PROVIDER=webhook"
    ;;
  *)
    fail "DAAP_SMS_PROVIDER must be either kavenegar or webhook"
    ;;
esac

validate_optional_webhook "SMS" "DAAP_SMS_WEBHOOK_URL" "DAAP_SMS_WEBHOOK_TOKEN"

email_provider="$(read_optional_env DAAP_EMAIL_PROVIDER)"
email_provider="${email_provider:-disabled}"
email_provider="${email_provider,,}"
case "$email_provider" in
  disabled)
    ;;
  webhook)
    email_webhook_url="$(read_optional_env DAAP_EMAIL_WEBHOOK_URL)"
    email_webhook_token="$(read_optional_env DAAP_EMAIL_WEBHOOK_TOKEN)"
    [[ "$email_webhook_url" == https://* ]] || fail "DAAP_EMAIL_WEBHOOK_URL must use HTTPS when DAAP_EMAIL_PROVIDER=webhook"
    [[ -n "$email_webhook_token" ]] || fail "DAAP_EMAIL_WEBHOOK_TOKEN is required when DAAP_EMAIL_PROVIDER=webhook"
    validate_optional_webhook "Email" "DAAP_EMAIL_WEBHOOK_URL" "DAAP_EMAIL_WEBHOOK_TOKEN"
    ;;
  resend)
    email_api_key="$(read_optional_env DAAP_EMAIL_API_KEY)"
    email_from="$(read_optional_env DAAP_EMAIL_FROM)"
    [[ -n "$email_api_key" && "${#email_api_key}" -le 256 && ! "$email_api_key" =~ [[:space:]] ]] || fail "DAAP_EMAIL_API_KEY is missing or invalid"
    email_address="$email_from"
    if [[ "$email_from" =~ <([^\>]+)\>$ ]]; then email_address="${BASH_REMATCH[1]}"; fi
    [[ "$email_address" =~ ^[^[:space:]\<\>\@]+@[^[:space:]\<\>\@]+\.[^[:space:]\<\>\@]+$ ]] || fail "DAAP_EMAIL_FROM must contain a valid sender address"
    ;;
  gmail)
    gmail_address="$(read_optional_env DAAP_GMAIL_ADDRESS)"
    gmail_password="$(read_optional_env DAAP_GMAIL_APP_PASSWORD)"
    gmail_password="${gmail_password//[[:space:]]/}"
    gmail_port="$(read_optional_env DAAP_GMAIL_SMTP_PORT)"
    gmail_port="${gmail_port:-587}"
    email_from="$(read_optional_env DAAP_EMAIL_FROM)"
    email_from="${email_from:-$gmail_address}"
    email_address="$email_from"
    if [[ "$email_from" =~ <([^\>]+)\>$ ]]; then email_address="${BASH_REMATCH[1]}"; fi
    [[ "$gmail_address" =~ ^[^[:space:]@]+@gmail\.com$ ]] || fail "DAAP_GMAIL_ADDRESS must be a Gmail address"
    [[ "${#gmail_password}" -eq 16 ]] || fail "DAAP_GMAIL_APP_PASSWORD must be a 16-character Google App Password"
    [[ "$gmail_port" == "465" || "$gmail_port" == "587" ]] || fail "DAAP_GMAIL_SMTP_PORT must be 465 or 587"
    [[ "${email_address,,}" == "${gmail_address,,}" ]] || fail "DAAP_EMAIL_FROM must match DAAP_GMAIL_ADDRESS"
    ;;
  *)
    fail "DAAP_EMAIL_PROVIDER must be disabled, resend, webhook or gmail"
    ;;
esacc

for command_name in docker getent stat; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

getent ahostsv4 "$domain" >/dev/null 2>&1 || fail "$domain does not currently resolve to an IPv4 address; configure its DNS A record first"
docker info >/dev/null 2>&1 || fail "Docker Engine is not running or the current user cannot access it"
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" config --quiet || fail "Docker Compose configuration is invalid"

# The initial DAAP VPS plan has 4 GiB RAM and a 30 GiB disk. Warn about
# low headroom before an image build; do not block operators automatically.
if [[ -r /proc/meminfo ]]; then
  available_memory_kb="$(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo)"
  if [[ "$available_memory_kb" =~ ^[0-9]+$ ]] && (( available_memory_kb < 1048576 )); then
    warn "less than 1 GiB RAM is currently available; postpone the image build or investigate memory pressure"
  fi
fi

disk_free_kb="$(df -Pk "$ROOT_DIR" | awk 'NR == 2 { print $4 }')"
if [[ "$disk_free_kb" =~ ^[0-9]+$ ]] && (( disk_free_kb < 8388608 )); then
  warn "less than 8 GiB disk space is free on the project filesystem; inspect Docker images, database and backup space before building"
fi

printf 'DAAP preflight passed.\n'
printf 'Domain resolves: %s\n' "$domain"
printf 'Production secrets: present, distinct, and valid-format (values were not printed).\n'
if [[ "$email_provider" == "disabled" ]]; then
  printf 'Email delivery: disabled; phone OTP remains available, email registration and email password reset are unavailable.\n'
else
  printf 'Email delivery provider: %s.\n' "$email_provider"
fi
printf 'Docker Engine and production Compose configuration: ready.\n'
printf 'Before launch, confirm the DNS A record points to this VPS and TCP ports 80/443 are open.\n'
