#!/usr/bin/env bash
# Writes one backup of SiteSpring's data to /var/backups/sitespring/<date-and-time> and keeps the newest 14.
# install.sh installs this as /usr/local/sbin/sitespring-backup and runs it every night. The backups contain customer data:
# copy them off this server regularly (see deploy/README.md).
set -euo pipefail

BACKUPS=/var/backups/sitespring
DEST="$BACKUPS/$(date +%Y-%m-%d-%H%M%S)"

install -d -m 0700 -o sitespring -g sitespring "$BACKUPS"
runuser -u sitespring -- env SITESPRING_DATA_DIR=/var/lib/sitespring/data \
  node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs backup "$DEST"

# Keep the 14 newest backups.
ls -1dt "$BACKUPS"/*/ | tail -n +15 | xargs -r rm -rf
echo "backup finished: $DEST"
