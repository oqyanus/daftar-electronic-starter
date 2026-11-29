#!/usr/bin/env bash
set -Eeuo pipefail

fail() {
  printf 'DAAP Docker install error: %s\n' "$*" >&2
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
  *) fail "unsupported CPU architecture for the Docker apt repository: $architecture" ;;
esac

suite="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
[[ -n "$suite" ]] || fail "Ubuntu release codename could not be detected"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $suite
Components: stable
Architectures: $architecture
Signed-By: /etc/apt/keyrings/docker.asc
EOF

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker

docker --version
docker compose version
printf 'Docker Engine and Docker Compose are installed and the Docker service is active.\n'
