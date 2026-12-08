#!/usr/bin/env bash
# One command installs SiteSpring on a fresh Ubuntu 24.04 server: Node.js 22, Caddy (HTTPS), the firewall
# rules for web traffic, then deploy/install.sh. Safe to run again. Run it on the server, from the downloaded project:
#   sudo bash deploy/bootstrap.sh sitespring-yourname.duckdns.org
set -euo pipefail

DOMAIN="${1:-}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Run it with sudo: sudo bash deploy/bootstrap.sh YOUR-ADDRESS"; exit 1; }
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
  || { echo "Give the address, for example: sudo bash deploy/bootstrap.sh sitespring-yourname.duckdns.org"; exit 1; }

export DEBIAN_FRONTEND=noninteractive

# First-boot updates on Ubuntu can hold the package lock for a few minutes, so wait for it and retry.
busy() { pgrep -x apt-get >/dev/null || pgrep -x apt >/dev/null || pgrep -x dpkg >/dev/null || pgrep -x unattended-upgr >/dev/null; }
apt_run() {
  for _ in 1 2 3; do
    for _ in $(seq 1 60); do busy || break; sleep 5; done
    if "$@"; then return 0; fi
    sleep 10
  done
  echo "Could not finish: $*  (the package manager may be busy; wait a few minutes and run this command again)"
  exit 1
}

echo "== 1/5 Packages"
apt_run apt-get update -qq
apt_run apt-get install -y -qq ca-certificates curl gnupg debian-archive-keyring apt-transport-https iptables-persistent cron

echo "== 2/5 Node.js 22"
node_ok() { command -v node >/dev/null && node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'; }
if ! node_ok; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt_run apt-get install -y -qq nodejs
fi
node_ok || { echo "Node.js 22.13 or newer could not be installed."; exit 1; }
echo "Node.js $(node -v)"

echo "== 3/5 Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt_run apt-get update -qq
  apt_run apt-get install -y -qq caddy
fi
echo "Caddy $(caddy version)"

echo "== 4/5 Firewall: web traffic on ports 80 and 443"
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp --dport "$port" -m conntrack --ctstate NEW -j ACCEPT
done
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
netfilter-persistent save >/dev/null

echo "== 5/5 SiteSpring"
bash "$HERE/deploy/install.sh" "$DOMAIN"

echo "Waiting for https://$DOMAIN to answer (this can take a few minutes the first time)..."
for _ in $(seq 1 36); do
  if curl -fsS -o /dev/null --max-time 10 "https://$DOMAIN/"; then
    echo
    echo "SiteSpring is online: https://$DOMAIN/app/app.html"
    echo
    echo "Next, create the Founder account. Type the password when asked; it is not shown:"
    echo "  sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs founder YOUR-EMAIL \"YOUR NAME\""
    exit 0
  fi
  sleep 10
done
echo
echo "SiteSpring is running on this server, but https://$DOMAIN is not answering yet. Check these, then wait a few minutes:"
echo "  1. The DuckDNS address points at this server's public IP."
echo "  2. The Oracle security list allows TCP ports 80 and 443 (see the checklist)."
echo "  3. Caddy's log: sudo journalctl -u caddy -n 50 --no-pager"
exit 1
