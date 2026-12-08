# SiteSpring server

The server runs the workspace (`app/app.html`) with real accounts, saved projects, file storage and permissions.
It uses only Node.js built-in modules (Node 22.13 or newer), so there is nothing to install and no paid service.

Data is kept in `server/data/` on the machine that runs the server:

- `sitespring.sqlite` — accounts, sessions, client profiles, projects, file records, inquiries
- `files/` — uploaded and exported files
- `signing.key` — secret used to sign download links

Back up that folder. Keep it out of git (it is listed in `.gitignore`).

## Run it

```bash
node --disable-warning=ExperimentalWarning server/server.mjs
```

Then open http://127.0.0.1:8080/app/app.html. Set `PORT` or `HOST` to change the address. `HOST=0.0.0.0` makes it reachable
from other machines, which should only be done behind HTTPS. Set `TRUST_PROXY=1` when a reverse proxy (such as Caddy, in
`deploy/`) is in front of the server, so sign-in limits count each visitor's own address from `X-Forwarded-For`.
Stopping the server (Ctrl+C, or SIGTERM from systemd) finishes requests in progress and closes the database.

## Create the Founder account

The Founder is made on the server computer. No sign-up or email is involved.

```bash
node --disable-warning=ExperimentalWarning server/cli.mjs founder you@example.com "Your Name"
```

The password is typed in hidden. The Founder signs in on the same workspace page and sees the Founder area.
The Founder account has no charges or subscription.

## Reset a client's password

There is no email service, so the Founder sets a new password from the server computer:

```bash
node --disable-warning=ExperimentalWarning server/cli.mjs set-password client@example.com
```

That account's other sign-ins end, and the client signs in with the new password.

## Back up

```bash
node --disable-warning=ExperimentalWarning server/cli.mjs backup /path/to/a/new/folder
```

This copies the database, the files folder and the signing key into a new folder. It works while the server is running.
Restoring means stopping the server, copying those three items back into the data folder, and starting it again.
The backup holds all customer data: keep copies somewhere other than the server computer.

## Tests

```bash
node --disable-warning=ExperimentalWarning --test server/test/server.test.mjs
node --disable-warning=ExperimentalWarning --test server/test/production.test.mjs
```

## Test a live site

The browser tests can run against a site that is already online, using the Founder account that exists there.
Run them from a computer that has Python, Playwright with Chromium (`pip install playwright`, then `playwright install chromium`),
and ffmpeg for the Cinematic Studio test. Type the Founder password in your own terminal; do not paste it into a chat.

```bash
export SITESPRING_HOSTED_URL=https://sitespring-yourname.duckdns.org
export SITESPRING_FOUNDER_EMAIL=you@example.com
read -rs -p "Founder password: " SITESPRING_FOUNDER_PASSWORD && export SITESPRING_FOUNDER_PASSWORD && echo
python3 server/test/browser/platform_app.py     # workspace: accounts, projects, files, permissions, all six services
python3 server/test/browser/homepage_inquiry.py  # homepage inquiry form
python3 server/test/browser/video_creator.py     # Cinematic Studio
```

Each run creates test records on the live site: a client account like `alice.<id>@example.test`, test projects and
uploaded files, and a test inquiry from "Dana Visitor <id>" (the <id> is different on each run). The Founder can delete
projects in the app; account deletion is not part of the app's listed features, so test accounts may remain. The
password-reset checks need the server computer, so they are listed as skipped on a live site.

These cover accounts, the table rules, optimistic saves, file storage, quotas, download links and the public pages.
Browser tests (they need Playwright and Chromium, and the Cinematic Studio test needs ffmpeg) run the real pages against
a new empty server:

```bash
python3 server/test/browser/platform_app.py   # workspace: all six services, files, account, Founder area
python3 server/test/browser/video_creator.py  # Cinematic Studio: photos, clips, music, a 15-second export
```

## What is and is not included

- Included: sign-up, sign-in, sign-out, password change, client profiles, projects for the six services, saving with
  conflict detection, file upload and download (10 MB files, 50 MB video and audio, 500 MB per client), private Founder
  files, the Founder area (status and price), project deletion by the Founder, and the public inquiry form.
- Not included: email (sign-up does not ask for confirmation, and password reset is done by the Founder as above),
  payments, the booking and portal pages (they still need a separate database), and any hosting.
- Hosting: GitHub Pages serves only static files, so it cannot run this server. The step-by-step setup for a server with
  HTTPS and a persistent disk is in `deploy/README.md`. Choosing the host and the domain is a decision for the owner.
