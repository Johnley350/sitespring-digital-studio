# Putting SiteSpring online

SiteSpring runs as one Node.js program that keeps its data on the server's disk. Caddy sits in front of it and provides HTTPS.
This folder has everything needed on an Ubuntu server:

| File | Purpose |
|---|---|
| `install.sh` | Installs or updates SiteSpring, the service, Caddy's site settings and the nightly backup |
| `sitespring.service` | systemd service: starts the server at boot, stops it cleanly, restarts it after a failure |
| `Caddyfile` | HTTPS for the address, passing requests to SiteSpring on 127.0.0.1:8080 |
| `sitespring.env.example` | Server settings (no passwords or keys) |
| `backup.sh` | Nightly copy of the database, files and signing key, keeping the newest 14 |

## Choices

**Server: Oracle Cloud Always Free.** It is the simplest option found that is free, runs Node.js, and keeps data on disk
across restarts: an Arm virtual machine with 2 CPU cores and 12 GB of memory in total, 200 GB of combined boot and block
storage, and a public IP address. Oracle's documentation says these resources stay free for the life of the account.
Two risks to know about:

- **Idle reclaim.** Oracle may reclaim an Always Free machine whose CPU and network use (and memory, on Arm machines)
  stays below 20% over a 7-day period. A quiet site can look idle. If that happens the machine can be stopped and lost,
  so the backups must be copied off the machine.
- **Capacity.** In a busy region Oracle can refuse to create the machine ("out of host capacity"). Try another availability domain.

Other options checked: Render's free web service has an ephemeral filesystem (data is lost on restart); Fly.io's free
allowance needs a card and does not state that disk survives restarts; the other free tiers reviewed are serverless, sleep,
or have no persistent disk. Paid plans are not used without your approval.

**Address: a free temporary subdomain.** No domain is bought. A DuckDNS subdomain (for example
`sitespring-yourname.duckdns.org`) is free, but creating it needs a DuckDNS account. Let's Encrypt limits certificates per
registered domain, and every DuckDNS subdomain shares that limit with other users, so a certificate can be refused for a
while. If that happens, the site has no HTTPS until the limit refills, which can take days. Step 6 explains how to see it.
This address is for testing; a real domain can replace it later with a change to the domain name and DNS.

## Steps

**1. Create the server.** Sign up for Oracle Cloud, then create one Always Free instance: Ubuntu 24.04, Ampere (Arm) shape,
2 OCPUs and 12 GB of memory, with a public IP address. Keep to Always Free resources only; do not upgrade the account to
paid.

**2. Install Node.js 22.13+ and Caddy.** Node.js: follow nodejs.org's Linux instructions for Node 22, then check with
`node -v`. Caddy: follow caddyserver.com's install page for Ubuntu, then check with `caddy version`.

**3. Open ports 80 and 443.** Two places must allow them:
- The Oracle security list (or network security group) for the instance's subnet: add ingress rules for TCP ports 80 and 443
  from `0.0.0.0/0`.
- The operating system firewall. Oracle's Ubuntu images use iptables and block everything except SSH. Check with
  `sudo iptables -L INPUT --line-numbers`. Insert ACCEPT rules for ports 80 and 443 above the REJECT rule, for example
  `sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT` (and the same for 443), then save them with
  `sudo netfilter-persistent save` (install `iptables-persistent` first if that command is missing).

**4. Create the subdomain.** Create a DuckDNS subdomain and point it at the instance's public IP address. If the instance is
stopped and started, its IP can change; then update the DuckDNS record.

**5. Copy the project and install.** On the server, get the branch that contains this folder, then:

```bash
curl -fsSL -o sitespring.tar.gz https://github.com/Johnley350/sitespring-digital-studio/archive/refs/heads/workspace-server.tar.gz
mkdir sitespring && tar -xzf sitespring.tar.gz -C sitespring --strip-components=1
cd sitespring
sudo bash deploy/install.sh sitespring-yourname.duckdns.org      # the subdomain from step 4
```

The repository is public, so no login is needed. Nothing secret is stored in it.

The script checks Node.js and Caddy, creates a `sitespring` system user, installs the program to `/opt/sitespring`, keeps
the data in `/var/lib/sitespring/data`, writes the service and Caddy settings, and starts everything. It can be run again
for updates; the data and settings are kept.

**6. Create the Founder account yourself.** Connect over SSH and run this. You type the password; nothing is sent anywhere:

```bash
sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data \
  node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs founder you@example.com "Your Name"
```

**7. Check it.** Open `https://sitespring-yourname.duckdns.org/app/app.html` and sign in with the Founder account.

If the page does not open over HTTPS, read Caddy's log: `sudo journalctl -u caddy -n 100 --no-pager`. A message about
too many certificates or rate limits means Let's Encrypt has refused for now (see Choices); wait and check again.
The application's own log: `sudo journalctl -u sitespring -n 100 --no-pager`.

## Everyday tasks

- **Restart:** `sudo systemctl restart sitespring`
- **Update to a new version:** download the archive again and run `sudo bash deploy/install.sh sitespring-yourname.duckdns.org` from the new folder (step 5). The data is kept.
- **Change a client's password:** `sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs set-password client@example.com`
- **Backups:** written nightly at 03:30 to `/var/backups/sitespring/` (newest 14 kept). Log: `/var/log/sitespring-backup.log`.
  Run one now with `sudo /usr/local/sbin/sitespring-backup`.
- **Copy backups off the server.** The backups contain all customer data and sit on the same machine as the live data, so
  they protect against mistakes but not against losing the machine. Download the newest backup folder to a computer you
  control on a regular schedule. Where those copies go is your decision.
- **Restore from a backup:** `sudo systemctl stop sitespring`, copy `sitespring.sqlite`, `signing.key` and `files/` from
  the backup folder into `/var/lib/sitespring/data` (owned by `sitespring`), then `sudo systemctl start sitespring`.

## What is not covered yet

- Email: sign-up does not send email, and password reset is done by the Founder (as described above).
- Payments, the booking pages and the client portal are not part of this server.
- Monitoring and alerts beyond the logs above.
