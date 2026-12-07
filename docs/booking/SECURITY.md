# Booking platform: security, privacy and abuse controls

## Who can do what
| Role | Can |
|---|---|
| Anyone (no login) | Read one business's public catalog; see open times; submit a request. Cannot read any table. |
| Staff | See and handle appointments of THEIR business only. |
| Owner | Staff powers plus services, prices, hours, settings, invite/remove staff, audit log, email queue, privacy tools, for THEIR business only. |
| Founder (admin role) | Everything, all businesses; the only one who can add/remove owners, pause a business, create businesses, list member emails. |

Owners and staff are NOT admins, so the existing CRM, invoices, payments and PayPal tables stay closed to them (tested: 269 SQL checks incl. a fingerprint of the existing tables' policies before/after).

## Controls and how they were verified
- **Tenant isolation**: every row has `business_id`; row level security and server-side checks. Cross-business read, create, modify, cancel and reschedule attempts are refused (SQL suite; mutation-tested so the tests fail when a rule is removed).
- **No account enumeration**: staff are added by one-time invitation codes (stored hashed, 20 hex characters, expire, work once, 10 guesses per hour per account, failures look identical). Member emails are Founder-only.
- **Audit log**: who changed prices, hours, settings, team and appointment status. Append-only (nobody, including the Founder, can edit through the API). Contains no customer names, emails or phones. Survives deletion of an account (actor becomes empty).
- **Spam and fake requests** (all enforced in the database, not the browser): honeypot field; max pending per email (default 3) and total (100); 6 requests/hour per visitor per business and 60/hour per business; duplicate (same email, date, time) refused; consent required. Visitor key is a business-scoped SHA-256 of the connecting address, kept per hour and deleted after 2 days; raw IPs are never stored.
- **Privacy**: consent time and notice version stored with each request; owner/Founder erase tools for one customer or for old finished records (open bookings are never erased); emails queued for erased customers are scrubbed; `bk_housekeeping()` removes old sent mail.
- **Account protection**: portal sign-out after 30 minutes idle; optional TOTP two-factor in the portal; accounts created only by the Founder; no direct table writes on appointments (only through checked functions).
- **Input safety**: all text shown by the widget and portals is inserted as text (tested with `<img onerror>` payloads); email subjects have newlines removed; the sender refuses malformed addresses.

## Known limits (honest list)
1. **Visitor throttling is best effort.** It relies on the connecting address header the Supabase gateway adds. If a visitor can forge it they evade the per-visitor limit, never the per-business hourly cap. Verify on the live project (step 6 of the checklist).
2. **A determined attacker can still exhaust a business's pending cap or hourly cap** (they then see "temporarily paused"). The owner can raise limits or reject requests in bulk. A CAPTCHA (e.g. Cloudflare Turnstile free plan) is the right next layer; it needs an external account and a small build.
3. **No email verification**: a request can carry someone else's email address, and when notifications are on that person may receive a "request received" email (bounded by the limits above). Verification links are the fix.
4. **Two-factor** screens are untested against a live Supabase project and depend on enabling MFA in the Supabase dashboard. An optional database rule can require 2-step for the Founder; not applied.
5. **The login library** is still loaded from a public CDN until you run the vendoring tool (`SUPPLY_CHAIN.md`).
6. **Legal documents** (privacy notice, terms, retention) are the client's decisions; templates only.
7. **Supabase hosting limits** (free-plan pausing, outages) are outside this code.

## Reporting a problem with a client's data
Pause the business (Founder > Businesses > Settings > Status: Paused) to stop the form immediately; the Activity tab shows what changed and when.

## Security review log (phase 3, December 2026)
Reviewed: every `bk_` function (all pin `search_path`, none executable by PUBLIC, only three by anon), every table (RLS on, anon has no table access, no direct write to audit/outbox/throttle), every policy, all front-end places that insert text into the page, the page security policies, and the email sender.
Findings and what was done:
| # | Finding | Action |
|---|---|---|
| 1 | The widget trusted the privacy and terms links from the database. The database only accepts https links, but the page did not re-check. | The widget now refuses anything that is not https (tested with a `javascript:` link and a mutation check). |
| 2 | The slot query compared computed timestamps, so it could not use an index range. | Added date bounds and two indexes. Measured: 2 ms per lookup with 60,000 bookings across 300 businesses either way, so this is protection for larger sizes, not a visible speed-up today. |
| 3 | Email sender compared the shared secret with `!==` and accepted any HTTP method. | Constant-time comparison, POST only, refuses secrets shorter than 24 characters. Not deployed. |
| 4 | Availability lookups (`bk_available_slots`, `bk_public_catalog`) are not rate limited. They only read data, but a flood costs database time. | **Not fixed.** Cloudflare or a Supabase plan with request limits is the right layer. See readiness report. |
| 5 | Owners can set their own notification address, so a malicious or careless owner could point emails at a third party. | Accepted: bounded by the daily cap and per-business limits, only about that owner's own customers' requests, no customer details beyond the subject. |
| 6 | The audit log is never trimmed. | Intentional for evidence. Size is small (one row per change). Owner decision on retention. |
No finding allowed one business to read or change another's data. Tests that failed when each protection was removed (mutation checks) are listed in `test/README.md`.

## Phase 3 review log (7 December 2026)
| # | Finding | Severity | Action |
|---|---|---|---|
| 7 | **Dry runs used up send attempts.** The sender's dry-run mode called the same function as a real run, which counts one attempt per look. Five dry runs (a scheduler every 5 minutes does that in 25 minutes) would have made every queued email permanently unsendable. | High for launch, found before any use | New read-only `bk_outbox_peek`; dry run refuses to run without it. Tested against a real queue: seven dry runs change nothing. |
| 8 | **The bookings screen silently lost the newest bookings.** It loaded every appointment oldest-first, and the Supabase API stops at 1000 rows, so a busy business (or the Founder with several clients) would stop seeing new requests with no error. | High at scale | Loads a bounded window (last 60 days onward, plus every waiting request), newest first, with an explicit limit, a period selector and a visible warning when cut. |
| 9 | **Re-running the phase 1 file after phase 2 would reinstall the old request function** (no consent, no spam limits), still callable by the public. | Medium (operator error) | Phase 1 now refuses to run when phase 2 is installed. Tested. |
| 10 | A business with no services published showed a form that could not work. | Low | The widget now shows the "not available, please call" message and disables every field. |
| 11 | The booking page showed a blank box while loading. | Low | "Loading booking form..." message. |
Also verified in phase 3: all 42 status changes (6 starting states x 7 targets) behave exactly as documented; finished bookings can never be reopened.
