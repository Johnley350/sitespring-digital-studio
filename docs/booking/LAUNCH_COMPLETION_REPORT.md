# SiteSpring launch completion report (Mon 2026-12-07)

**Verdict: development work for all six items is finished and tested. The platform is NOT launched and NOT proven against the real world.** Nothing was applied to Supabase, merged, deployed, emailed or paid. The live Supabase project was never touched. Every item below needs a step only you can do.

Full automated suite on the final commit: all suites pass (see table at the end).

## 1. PayPal booking payments
| Completed (tested here) | Needs your access | Ready for your approval |
|---|---|---|
| Server-side order creation, capture, amount/currency/booking verification, duplicate protection, idempotent refunds (owner/Founder only), webhook with signature check, unpaid-hold expiry, deposit UI, refund screen, migration `20261210` with rollback and verify script, sandbox script for your computer | **Real Sandbox was NOT run**: no network or credentials here. You need a PayPal Developer sandbox app (free), enter its keys into Supabase secrets yourself, run `node test/paypal_sandbox_live.mjs`, create the webhook | Apply `20261210` and deploy `bk-payments` (verify_jwt off) after sandbox passes. **Live money is a separate later decision** (needs explicit confirm secret) |
Details and every step: `PAYPAL_BOOKING_PAYMENTS.md`. Honest gaps: chargebacks only flagged; real PayPal behaviour unverified; merchant-of-record is your decision.

## 2. Supabase backup and recovery
| Completed | Needs your access | Ready for approval |
|---|---|---|
| `scripts/backup_db.sh`: read-only dump, row counts, private file, restores into a throwaway **local** database and compares every table; refuses non-local targets and never prints the connection string. **Tested: 8/8**, including the full booking schema (24 tables, policies, auth foreign keys) | Your database connection string typed into your own terminal (read access is enough; never paste in chat); `pg_dump` installed; your plan's backup features (Dashboard, Database, Backups) | Run it once before migrations. Backups do not include Edge Function secrets or Storage |
Plan facts are as stored from Supabase docs (daily backups on paid plans, point-in-time recovery is a paid add-on); re-check the dashboard. No plan change was made or is needed.

## 3. Production database migrations
| Completed | Needs your access | Ready for approval |
|---|---|---|
| `20261208` and `20261209` reviewed again; runbook updated for three migrations, backup script, order, verify scripts (use `post_apply_checks_payments.sql` after `20261210`), rollbacks. SQL tests: 351 isolation/phase-2/payments checks, apply+verify+rollback, rollback suite | Your explicit "yes" and Supabase SQL editor (project owner); the live isolation test with throwaway accounts | Apply `20261208`, then `20261209`, verify 10/10, live isolation test. `20261210` only if taking deposits |
Runbook: `PRODUCTION_APPLY_RUNBOOK.md`.

## 4. Real email provider
| Completed | Needs your access | Ready for approval |
|---|---|---|
| Resend and Brevo sender with queue, retries, caps, **Resend idempotency key (no duplicate on retry)**, dry-run; `test/email_provider_live.mjs` sends ONE message to an address you choose; secrets list and staged test plan | Free provider account; a domain you control for SPF/DKIM DNS records; API key entered by you in Supabase secrets | Deploy `bk-send-notifications`, schedule it, then the staged tests. **No customer email without your approval.** Never run yet against a real provider; "handed to provider" is not "delivered" |
Doc: `EMAIL_PROVIDER_REQUIREMENTS.md`.

## 5. Privacy policies and Terms
| Completed | Needs your decision | Ready for approval |
|---|---|---|
| `scripts/build_business_legal.mjs` builds a business's privacy notice and terms from facts the owner supplies; refuses unless every required fact is present and the OWNER marked it approved; owner text printed verbatim and escaped; drafts are marked `noindex`; tested 9/9. No legal wording was invented | Every legal fact per client (name, contact, retention, rights text, governing law, cancellation and refund policy, who reviewed), lawyer review, SiteSpring's own wording for payments | The generator and pages once a business supplies and approves its facts |
Full OWNER DECISION list and the proposed (not applied) change to SiteSpring's "does not take payments" lines: `LEGAL_PAGES_AND_APPROVALS.md`.

## 6. GitHub merge, deployment and launch verification
| Completed | Needs your access | Ready for approval |
|---|---|---|
| Branch reviewed; vendoring script re-reviewed (`--check` currently fails as expected because vendoring has not been run); merge and deploy checklist updated with the new files; `scripts/smoke_test.sh` (read-only, 21 checks, also inside the suite) | Run vendoring on your computer (needs internet); GitHub Pages settings (the GitHub CLI here is not signed in); real iPhone tests | Merge `salon-booking` into `main` through a pull request, then deploy and run the smoke test. Gates in `MERGE_AND_DEPLOY_CHECKLIST.md` |

## Not proven anywhere yet
Real PayPal; real email delivery; real supabase-js, sign-in and row-level security under real tokens; real iPhone; a real client end to end; legal sufficiency.

## Suggested order for you
1. Back up (`backup_db.sh`). 2. Approve migrations 1 and 2 and the isolation test. 3. Vendoring on your computer. 4. Email test to yourself. 5. PayPal sandbox. 6. Legal facts for the first client. 7. Merge, deploy, smoke test, iPhone, supervised first client.
