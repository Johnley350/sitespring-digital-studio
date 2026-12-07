# Vendoring review, merge to main, deployment and real-iPhone test

STATUS: **none of this has been done.** Merge and deploy each need your explicit approval. The site is GitHub Pages and deploys only from `main`; everything so far lives on `salon-booking` (HEAD is recorded in `LAUNCH_REPORT.md`).

## 1. The vendoring script, reviewed (`scripts/vendor-supabase-js.mjs`, 53 lines, Node 18+, no dependencies)
**What it does:** downloads `@supabase/supabase-js@2.45.4` from the npm registry, checks the tarball's SHA-512 equals the integrity value the registry publishes, extracts the browser build to `vendor/supabase-js/2.45.4/supabase.js` (+ `LICENSE`, `SOURCE.txt` with the hashes), rewrites `admin.html`, `index.html` and `portal.html` to load that file, and removes jsDelivr from their Content-Security-Policy. It computes everything first and writes only if every step succeeded. `--check` (offline) verifies the file still matches `SOURCE.txt` and that no page loads jsDelivr.

**My review findings**
| # | Finding | Meaning |
|---|---|---|
| 1 | Same version as the CDN pages use today (2.45.4) | No behavior change from upgrading; do not upgrade in the same step |
| 2 | The integrity check proves the download matches what the npm registry advertises | It protects against a corrupted or tampered download. It cannot detect a malicious version published to npm itself: that is the normal npm trust model |
| 3 | `.gitignore` does not exclude `vendor/` (checked) | The vendored file will be committed |
| 4 | Only the three pages that load the library are rewritten; `book.html`, `pay.html` and the demo pages load no third-party script | Correct. After the script, `--check` must say OK |
| 5 | The script picks the package's `jsdelivr`/`unpkg` entry or `dist/umd/supabase.js`. The pages today ask jsDelivr for `supabase.min.js` (jsDelivr minifies on the fly) | **Not proven offline** that the extracted file is byte-for-byte equivalent in behavior. A real browser check is mandatory (step 1d) |
| 6 | **The test suites use a stand-in for this library, never the real one** | Real sign-in, `rpc`, `.or()` filters, `updateUser` and MFA calls are unproven until step 1d and the live isolation test. This is a launch risk, not a detail |
| 7 | 4 automated tests (fake registry): good download, tampered download aborts, unreachable registry, `--check` catches a modified file | Passing (4/4) |

**Run it (on your computer, in a clone; needs internet and Node 18 or newer)**
```
git fetch origin
git checkout salon-booking
git pull --ff-only
node --version                                  # v18 or newer
node scripts/vendor-supabase-js.mjs             # expect: "Vendored vendor/supabase-js/2.45.4/supabase.js (NNNNN bytes). Tarball integrity verified..."
node scripts/vendor-supabase-js.mjs --check     # expect: "OK: vendor/supabase-js/2.45.4/supabase.js matches SOURCE.txt; no page loads third-party script"
git status                                      # expect ONLY: admin.html index.html portal.html changed, vendor/ added
git diff admin.html index.html portal.html      # expect per page: one <script src=...> line and ' https://cdn.jsdelivr.net' removed from the CSP. Nothing else
cat vendor/supabase-js/2.45.4/SOURCE.txt        # expect a line "registry tarball integrity (verified): sha512-..."
```
**1d. Real-browser check** (still on your computer): `python3 -m http.server 8000`, open `http://localhost:8000/portal.html` and `/admin.html`. The sign-in form must appear, the browser console must show no red errors, and no "blocked by Content Security Policy" message. Sign in to `admin.html` with your Founder account and open Dashboard, Clients, Invoices (this is your live CRM). **Stop and tell me if anything is red.**

Then: `git add vendor admin.html index.html portal.html`, commit, `git push origin salon-booking` (**never** to `main`). Tell me, and I will pull it, review the diff and re-run the full suite.

## 2. Merge-to-main checklist (do in this order; each needs approval)
**Gate (all must be true before merging)**
- [ ] Backup taken and migrations applied and verified (`PRODUCTION_APPLY_RUNBOOK.md` steps 1 to 8: all 10 verify rows `ok`)
- [ ] Live isolation test passed with real accounts (step 9)
- [ ] Vendored library committed, `--check` OK, real-browser check done (section 1)
- [ ] Supabase auth settings decided and applied (`SUPABASE_SECURITY_CHECKLIST.md`, A and B)
- [ ] Full test suite green on the exact commit to be merged
- [ ] You have read the list of live files this changes (below)

**What a merge changes on the live site (diff of `main..salon-booking`: 60 files, +4037 / -40, from 18 commits at the time of writing)**
| Existing live file | Change (reviewed line by line) |
|---|---|
| `admin.html` (your CRM/Founder page) | Adds two scripts, a "Bookings" and "Businesses" nav entry **only when the booking tables exist**, two dashboard numbers, CSS for the new screens, a phone-width nav that wraps, and one bounded query for those numbers. The CRM, invoice, payment and PayPal code is not edited (one existing click-handler line was only re-wrapped across two lines). If the migrations are not applied, the booking parts stay hidden (tested) |
| `demo/salon/index.html`, `script.js`, `styles.css` | **Behavior change:** today the live demo salon form is a pretend form ("Nothing you type here is sent, stored or booked"). After the merge it is wired to the real booking database through the new widget, so anything a visitor types would be stored. It stays closed ("online booking unavailable") until a real privacy link is set for `lumen-lace`. **OWNER DECISION:** keep the demo closed (recommended until you have a real, approved privacy notice for it), or point it at your own notice. Until then the old demo experience is simply gone |
| `supabase/README.md`, `docs/salon/README.md` | Documentation |
| New: `book.html/js/css`, `portal.html/js/css`, `booking-*.js/css`, `scripts/`, `supabase/migrations|rollback|verify|functions|templates`, `test/`, `docs/booking/` | Nothing runs on the live site until these pages are opened; SQL and the email function are only files |
Do it as a **pull request** (not a direct push) so GitHub shows you the same diff: `salon-booking` into `main`, review "Files changed", then merge.

## 2b. Added since that list was written (launch-completion phase)
New live-site files if merged: `book-pay.html` (customer deposit page; inert until `pay-config.js` `bookingApiBase` is set), `legal/` (generator input examples only; no live pages until a business is approved), `pay-config.js` (empty config), `portal.html` (loads pay-config.js), `booking-widget.js` (second public read call `bk_deposit_info`; older databases answer 404 and the widget copes), `booking-admin.js` (payment labels, refund button). Everything else is SQL/functions/scripts/tests/docs. Gate additions: if you will NOT take deposits yet, migration `20261210` and `bk-payments` need not be applied or deployed; the widget and pages work without them.

## 3. Deployment and smoke test (after the merge)
0. **Automated, read-only:** `bash scripts/smoke_test.sh https://johnley350.github.io/sitespring-digital-studio --expect-vendored` (also tested against a local server inside `test/run_all.sh`). It GETs every page, checks CSPs, `noindex` on the pay page, no secret-looking text, vendored library served and no jsDelivr. It changes nothing.
1. GitHub, Settings, Pages (I cannot check this: the GitHub CLI here is not signed in): confirm the source is `main` and watch the deployment finish (about a minute). Hard-refresh to avoid a cached copy.
2. Open `/` (public site): inquiry form still loads. Open `/admin.html`: sign in, CRM intact, Businesses and Bookings appear.
3. Founder, Businesses, **New business**: create `ZZ_TEST Salon` with a privacy link you control (an https page that says "test"). Copy the owner code.
4. Open `/book.html?b=<its web name>`: book a `ZZ_TEST` appointment, then approve it in the portal, then use Privacy tools to erase it. Then delete or pause the test business.
5. Confirm the demo salon: `/demo/salon/` shows the unavailable message (expected) or opens only if you set a real privacy link.
6. Check Supabase logs for errors; run Security Advisor once more.
**Roll back the site:** on GitHub revert the merge commit (`git revert -m 1 <merge sha>` on `main`); Pages redeploys the previous site. The database changes are additive and can stay; to remove them use the rollback scripts (they delete booking data).

## 4. Real-iPhone test (mandatory; desktop emulation is not a substitute)
Everything so far was measured in a desktop browser resized to phone width. None of it has been seen on a real iPhone. Record the model and iOS version, use **Safari** first (Chrome on iPhone is also WebKit but check once), on Wi-Fi and again on cellular. Use test businesses only.

| # | Role / screen | What to do | Pass if |
|---|---|---|---|
| 1 | Customer, `book.html?b=...` | Open from a link; tap Service, Date; tap a time; fill the form | Tapping a field does **not** zoom the page; the date picker works; time buttons are easy to tap; no sideways scrolling |
| 2 | Customer | Tick consent, tap the privacy link | Link opens the business's real page; coming back keeps what you typed |
| 3 | Customer | Submit; then try with Airplane mode on | Success shows a reference code and says the request is not confirmed yet; offline shows a clear error and keeps your input |
| 4 | Customer, embedded widget | Open the client's page that embeds it | Same behavior inside the host page; fonts and spacing not broken |
| 5 | Owner, sign in | Sign in; rotate to landscape and back; lock and unlock | Stays signed in; layout adapts; nothing hidden behind the notch or home bar |
| 6 | Owner, Bookings | Filter; approve; reject; reschedule (pick a new time) | Cards are readable with labels; buttons tappable; dialog fits the screen and the keyboard does not hide the Save button |
| 7 | Owner, Manage, **Opening hours** | Edit a day's times | No sideways scroll; two time fields per day fit; Save works |
| 8 | Owner, Manage, other tabs | Services (add/edit), Team (invite), Settings (privacy link), Embed (Copy), Privacy tools (download a customer file, erase) | Forms fit; Copy works or shows the selected text; the downloaded file opens or saves (iOS may open JSON in a tab: acceptable, note what you see) |
| 9 | Owner, Account security | Change password; set up two-factor with an authenticator app; sign out and in with a code | Both work with the real Supabase (never tested against the real service before) |
| 10 | Staff | Sign in as staff | Can approve/reject; **cannot** see Manage settings, team or the on/off switch; Founder page refuses |
| 11 | Founder, `admin.html` | Sign in; all menu items visible without sideways scroll; All businesses; New business; copy the invite code | Cards readable; dialog usable; CRM screens still usable |
| 12 | Display | Dark mode; larger text size; Low Power mode | Readable, no clipped buttons |

Record for each: pass / fail, screenshot, iOS version. **Any fail on rows 1, 3, 6, 9, 10 or 11 is a launch blocker.** Send me the results and I fix, retest and re-run the suites.

## 5. Supervised launch
Launch with **one friendly client**, you watching: check the Activity tab, the Supabase logs and the email provider dashboard daily for a week; keep the rollback scripts and the pre-launch backup file to hand; do not onboard a second client until a full week is clean.
