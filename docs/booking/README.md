# SiteSpring booking platform: what it is and what is proven

A reusable appointment-request system SiteSpring can install on many client websites. Each client business has its own services, prices, hours, staff and customer data, separated by the database itself. Customers send **requests**; the business approves, rejects or reschedules them. It is not a payment system and it does not guarantee a time until the business approves.

Status of this branch (`salon-booking`): **code, migrations, tests and docs are ready. NOTHING is applied to the live database, merged, or deployed.** Every live step is in `LAUNCH_CHECKLIST.md` and needs the Founder's approval.

## What exists

| Capability | Where | How it was verified |
|---|---|---|
| Customer flow: pick service, date, open time, enter contact details, consent, submit | `booking-widget.js` | Real browser against the real SQL functions on a scratch PostgreSQL (`test/e2e`, 25 checks) plus 42 browser checks |
| Ready-made booking page per business: `book.html?b=<web name>` (no client website needed; share a link or QR code) | `book.html`, `book.js` | 16 browser checks incl. 390px phone layout, 44px touch targets, unsafe-link and bad-slug cases |
| Per-business services, prices, hours, capacity, lead time, horizon | tables `bk_services`, `bk_hours`, `bk_businesses` | SQL suite |
| No double booking (capacity per business, locked) | `bk_request_appointment`, `bk__slots` | SQL suite and a parallel-request test |
| Business isolation (owner/staff see only their own business; Founder sees all) | row level security + checked functions | 265 SQL checks, mutation-tested |
| Owner/staff portal: sign in, approve/reject/reschedule/complete/cancel | `portal.html`, `booking-admin.js` | Browser tests (stubbed login library) |
| Owner self-service: services and prices, hours, team invitations, settings, activity, privacy tools, embed code | `booking-manage.js` | Browser tests (stubbed login library) + SQL rules |
| Founder: overview of all businesses (waiting requests, upcoming, setup gaps), one-call onboarding, pause a business, add owners | `admin.html` > Businesses | Browser tests + SQL rules |
| Audit log (who changed what, never customer details) | `bk_audit_log` | SQL suite |
| Spam protection: honeypot, per-visitor and per-business hourly limits, per-email and total pending caps, duplicate-request block, consent | `bk_request_appointment`, `bk_throttle` | SQL suite + end-to-end |
| Email notifications | `bk_outbox` queue + `supabase/functions/bk-send-notifications` | Queue contents tested with real SQL; sender logic tested with a fake provider. **No real email has ever been sent.** See `NOTIFICATIONS.md` |
| Two-factor sign-in for the portal (TOTP) | `portal.js` | Screens tested against a stub. **Not tested against a live Supabase project** |
| Privacy tools: erase one customer, erase old records, no raw IPs stored | `bk_erase_customer`, `bk_anonymize_old` | SQL suite |
| Rollback of phase 2 only, or of everything | `supabase/rollback/` | Scratch database, including data and fingerprint checks |

## What does NOT exist yet (be honest with clients)
- No email or text goes out until the Founder connects an email provider (`NOTIFICATIONS.md`). Until then customers see "request received" on the page only.
- No CAPTCHA and no email-address verification. The protections above reduce abuse but a determined attacker can still fill a business's pending queue up to its limits, and someone can type another person's email address into the form. Both are listed in `SECURITY.md` with the recommended next step.
- No online payment or deposit for bookings, no calendar sync, no customer cancellation link, no SMS.
- Privacy notice, terms and retention periods are the CLIENT's decisions (templates are provided, marked OWNER DECISION).
- The portal's password reset is "contact SiteSpring". Only the Founder creates accounts.

## Two ways to give a client booking
1. **Booking page** (fastest): send the client `https://YOUR-SITE/book.html?b=their-web-name`. It shows their name, services and prices and nothing from other clients. The owner sees this link in Manage business > Website embed.
2. **Embed** on the client's own site (below).

## Embedding on a client website
Preferred (no markup to copy): 
```html
<link rel="stylesheet" href="https://YOUR-SITE/booking-widget.css">
<div data-bk-widget="client-slug"></div>
<script src="https://YOUR-SITE/supabase-config.js"></script>
<script src="https://YOUR-SITE/booking-widget.js"></script>
```
The form builds itself from that business's own data. Services, prices and hours are never hard-coded on the client's page. Restyle with CSS variables in `booking-widget.css`. If the site has a Content-Security-Policy it must allow those two scripts, the stylesheet, and `connect-src` to the Supabase project URL. A working example is `docs/booking/dropin-example.html`; `widget-example.html` shows the copy-the-markup alternative.

## Files
`LAUNCH_CHECKLIST.md` (approvals and manual steps) · `ONBOARD_CLIENT.md` · `NOTIFICATIONS.md` · `SECURITY.md` · `PRIVACY_NOTICE_TEMPLATE.md` · `MULTI_TENANT.md` (architecture and isolation proof) · `SUPPLY_CHAIN.md` (hosting the login library yourself)
