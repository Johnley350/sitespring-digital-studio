# Production readiness report: SiteSpring booking platform
Branch `salon-booking`. Written 6 December 2026. **Verdict: ready for a supervised pilot with one friendly client once the approvals below are given; NOT ready to sell widely.** Nothing has been applied, merged, deployed or sent.

## 1. Summary table
| Area | State | Evidence |
|---|---|---|
| Customer booking (service, date, time, contact, consent, request) | Complete in code | 25 end-to-end checks of the real widget against the real database functions; 42 widget checks |
| Per-business booking page | Complete in code | `book.html?b=slug`, 16 checks at 390px and desktop |
| Owner/staff portal | Complete in code | 24 + 26 + 54 browser checks (against a stand-in login library) |
| Founder dashboard (overview, onboarding, pause, team, settings) | Complete in code | SQL rules tested; screens tested against a stand-in |
| Isolation between businesses | Strong in tests | 269 SQL checks, mutation-tested; no cross-business path found in review |
| Spam protection | Good, not complete | Rate limits, caps, honeypot, duplicates, consent. No CAPTCHA, no email verification |
| Audit log, privacy tools | Complete in code | SQL suite |
| Email notifications | Queue works; sending unproven | Sender logic tested with a fake provider only |
| Two-factor sign-in | Screens only | Untested against live Supabase |
| Existing CRM, invoices, PayPal | Unchanged | Fingerprint test of existing tables and policies; PayPal core 16 tests |
| Rollback | Tested | Phase 2 only and full, on a scratch database |

## 2. What was done in this phase
1. Security review of all database functions, tables, policies, front-end text insertion points, page security policies and the email sender (log in `SECURITY.md`). Six findings; three fixed, one accepted, one documented, one needs an external layer.
2. Standalone booking page per business, so a client can start taking requests without touching their website.
3. Founder overview: one database function returns per-business counts (waiting, upcoming, services, team, last request, setup gaps) so the Founder sees which clients need attention without loading anyone's appointments.
4. Mobile: 44px touch targets, 16px text so phones do not zoom, full-width submit, three-column time grid, checked at 390px.
5. Scale: date-bounded slot query, two indexes, scale tests (30,000 bookings), and a one-off load check: 306 businesses and 60,000 bookings give a 0.18 s overview and a 2 ms availability lookup on a laptop-class scratch database.
6. Sender hardened (constant-time secret check, POST only, minimum secret length).
7. Test harness bug fixed: browser suites now fail the run on any failed check (an earlier 41/42 had been reported as PASS).

## 3. Multi-business and scaling assessment
- **Isolation**: every row carries its business; policies and checked functions enforce it; the public page can only name one business at a time. Adding the 100th client is the same one-form step as the 2nd.
- **Capacity**: bookings for one business are serialised by a per-business lock (no double booking, no effect on other businesses). Hourly counters are one row per business and visitor-hour.
- **Measured**: see item 5 above. Real traffic on Supabase will be dominated by network and plan limits, not these queries.
- **Growth points to watch**: audit log and outbox grow without bound (housekeeping trims sent mail and old counters, not the audit log); the Founder overview is linear in business count (fine to a few hundred, then paginate); one shared Supabase project means one outage or pause affects every client.
- **Not done**: per-client custom domains for the booking page, per-client branding beyond CSS variables, calendar sync, SMS, payments for deposits, a customer cancellation link, a customer-facing "my bookings" page.

## 4. Known risks (ranked)
1. **Nothing has been run against live Supabase.** Gateway headers (visitor throttling), authentication, 2-step sign-in, row level security under real tokens and the REST layer are all stand-ins here. The live isolation test (checklist step 6) is the gate.
2. **Unthrottled read functions** (catalog, availability): cheap but unlimited. Mitigation needs Cloudflare or a paid Supabase limit.
3. **No CAPTCHA / email verification**: a determined attacker can fill a business's hourly or pending cap, or type someone else's address.
4. **Single point of failure**: free-plan Supabase projects can pause when idle. Decide on the plan before selling (checklist step 2).
5. **Supply chain**: the login library still loads from a public CDN until the vendoring script is run on your computer.
6. **Legal**: privacy notice, terms, retention are owner decisions; templates are not legal advice.
7. **Email provider request shapes are unverified live.** Expect small fixes at first send.
8. **Single Founder account** is the root of trust; 2-step for it is optional and not enforced.

## 5. Test results (latest `test/run_all.sh`)
PayPal core 16; vendoring tool 4; email sender 10; SQL 277 pass / 0 fail; rollback scripts all pass; post-apply verify 10/10; widget 42/42; Founder bookings 33/33; portal and multi-business 33/33; management screens 70/70; phone-width audit pass; booking page 16/16; states 16/16; queue+sender integration pass; end-to-end 25/25. Weakness: the scale timing test cannot distinguish old and new slot queries at this size.

## 6. What still needs YOUR approval or action (nothing below has been done)
| # | Step | Who |
|---|---|---|
| 1 | Run the vendoring script on your computer (`SUPPLY_CHAIN.md`) | You |
| 2 | Decide the Supabase plan (pause risk, backups) | You |
| 3 | Approve applying `20261208_booking_multitenant.sql` then `20261209_booking_phase2.sql` to the live database (CRM migration `20261207` is a separate, older approval) | You approve, I apply |
| 4 | Approve a live isolation test with throwaway accounts, then its cleanup | You approve |
| 5 | Supabase dashboard: public sign-ups off, MFA on, strong passwords | You |
| 6 | Approve merging `salon-booking` into `main` (this deploys) | You |
| 7 | Email (optional): create the provider account, set secrets yourself, approve deploying the sender and scheduling it | You |
| 8 | Per client: privacy notice, terms, retention (owner decisions) | Each client |
| 9 | PayPal sandbox secrets (older item), unrelated to booking | You |
## 7. Recommended order for a first sale
Pilot with one friendly client for two weeks: apply migrations, live isolation test, merge, no email, booking page link only, watch the Founder overview daily. Then decide on email, CAPTCHA and plan upgrade before selling to more clients.


> Superseded by `FINAL_LAUNCH_REPORT.md` (7 Dec 2026), which has the current counts and the full blocker list.
