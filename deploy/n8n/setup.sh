#!/usr/bin/env bash
# Installs n8n for PerfWatch on a fresh Ubuntu server (x86 or ARM) with Docker
# and Caddy. Run from the folder that holds compose.yml and Caddyfile:
#
#   sudo bash setup.sh [hostname]
#
# Without a hostname it uses n8n.<public-ip>.sslip.io, a free DNS name that
# points at the server, so HTTPS works without owning a domain. Safe to re-run.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo." >&2
  exit 1
fi

HOST="${1:-}"
if [ -z "$HOST" ]; then
  IP="$(curl -fsS4 https://api.ipify.org)"
  HOST="n8n.${IP}.sslip.io"
fi
echo "Hostname: $HOST"

# Docker
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

# Ports 80 and 443. Oracle Cloud's Ubuntu images block them with iptables even
# when the cloud firewall allows them; other providers usually don't.
if command -v iptables >/dev/null 2>&1; then
  for port in 80 443; do
    iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null ||
      iptables -I INPUT 5 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
  done
  if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save; fi
fi

# .env: keep the existing encryption key, or n8n can't read saved credentials.
touch .env
chmod 600 .env
if ! grep -q '^N8N_ENCRYPTION_KEY=' .env; then
  echo "N8N_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env
fi
sed -i '/^N8N_HOST=/d' .env
echo "N8N_HOST=$HOST" >> .env
grep -q '^TZ=' .env || echo "TZ=$(cat /etc/timezone 2>/dev/null || echo UTC)" >> .env

mkdir -p workflows
docker compose pull -q
docker compose up -d

echo "Waiting for https://$HOST ..."
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "https://$HOST/healthz"; then
    echo "n8n is up: https://$HOST"
    echo "Back up .env: without N8N_ENCRYPTION_KEY, saved credentials can't be read."
    exit 0
  fi
  sleep 5
done
echo "n8n didn't answer over HTTPS. Check: docker compose logs caddy n8n" >&2
exit 1
