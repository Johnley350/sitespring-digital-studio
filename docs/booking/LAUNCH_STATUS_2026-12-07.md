# Launch status, end of the 2026-12-07 session

## Verified in this session
- Full suite on `salon-booking`: **all suites pass** (exit 0), including the new CRM migration test (`test/sql/crm_apply_test.sh`).
- CRM migration 20261207: applies cleanly, applies twice, verification 12/12, behaviour 12/12 on scratch.
- Supabase backup export and restore check: fingerprint match, 16 of 16 rows (`SUPABASE_BACKUP_2026-12-07.md`).
- Live project read-only: healthy (Postgres 17), RLS enabled on all 10 public tables, 0 booking tables, CRM tables empty, 8 migrations applied. None of the repo migrations 20261206 to 20261210 is applied (the live `20261206001533` is a different migration).
- Email templates reviewed (SQL): "request received" says NOT confirmed; approval and rejection wording only after the business acts.

## Found and recorded, not changed (need your decision)
1. **Public contact email: DECIDED, keep `llan72403@gmail.com`** (no change).
2. **Email footer has no business contact details** (transactional wording only). Minor; add a contact line before real sends.
3. **Deposit wording: DONE at 25%** everywhere it applies: quote default (migration), quote form label, quote template, public `terms.html` section 5, the invoice split button (now "Split 25/75", 25% deposit and 75% balance), `docs/sales/06` and `docs/PAYPAL.md`. The pay page says "(deposit)" without a percentage, because invoices already split at 50% keep their stored amounts. Booking deposits are a separate arrangement: fixed dollar amounts per service (no percent field exists, so there is no 25% default to apply).
4. **Migration status:** 20261207 is unapplied in production and is in the runbook.
5. **Demo business `lumen-lace`: DECIDED A (internal demo, closed).** Hardened in this session: the 20261208 seed sets `booking_enabled = false`, so it stays closed even if 20261209 is skipped (verified: anonymous request returns `BOOKING_CLOSED`).
6. **20261210 (booking deposits):** reviewed separately in `MIGRATION_REVIEW_20261210.md`. Not approved. Deposits off by default. Needs a PayPal Sandbox proof and your decisions before approval.

## Not verified (cannot be done from this environment)
- PayPal Sandbox and Live: no network to PayPal from here; the Edge Function needs a Deno runtime that isn't installed here, so `index.ts` is reviewed by reading only.
- Resend and DNS: no network to the Resend API.
- The live GitHub Pages site: not on the fetch allowlist.
- Real iPhone, real client, real sign-in under row-level security.
