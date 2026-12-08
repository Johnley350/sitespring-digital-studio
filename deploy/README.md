# Putting SiteSpring online

SiteSpring runs as one Node.js program that keeps its data on the server's disk. Caddy sits in front of it and provides HTTPS.
This folder has everything needed on an Ubuntu server:

| File | Purpose |
|---|---|
| `install.sh` | Installs or updates SiteSpring, the service, Caddy's site settings and the nightly backup |
| `sitespring.service` | systemd service: starts the server at boot, stops it cleanly, restarts it after a failure |
| `Caddyfile` | HTTPS for your domain, passing requests to SiteSpring on 127.0.0.1:8080 |
| `sitespring.env.example` | Server settings (no passwords or keys) |
| `backup.sh` | Nightly copy of the database, files and signing key, keeping the newest 14 |

## Which server

The option found so far that is free and keeps data on disk is **Oracle Cloud Always Free**: an Arm virtual machine with
2 CPU cores and 12 GB of memory in total (one machine, or two smaller ones), 200 GB of combined boot and block storage, and
a public IP address. Oracle's documentation says these resources stay free for the life of the account. Two risks:

- **Idle reclaim.** Oracle may reclaim an Always Free machine whose CPU and network use (and memory, on Arm machines)
  stays below 20% over a 7-day period. A small site can look idle. If that happens, the machine can be stopped and lost,
  so keep the backups off the machine.
- **Capacity.** In a busy region, Oracle can refuse to create the machine ("out of host capacity"). Try another availability domain.

Other options checked: Render's free web service has an ephemeral filesystem (data is lost on restart), Fly.io's free
allowance needs a card and has not been confirmed to keep disk through restarts, and the other free tiers reviewed are
serverless, sleep, or have no persistent disk. Paid plans would fix these, but they are not used without your approval.

The steps below are the same on any Ubuntu 24.04 server with a public IP address.

## Steps

**1. Create the server and a domain name.** You need a domain name (for example `sitespring.example.com`) that you control.
Point an `A` record for it at the server's public IP address. HTTPS certificates cannot be issued until this DNS record exists.

**2. Install Node.js 22.13+ and Caddy.** Node.js: follow nodejs.org's Linux instructions for Node 22, then check with
`node -v`. Caddy: follow caddyserver.com's install page for Ubuntu, then check with `caddy version`.

**3. Open ports 80 and 443.** Add ingress rules for TCP ports 80 and 443 in the server's Oracle security list (or network
security group), and allow them in the operating system firewall if it is enabled (`sudo ufw allow 80,443/tcp`, or the
equivalent). Port 22 is for your SSH access; leave it open for yourself only.

**4. Copy the project and install.** On the server, get the branch that contains this folder, then:

```bash
git clone --branch workspace-server https://github.com/Johnley350/sitespring-digital-studio.git sitespring
cd sitespring
sudo bash deploy/install.sh sitespring.example.com      # your domain
```

If the GitHub repository is private, the server needs read access first (for example a GitHub deploy key). Nothing
secret is stored in the repository itself.

The script checks Node.js and Caddy, creates a `sitespring` system user, installs the program to `/opt/sitespring`, keeps
the data in `/var/lib/sitespring/data`, writes the service and Caddy settings, and starts everything. It can be run again
for updates; the data and settings are kept.

**5. Create the Founder account yourself.** Connect over SSH and run this. You type the password; nothing is sent anywhere:

```bash
sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data \
  node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs founder you@example.com "Your Name"
```

**6. Check it.** Open `https://sitespring.example.com/app/app.html` and sign in with the Founder account.
Logs: `sudo journalctl -u sitespring -n 100 --no-pager`.

## Everyday tasks

- **Restart:** `sudo systemctl restart sitespring`
- **Update to a new version:** `git pull` in the project folder, then `sudo bash deploy/install.sh sitespring.example.com`
- **Change a client's password:** `sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs set-password client@example.com`
- **Backups:** written nightly at 03:30 to `/var/backups/sitespring/` (newest 14 kept). Log: `/var/log/sitespring-backup.log`.
  Run one now with `sudo /usr/local/sbin/sitespring-backup`.
- **Copy backups off the server.** The backups contain all customer data and are on the same machine as the live data,
  so they protect against mistakes but not against losing the machine. Download the newest backup folder to a computer
  you control on a regular schedule. This needs your decision on where copies go.
- **Restore from a backup:** `sudo systemctl stop sitespring`, copy `sitespring.sqlite`, `signing.key` and `files/` from
  the backup folder into `/var/lib/sitespring/data` (owned by `sitespring`), then `sudo systemctl start sitespring`.

## What is not covered yet

- Email: sign-up does not send email, and password reset is done by the Founder (as described above).
- Payments, the booking pages and the client portal are not part of this server.
- Monitoring and alerts beyond the logs above.
