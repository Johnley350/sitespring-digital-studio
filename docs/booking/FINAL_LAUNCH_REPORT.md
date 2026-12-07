# SiteSpring Booking — Final Launch Report

Branch `salon-booking`. Written 7 December 2026.
Nothing has been applied to live Supabase, merged, deployed or sent. Project `jyzogizsoobgoipsuxkm` was not touched.

## Recommendation: READY WITH EXPLICIT BLOCKERS — not ready to launch today

Development is finished and every automated suite passes. Production is **not** ready until the blockers in section 3 are cleared. They need you (access, credentials, approvals, legal decisions) or a real device. Do not treat this as launch approval.

## 1. The eight requested items

| # | Item | Result | Where |
|---|------|--------|-------|
| 1 | Demo salon privacy-link inconsistency | **Explained, not weakened.** The preview shows the demo salon open only because it carries a placeholder (`https://example.invalid/privacy`). As seeded, the demo salon has **no** link and is **closed** (tested on a fresh DB). The privacy rule is database-enforced and unchanged. | `LAUNCH_CHECKLIST.md`, `rollback_test.sh` seed check |
| 2 | Migrations and safe apply procedure | Both migrations now run in one transaction with prerequisite guards. Tested: refusals, all-or-nothing, failure on the last statement. Read-only post-apply script (10 checks). Runbook with backup and recovery table. | `PRODUCTION_APPLY_RUNBOOK.md`, `supabase/verify/post_apply_checks.sql` |
| 3 | Supabase security checklist | Written, each item labelled "from docs" or "not verified". | `SUPABASE_SECURITY_CHECKLIST.md` |
| 4 | What each business owner must provide | Per-business worksheet. All legal content is marked OWNER DECISION. | `BUSINESS_LEGAL_INFO_REQUIRED.md` |
| 5 | Real email provider | Five honest states; dry-run is never described as sent. Requirements and a staged test plan. Queue wording now says "handed to email service" and notes inbox delivery cannot be confirmed. | `EMAIL_PROVIDER_REQUIREMENTS.md` |
| 6 | Vendoring script and merge checklist | Reviewed (7 findings), exact commands, merge gate, diff review of `main..salon-booking` (60 files; CRM/PayPal/invoice code untouched). | `MERGE_AND_DEPLOY_CHECKLIST.md` |
| 7 | Deployment and real-iPhone checklist | 12-row iPhone test table, deploy smoke test, supervised launch plan. | `MERGE_AND_DEPLOY_CHECKLIST.md` |
| 8 | Re-run tests | All 15 suites pass (section 4). | below |

## 2. Bugs found and fixed this pass (each has a regression test)

| Bug | Root cause | Fix | Test |
|-----|-----------|-----|------|
| Owner shown and treated as staff | Bookings screen kept every membership row it could see (owners can see all rows of their business) | Keep only the signed-in user's own row | role tests in portal/management suites |
| Opening Hours and forms overflowed on phones | Fixed-width table and nav | Responsive table, wrapping nav | phone-width audit at 320/360/390 px |
| Business with no privacy link could take bookings | Gate missing | Database refuses (`BOOKING_CLOSED`), catalog returns closed; owner warning banner | SQL + widget + Founder tests |
| Founder dashboard loaded every booking | Unbounded query | Bounded to pending or recent, max 1000, "+" on KPI when capped | scale tests (1500 old rows; 1200 pending) |
| Test stub hid that bug | Stub logged `.or()` and `.limit()` but did not apply them | Stub now applies both | all browser suites |
| Booking reference code collision | 8 hex characters on a unique column: a real collision gave the customer an error | Retry up to 5 times with a fresh code | forced-collision SQL test, mutation-checked |
| Migrations were not atomic | No transaction | `begin/commit` plus guards | rollback scenario 5 |
| Owners had no way to change password or answer a data-access request | Missing tools | Change-password form (12 to 72 characters); download one customer's data | 6 password and 5 export checks |
| Constraints looked broken in tests | Fixtures used 1-character names | Kept the constraints; fixed fixtures; added tests | constraint tests |

## 3. Remaining blockers and tasks (every one needs you)

**A. Production database**
1. Choose the Supabase plan. Free: project pauses and automatic backups are not stated in the docs. Pro: daily backups (7 days), leaked-password protection, MFA enforcement. PITR is a paid add-on (about $100/month). *(Spend decision.)*
2. Take and confirm a backup, then **approve** applying `20261208_booking_multitenant.sql`, then `20261209_booking_phase2.sql`, using the runbook.
3. After applying, run the verify script (all 10 rows must show `t`).
4. Run a live isolation test with two real throwaway accounts: A cannot see B; anon cannot read tables; visitor-address header present.

**B. Supabase dashboard settings** (you apply them): sign-ups off, confirm email, anonymous sign-ins off, password length, MFA, custom SMTP decision. See the checklist.

**C. Each client's legal information (OWNER DECISION)**
5. Real HTTPS privacy-policy link and terms for every business before it opens. SiteSpring's own `privacy.html` and `terms.html` are drafts for the inquiry form and must not be used as a client's booking policy.
6. Decide the demo salon: keep closed, pause, or delete.
7. Have a lawyer review the privacy and terms text. I cannot give legal advice.

**D. Email**
8. Choose a provider, create the account, verify the domain (SPF/DKIM). You enter the API key as a secret yourself; do not paste it in chat.
9. Deploy the function (note the JWT setting), schedule it, and run the staged tests. Until then no email is sent.

**E. Merge and deploy**
10. Run the vendoring script on your computer and confirm real sign-in in a real browser.
11. Approve the merge to `main` and the deploy (GitHub Pages deploys only from `main`).

**F. Real devices and supervised launch**
12. Complete the 12-row real-iPhone test.
13. Launch with one client and watch for a week.

## 4. Test results (7 Dec 2026, scratch Postgres 16 and headless Chromium)

| Suite | Result |
|-------|--------|
| PayPal core | 16 pass |
| Vendoring tool | 4 pass |
| Email sender core | 10 pass |
| Email queue + sender (fake provider) | pass |
| SQL isolation + phase 2 | 277 pass / 0 fail |
| Rollback scripts | all pass |
| Post-apply verify on fresh install | 10/10 |
| Booking widget | 42/42 |
| Founder bookings | 33/33 |
| Portal + multi-business | 33/33 |
| Owner management screens | 70/70 |
| Per-business booking page + mobile | 16/16 |
| Error / empty / loading states | 16/16 |
| Phone-width audit (320/360/390) | pass |
| End-to-end (real widget + real SQL) | 25/25 |

Key tests were mutation-checked (broken on purpose, suite failed as it should).

## 5. Security and tenant isolation

- Row-level security on every `bk_*` table. Isolation suite covers cross-business reads and writes by owners, staff, anonymous and unrelated users.
- Anonymous visitors can call only the catalog and request functions; they cannot read tables.
- Booking requests are rate limited per visitor and per business, with a honeypot, duplicate detection and recorded consent.
- Audit log holds no email addresses (tested). Email queue does not leak internal notes (tested).
- Existing PayPal, CRM and invoice code is untouched (diff reviewed).

## 6. What is NOT verified (be careful)

- The **real supabase-js library** and **real Supabase auth, MFA and RLS under real tokens** are not exercised. All browser suites use an in-memory stub; the SQL suites use real Postgres but simulated roles. Only the live isolation test (blocker 4) and the iPhone test close this.
- Vendored library file is not proven equivalent to the CDN build offline.
- No real email has been sent; no provider is verified.
- Preview artifact is a demonstration with stand-in data, not the product.

## 7. Known gaps (accepted for a supervised pilot, not for wide sale)

No CAPTCHA; no email verification of customers; no self-service password reset (owners must contact SiteSpring); MFA not enforced; GitHub Pages cannot set security headers; no delivery or bounce tracking; data exports are not audit-logged; audit log and email outbox grow without a trim on the audit log; one shared Supabase project means one outage affects every client.

## 8. Verdict

**READY WITH EXPLICIT BLOCKERS.** Safe for a supervised pilot with one friendly client after blockers 1 to 13. **Not ready** to sell widely.
