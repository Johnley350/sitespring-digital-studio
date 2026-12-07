# Phase 3 report: final launch preparation (7 December 2026)
Branch `salon-booking`. Work continued from the newest commit (the requested start point `2c593b9` is an ancestor of it, so nothing was rewound). **Production, Supabase, deployment, email and paid services were not touched.** Everything below ran on a scratch local PostgreSQL, a local browser and fake providers.

## 1. What was inspected
- All 40+ `bk_` database functions, 9 tables, every access policy and every grant (who can run or read what, as anon, signed-in user, service role).
- Front end: widget, booking page, owner portal, management screens, Founder bookings view: every place text is put on the page, every link, every loading, empty and error path.
- Email: queue contents, the sender logic, the Supabase function entry point, dry-run behaviour.
- Migrations and rollbacks: re-running, ordering, data survival, existing CRM/invoice/payment objects.
- Documentation and the launch checklist for accuracy against the code.
- Hostile input (injection strings, oversized values, odd dates, null bytes) against every public function.
- Scale: the screens' data loading and a 300-business, 60,000-booking load check.

## 2. What was found and fixed
| # | Problem | Why it mattered | Fix |
|---|---|---|---|
| 1 | **Dry runs used up email send attempts** | A scheduler in dry-run mode (as the guide recommends first) would, after 5 runs, have made every queued email permanently unsendable. Nothing would have shown an error. | New read-only `bk_outbox_peek`; dry run refuses to run without it; tested on a real queue (7 dry runs change nothing). Mutation-checked. |
| 2 | **Bookings screen silently dropped the newest bookings past 1000 rows** | Loaded all bookings oldest first; the API stops at 1000. A busy client, or several clients under the Founder, would stop seeing new requests with no error. | Bounded window (60 days onward + every waiting request), newest first, explicit limit, period selector, visible "cut off" warning. |
| 3 | **Re-running the phase 1 file over phase 2** would reinstall the old request function (no consent, no spam limits) and leave it public | One careless re-run silently removes the protections | Phase 1 refuses to run when phase 2 exists. Tested (rollback scenario 4). |
| 4 | Business with no services showed a dead form | Confusing for customers | Clear "not available, please call" message and all fields disabled. |
| 5 | Booking page blank while loading | Looks broken on slow phones | "Loading booking form..." message. |
| 6 | Full-rollback script missed a new function | Caught by the rollback test before use | Fixed. |
| 7 | Earlier (same day): widget trusted privacy links, sender secret compare, slot query bounds | See `SECURITY.md` | Fixed, tested. |
Also confirmed: a failing browser check used to be reported as success (fixed earlier), and old scratch test stubs lacked a newer query method (test tooling only, not product).

## 3. Test results (latest `test/run_all.sh`: ALL SUITES PASS)
| Suite | Result |
|---|---|
| PayPal core / vendoring tool | 16 / 4 pass |
| Email sender logic (fake provider) | 10 pass |
| Email queue + sender on a real scratch database (new) | pass: queue content, 7 dry runs change nothing, daily cap, 5-attempt retry limit, no key in stored errors, sender functions closed to anon and signed-in users |
| SQL isolation, phase 2, scale, overview, transitions, hostile input | **269 pass, 0 fail** |
| Rollback scripts (phase 2 only, full, re-apply, phase-1-over-phase-2 refused) | all pass, CRM/invoice/payment rows and policies identical before/after |
| Booking widget | 42/42 |
| Founder bookings view | 33/33 |
| Portal + multi-business | 33/33 |
| Management screens | 70/70 |
| Booking page + phone layout | 16/16 |
| Error / empty / loading states (new) | 16/16 |
| End-to-end: real widget + real SQL functions | 25/25 |
| Earlier CRM / PayPal / salon / XSS browser suites | all pass |
Coverage added this phase: 42 status-transition pairs (booking creation, approval, rejection, cancellation, completion, reschedule rules), 27 hostile-input calls, 5 scale checks, business isolation re-run on every suite.
Known weak spots in the tests: the scale timing test cannot tell old from new slot queries at this size; browser tests use a stand-in for the login library; the REST layer is a stand-in.

## 4. Remaining security risks (honest list)
1. Nothing has run against live Supabase: real tokens, gateway headers, auth settings, multi-factor.
2. Visitor throttling depends on a connecting-address header; if forgeable, only the per-business cap protects you.
3. No CAPTCHA, no email verification; availability/catalog lookups are not rate limited.
4. A business's owner chooses the notification address (low risk, capped).
5. Failed emails stop after 5 tries with no alert; the owner must look at Activity.
6. Login library still loads from a public CDN until vendored.
7. Single Founder account; two-step for it is optional and not enforced.
8. Supabase plan limits and free-plan pausing are outside this code.
9. The portal shows the raw text of unexpected database errors to signed-in staff (not to the public).

## 5. Not verified live (do not rely on these until tested)
Signing in and out with real accounts; row-level security under real tokens; two-factor enrolment and challenge; the visitor-address header; sending any email through Resend or Brevo (request format, domain verification, delivery); the scheduled sender; free-plan behaviour; the vendoring script on the real library; GitHub Pages serving the new pages and their security policy.

## 6. Exact manual steps before launch
Steps marked (YOU) cannot be done by me; steps marked (APPROVE) I can do after you approve them. Order matters.
1. (YOU) Run `node scripts/vendor-supabase-js.mjs` on your computer, then `--check`; send me the result.
2. (YOU) Decide the Supabase plan (pausing, backups). Download a CRM backup from Admin > Backup.
3. (APPROVE) Apply `20261208_booking_multitenant.sql`, then `20261209_booking_phase2.sql`, once each, in that order. Never re-run the first afterwards.
4. (APPROVE) Live isolation test with throwaway accounts: two businesses, two users; confirm A cannot see B; confirm anon cannot read tables; confirm the visitor-address header is present; then I remove the test data.
5. (YOU) Supabase dashboard: sign-ups OFF, MFA ON, strong passwords. Create the first owner's account.
6. (APPROVE) Merge `salon-booking` into `main` (this deploys). Then one ZZ_TEST booking, approve, erase.
7. (OPTIONAL, APPROVE) Email: create a Resend or Brevo account yourself, add the secrets yourself, then approve deploying the sender; run a dry run first, then one real test to yourself.
8. (CLIENT) Each client supplies the privacy notice link, terms and retention decision (OWNER DECISION).
9. Recommended: pilot with one friendly client for two weeks before selling widely; add CAPTCHA and an alert for failed emails before scale.
The older CRM migration `20261207` and the PayPal sandbox secrets remain separate pending items.


> Superseded by `FINAL_LAUNCH_REPORT.md` (7 Dec 2026).
