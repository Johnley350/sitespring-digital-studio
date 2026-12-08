# Put SiteSpring online

Total time: about 20 minutes. Everything costs nothing: an Oracle Always Free server and a DuckDNS address.

## 1. Oracle server (in your browser)

1. Go to cloud.oracle.com and create a free account. If Oracle asks for a card to verify your identity, enter it yourself. Do not upgrade to a paid account.
2. Open **Compute → Instances → Create instance**.
3. **Image:** Canonical Ubuntu 24.04.
4. **Shape:** click *Change shape* → **Ampere** → **VM.Standard.A1.Flex**. Set **2 OCPUs** and **12 GB** memory. The shape should show the *Always Free-eligible* label.
5. **Networking:** keep the default. Make sure *Assign a public IPv4 address* is on.
6. **SSH keys:** choose *Generate a key pair for me* and download the **private key** file. Keep it on your computer. Never send it to anyone.
7. Click **Create**. When the state says *Running*, copy the **Public IP address**.
8. Open the instance's **Subnet → Security Lists → Default Security List → Add Ingress Rules**. Add two rules, each with source CIDR `0.0.0.0/0`, protocol TCP, and destination port `80` (first rule) and `443` (second rule).

## 2. DuckDNS address (in your browser, free)

1. Go to duckdns.org and sign in with a free account (Google, GitHub or similar).
2. Under *sub domains*, type a name such as `sitespring-yourname` and click **add domain**.
3. In the *current ip* box for that name, enter the **Public IP address** from step 1.7, then click **update ip**.

Your address is `sitespring-yourname.duckdns.org` (use your own name).

## 3. Install (one command, on the server)

Connect to the server from your computer. The instance page in Oracle shows the exact command; it looks like this (the key path is where you saved the key):

```bash
ssh -i ~/Downloads/YOUR-KEY-FILE ubuntu@PUBLIC-IP
```

Then paste this one line. Replace the address at the end with yours, then press Enter:

```bash
cd ~ && curl -fsSL https://github.com/Johnley350/sitespring-digital-studio/archive/refs/heads/workspace-server.tar.gz | tar -xz && sudo bash sitespring-digital-studio-workspace-server/deploy/bootstrap.sh sitespring-yourname.duckdns.org
```

It takes a few minutes. It installs Node.js 22 and Caddy (HTTPS), opens the web ports, and starts SiteSpring. At the end it prints the address when the site is online.

## 4. Create the Founder account (on the server)

Run this on the server, with your own email and name. You will be asked for a password; type it, nothing shows, press Enter:

```bash
sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs founder YOUR-EMAIL "YOUR NAME"
```

Then sign in at `https://sitespring-yourname.duckdns.org/app/app.html` with that email and password.

## 5. Live tests (on your own computer)

These run the full browser test suites against the live site and create test accounts there. You will be asked for the Founder password, typed hidden. The Cinematic Studio test needs `ffmpeg`: install it once with `brew install ffmpeg` (macOS) or `sudo apt install ffmpeg` (Ubuntu).

On macOS or Linux, run this in Terminal. On Windows, run it in WSL (Ubuntu). From any folder; the script downloads what it needs:

```bash
cd ~ && curl -fsSL https://github.com/Johnley350/sitespring-digital-studio/archive/refs/heads/workspace-server.tar.gz | tar -xz && bash sitespring-digital-studio-workspace-server/server/test/browser/run_live.sh https://sitespring-yourname.duckdns.org you@example.com
```

The last line says `ALL LIVE TESTS PASSED`, or lists the failing checks.

## Everyday tasks (on the server)

- **Status:** `sudo systemctl status sitespring`
- **Logs:** `sudo journalctl -u sitespring -n 100 --no-pager`
- **Update to a new version:** run step 3 again. Your data is kept.
- **Back up now:** `sudo /usr/local/sbin/sitespring-backup`. Backups are written every night at 03:30 to `/var/backups/sitespring/` (the newest 14 are kept). **Copy them to your computer regularly:** they hold all customer data, and they sit on the same server as the live data.
- **HTTPS not working:** check that the DuckDNS address shows this server's IP and that the Oracle ports 80 and 443 are open (step 1.8). Caddy's log: `sudo journalctl -u caddy -n 50 --no-pager`. A message about certificate limits means Let's Encrypt is refusing for now (its limit is shared by DuckDNS users); wait and check again.
- **Reset a client's password:** `sudo -u sitespring env SITESPRING_DATA_DIR=/var/lib/sitespring/data node --disable-warning=ExperimentalWarning /opt/sitespring/server/cli.mjs set-password client@example.com`

## What is in this folder

| File | Purpose |
|---|---|
| `bootstrap.sh` | The one-command install (step 3): Node.js, Caddy, firewall, then `install.sh` |
| `install.sh` | Installs the program, the service, the Caddy site settings and the nightly backup |
| `sitespring.service` | Runs SiteSpring at boot, stops it cleanly, restarts it after a failure |
| `Caddyfile` | HTTPS for the address, passing requests to SiteSpring on 127.0.0.1:8080 |
| `sitespring.env.example` | Server settings. No passwords or keys |
| `backup.sh` | The nightly backup |

## Not included

Email (sign-up does not send email; the Founder resets passwords), payments, the booking pages and the client portal.
