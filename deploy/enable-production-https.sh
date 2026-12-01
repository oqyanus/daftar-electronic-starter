#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

RELEASE_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PRODUCTION_ROOT="${DAAP_PRODUCTION_ROOT:-/opt/daap}"
ENV_FILE="${DAAP_ENV_FILE:-$PRODUCTION_ROOT/deploy/env.production}"
LIVE_CADDYFILE="$PRODUCTION_ROOT/deploy/Caddyfile"
RELEASE_CADDYFILE="$RELEASE_ROOT/deploy/Caddyfile"
DB_CONTAINER="${DAAP_DB_CONTAINER:-deploy-db-1}"
EXPECTED_IPV4="${DAAP_EXPECTED_IPV4:-194.60.231.251}"

fail() {
  printf 'DAAP HTTPS activation stopped: %s\n' "$*" >&2
  exit 1
}

for command_name in docker getent awk sort grep readlink stat cp cat chmod mktemp rm date curl; do
  command -v "$command_name" >/dev/null 2>&1 || fail "required command is missing: $command_name"
done

[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "production env file is missing or is a symlink"
[[ -f "$LIVE_CADDYFILE" && ! -L "$LIVE_CADDYFILE" ]] || fail "live Caddyfile is missing or is a symlink"
[[ -f "$RELEASE_CADDYFILE" && ! -L "$RELEASE_CADDYFILE" ]] || fail "release Caddyfile is missing or is a symlink"

domain="$(awk -F= '$1 == "DAAP_DOMAIN" { sub(/^[^=]*=/, ""); print; exit }' "$ENV_FILE")"
[[ "$domain" =~ ^[A-Za-z0-9.-]+$ && "$domain" == *.* && "$domain" != .* && "$domain" != *. && "$domain" != *..* ]] || fail "DAAP_DOMAIN is missing or invalid"
[[ "$EXPECTED_IPV4" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail "DAAP_EXPECTED_IPV4 is not a valid IPv4 address"

resolved_ips="$(getent ahostsv4 "$domain" | awk '{print $1}' | sort -u || true)"
[[ -n "$resolved_ips" ]] || fail "$domain does not resolve to IPv4 from this VPS"
grep -Fxq "$EXPECTED_IPV4" <<< "$resolved_ips" || fail "$domain does not resolve to expected VPS IPv4 $EXPECTED_IPV4"
while IFS= read -r resolved_ip; do
  [[ "$resolved_ip" == "$EXPECTED_IPV4" ]] || fail "$domain also resolves to unexpected IPv4 $resolved_ip"
done <<< "$resolved_ips"

project="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$DB_CONTAINER" 2>/dev/null || true)"
[[ -n "$project" && "$project" != "<no value>" ]] || fail "cannot identify the live Compose project from $DB_CONTAINER"
db_health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$DB_CONTAINER")"
[[ "$db_health" == "healthy" ]] || fail "the existing PostgreSQL container is not healthy"

mapfile -t app_ids < <(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=app")
[[ "${#app_ids[@]}" -eq 1 ]] || fail "expected exactly one running app container in Compose project $project"
app_health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "${app_ids[0]}")"
[[ "$app_health" == "healthy" ]] || fail "the existing app container is not healthy"

mapfile -t caddy_ids < <(docker ps -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=caddy")
[[ "${#caddy_ids[@]}" -eq 1 ]] || fail "expected exactly one running Caddy container in Compose project $project"
CADDY_CONTAINER="${caddy_ids[0]}"

mounted_caddyfile="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' "$CADDY_CONTAINER")"
[[ -n "$mounted_caddyfile" ]] || fail "cannot identify the host Caddyfile bind mount"
[[ "$(readlink -f "$mounted_caddyfile")" == "$(readlink -f "$LIVE_CADDYFILE")" ]] || fail "live Caddy container is not using $LIVE_CADDYFILE"

grep -Fq '{$DAAP_DOMAIN}' "$RELEASE_CADDYFILE" || fail "release Caddyfile does not use the DAAP_DOMAIN environment variable"
grep -Fq 'reverse_proxy app:3000' "$RELEASE_CADDYFILE" || fail "release Caddyfile does not reverse proxy to the DAAP app"

caddy_image_id="$(docker inspect --format '{{.Image}}' "$CADDY_CONTAINER")"
docker run --rm --network none --entrypoint caddy \
  -e "DAAP_DOMAIN=$domain" \
  -v "$RELEASE_CADDYFILE:/etc/caddy/Caddyfile:ro" \
  "$caddy_image_id" validate --config /etc/caddy/Caddyfile --adapter caddyfile \
  || fail "the release Caddyfile failed validation; live Caddy was not changed"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="$PRODUCTION_ROOT/deploy/Caddyfile.before-https-$timestamp"
temp_file="$(mktemp "$PRODUCTION_ROOT/deploy/.Caddyfile.https.XXXXXX")"
cleanup() {
  [[ -z "${temp_file:-}" ]] || rm -f -- "$temp_file"
}
trap cleanup EXIT

cp -p -- "$LIVE_CADDYFILE" "$backup_file"
chmod 600 "$backup_file"
cp -- "$RELEASE_CADDYFILE" "$temp_file"
chmod 644 "$temp_file"

# Keep the existing bind-mounted inode: write into the mounted file rather than
# atomically renaming a replacement over it.
cat "$temp_file" > "$LIVE_CADDYFILE"
chmod 644 "$LIVE_CADDYFILE"

if ! docker exec "$CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; then
  cat "$backup_file" > "$LIVE_CADDYFILE"
  docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || true
  fail "the live-mounted Caddyfile failed validation; previous HTTP config was restored"
fi

if ! docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
  cat "$backup_file" > "$LIVE_CADDYFILE"
  docker exec "$CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || true
  fail "Caddy reload failed; previous HTTP config was restored"
fi

printf 'DAAP_CADDY_HTTPS_CONFIG_APPLIED\n'
printf 'Domain: %s\n' "$domain"
printf 'DNS IPv4 verified: %s\n' "$EXPECTED_IPV4"
printf 'Caddy container reloaded: %s\n' "$CADDY_CONTAINER"
printf 'Previous Caddyfile backup: %s\n' "$backup_file"
printf 'PostgreSQL and app containers were not restarted.\n'

if curl --fail -sS -o /dev/null -w 'HTTPS health HTTP %{http_code}\n' \
  --resolve "$domain:443:127.0.0.1" --connect-timeout 4 --max-time 8 \
  "https://$domain/api/health"; then
  printf 'DAAP_HTTPS_HEALTH_REACHABLE\n'
else
  printf 'DAAP_HTTPS_CONFIG_ACTIVE_CERTIFICATE_OR_ACME_STILL_PENDING\n'
  printf 'Inspect Caddy logs later with: docker logs --tail 80 %s\n' "$CADDY_CONTAINER"
fi
