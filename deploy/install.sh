#!/usr/bin/env bash
# Installs or updates SiteSpring on an Ubuntu server. Run as root from a copy of this project:
#   sudo bash deploy/install.sh sitespring-yourname.duckdns.org
# Needs Node.js 22.13 or newer and Caddy already installed (deploy/README.md, step 2). Safe to run again: it keeps the data
# and the settings, and only replaces the program files, the service file and the Caddy site file.
set -euo pipefail

DOMAIN="${1:-}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/sitespring
DATA=/var/lib/sitespring
ETC=/etc/sitespring

[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo."; exit 1; }
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
  || { echo "Give the domain name, for example: sudo bash deploy/install.sh sitespring.example.com"; exit 1; }

NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Node.js is not installed. See deploy/README.md, step 2."; exit 1; }
"$NODE" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)' \
  || { echo "Node.js 22.13 or newer is needed. Found $("$NODE" -v)."; exit 1; }
command -v caddy >/dev/null || { echo "Caddy is not installed. See deploy/README.md, step 2."; exit 1; }

id sitespring >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin sitespring

# Program files: replaced on every run. The test folder and any local data are left out.
rm -rf "$APP/server" "$APP/app"
install -d -m 0755 "$APP"
cp -R "$HERE/server" "$HERE/app" "$APP/"
rm -rf "$APP/server/test" "$APP/server/data"
for page in index.html privacy.html terms.html; do install -m 0644 "$HERE/$page" "$APP/$page"; done
chown -R root:root "$APP"

# Data and settings: created once, never overwritten.
install -d -m 0700 -o sitespring -g sitespring "$DATA" "$DATA/data"
install -d -m 0750 -o root -g sitespring "$ETC"
if [ ! -f "$ETC/sitespring.env" ]; then
  install -m 0640 -o root -g sitespring "$HERE/deploy/sitespring.env.example" "$ETC/sitespring.env"
fi

# Service and web server settings: replaced on every run.
sed "s#__NODE__#$NODE#" "$HERE/deploy/sitespring.service" > /etc/systemd/system/sitespring.service
# The new Caddy settings are checked before they replace the working ones.
sed "s#__DOMAIN__#$DOMAIN#" "$HERE/deploy/Caddyfile" > /etc/caddy/Caddyfile.new
caddy validate --config /etc/caddy/Caddyfile.new --adapter caddyfile >/dev/null || { echo "The Caddy settings are not valid. The previous settings are still in use."; rm -f /etc/caddy/Caddyfile.new; exit 1; }
mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile

# Nightly backup at 03:30.
install -m 0755 "$HERE/deploy/backup.sh" /usr/local/sbin/sitespring-backup
printf '30 3 * * * root /usr/local/sbin/sitespring-backup >> /var/log/sitespring-backup.log 2>&1\n' > /etc/cron.d/sitespring-backup
chmod 0644 /etc/cron.d/sitespring-backup

systemctl daemon-reload
systemctl enable sitespring >/dev/null
systemctl restart sitespring
systemctl reload caddy 2>/dev/null || systemctl restart caddy

sleep 2
if systemctl is-active --quiet sitespring && curl -fsS -o /dev/null http://127.0.0.1:8080/; then
  echo "SiteSpring is running on 127.0.0.1:8080. Caddy serves it at https://$DOMAIN once the DNS record points here."
else
  echo "SiteSpring did not start. Read the log: journalctl -u sitespring -n 50 --no-pager"
  exit 1
fi
