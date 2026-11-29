#!/usr/bin/env bash
set -Eeuo pipefail

fail() {
  printf 'DAAP Docker install error: %s\\n' "$*" >&2
  exit 1
}

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  fail "run this script as root: sudo bash deploy/install-docker-ubuntu.sh"
fi

[[ -r /etc/os-release ]] || fail "/etc/os-release is not available"
# shellcheck disable=SC1091
. /etc/os-release

[[ "${ID:-}" == "ubuntu" ]] || fail "this installer supports Ubuntu only"
case "${VERSION_ID:-}" in
  22.04|24.04|26.04) ;;
  *) fail "unsupported Ubuntu version: ${VERSION_ID:-unknown}; supported: 22.04, 24.04, 26.04" ;;
esac

architecture="$(dpkg --print-architecture)"
case "$architecture" in
  amd64|arm64|armhf|ppc64el|s390x) ;;
  *) fail "unsupported CPU architecture: $architecture" ;;
esac

export DEBIAN_FRONTEND=noninteractive
apt-get update -o Acquire::Retries=2
apt-get install -y ca-certificates curl docker.io docker-buildx docker-compose-v2
systemctl enable --now docker

docker --version
docker compose version
docker buildx version
printf 'Ubuntu-packaged Docker Engine, Buildx and Docker Compose are installed; the Docker service is active.\\n'
