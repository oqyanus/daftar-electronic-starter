#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/deploy/env.staging"

if [[ -e "$ENV_FILE" || -L "$ENV_FILE" ]]; then
  printf 'Staging env already exists; refusing to overwrite it: %s\n' "$ENV_FILE" >&2
  exit 1
fi

command -v openssl >/dev/null 2>&1 || { printf 'openssl is required.\n' >&2; exit 1; }

db_password="$(openssl rand -hex 32)"
auth_secret="$(openssl rand -hex 32)"
[[ "$db_password" != "$auth_secret" ]] || { printf 'Secret generation collision; retry.\n' >&2; exit 1; }

umask 077
tmp_file="$(mktemp "$ROOT_DIR/deploy/.env.staging.XXXXXX")"
cleanup() { rm -f -- "$tmp_file"; }
trap cleanup EXIT

cat > "$tmp_file" <<EOF
DAAP_DOMAIN=localhost

POSTGRES_DB=daap_staging
POSTGRES_USER=daap_staging
POSTGRES_PASSWORD=$db_password
BETTER_AUTH_SECRET=$auth_secret
DATABASE_SSL=disable
DATABASE_POOL_MAX=5

DAAP_SMS_PROVIDER=kavenegar
DAAP_SMS_API_KEY=
DAAP_SMS_TEMPLATE=daaplogin

DAAP_EMAIL_PROVIDER=resend
DAAP_EMAIL_API_KEY=
DAAP_EMAIL_FROM=

DAAP_ENVIRONMENT=staging
DAAP_ENABLE_TEST_AUTH=true
DAAP_TEST_PHONE_NUMBERS=+15555550101,+15555550102
EOF

chmod 600 "$tmp_file"
mv -- "$tmp_file" "$ENV_FILE"
trap - EXIT
printf 'Created isolated staging environment file with mode 600. Secret values were not printed.\n'
printf 'Edit only DAAP_EMAIL_API_KEY and DAAP_EMAIL_FROM later to enable real staging email delivery.\n'
