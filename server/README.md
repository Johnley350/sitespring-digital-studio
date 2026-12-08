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
from other machines, which should only be done behind HTTPS.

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

## Tests

```bash
node --disable-warning=ExperimentalWarning --test server/test/server.test.mjs
```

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
- Hosting: GitHub Pages serves only static files, so it cannot run this server. The server needs a host that runs Node and
  keeps files between restarts, served over HTTPS. Choosing and paying for that host is a decision for the owner.
