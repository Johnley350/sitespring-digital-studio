# Booking platform: security, privacy and abuse controls

## Who can do what
| Role | Can |
|---|---|
| Anyone (no login) | Read one business's public catalog; see open times; submit a request. Cannot read any table. |
| Staff | See and handle appointments of THEIR business only. |
| Owner | Staff powers plus services, prices, hours, settings, invite/remove staff, audit log, email queue, privacy tools, for THEIR business only. |
| Founder (admin role) | Everything, all businesses; the only one who can add/remove owners, pause a business, create businesses, list member emails. |

Owners and staff are NOT admins, so the existing CRM, invoices, payments and PayPal tables stay closed to them (tested: 255 SQL checks incl. a fingerprint of the existing tables' policies before/after).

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
