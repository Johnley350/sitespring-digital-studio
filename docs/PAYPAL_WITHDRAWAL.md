# PayPal withdrawal: dependency register

Decision (2026-12-07): PayPal is removed from the SiteSpring scope. No PayPal work is planned, and no payment provider is activated without the Founder's approval.

This register records what depends on PayPal, what was changed, and what was deliberately left alone. Nothing was deleted from the database or from git history.

## Production (Supabase project jyzogizsoobgoipsuxkm), read-only checks on 2026-12-07

- Recorded migration history: 8 versions, none PayPal-specific.
- Tables, functions, policies and event triggers: no PayPal object exists. Catalog fingerprint in `test/sql/expected/production_fingerprint.tsv`.
- Edge functions: none deployed (`list_edge_functions` returned an empty list). So no PayPal function is reachable.

Impact of withdrawal on production: none. Nothing running depends on PayPal.

## Unapplied PayPal-specific database files

| File | What it would create | Depends on | Action |
|------|----------------------|------------|--------|
| `supabase/migrations/20261206001534_paypal_online_payments.sql` | `paypal_orders`, `paypal_webhook_events`, a `payments.provider` constraint, PayPal capture RPC | none | Bannered WITHDRAWN. Never applied, so nothing to drop. |
| `supabase/migrations/20261210_booking_payments.sql` | `bk_pay_settings`, `bk_pay_tokens`, `bk_paypal_events`, `bk_pay_*` functions for booking deposits | 20261209 | Bannered WITHDRAWN. Never applied. |
| `supabase/migrations/20261211_booking_hold_expiry.sql` | Deposit-hold expiry run log and functions | 20261210 (`bk_pay_settings`, `bk_pay_expire_unpaid`) | Bannered WITHDRAWN. Never applied. |

Impact: none on production. Booking deposits and deposit-hold expiry cannot run without these files, which is the intended result.

## Applied payment objects: NOT PayPal, kept

These are the manual invoice-payment objects already in production. They record cash, bank or card payments entered by the Founder. They are not PayPal-specific and must not be deleted.

- Tables: `payments`, `invoices` (applied through the recorded migrations)
- Functions: `record_invoice_payment(uuid, text)`, `refund_invoice_payment(uuid, text)`, `guard_payment_integrity()`, `guard_invoice_integrity()`

## Code kept in the repository, not deployed, not in the active plan

- `supabase/functions/paypal-payments/` (Edge Function, not deployed)
- `supabase/functions/bk-payments/` (booking deposits, not deployed)
- `pay.html`, `pay-config.js`, `book-pay.html` (customer pay pages)
- `docs/PAYPAL.md`, `docs/booking/PAYPAL_*.md`
- `test/paypal_core.test.mjs`, `test/paypal_sandbox_live.mjs`, `test/paypal_sandbox_script.test.mjs`, `test/fake_paypal.mjs`, `test/bk_payments.test.mjs`, `test/browser/payments_ui.py`, `test/sql/payments.sql`, `test/sql/payments_apply_test.sh`, `test/sql/expiry_test.sh`

## What was changed

- The PayPal migrations and PayPal docs now carry a WITHDRAWN banner. No content was removed.
- `test/run_all.sh`: six PayPal or deposit suites are commented out with a WITHDRAWN marker. 24 suites stay active.
- `test/sql/run.sh`: the deposit step (20261210 and `payments.sql`) runs only with `WITH_DEPOSITS=1`. Isolation still passes: 278 of 278 with and without the production-shaped stand-in.

## Cleanup still to do (requires a separate, explicit task)

- `admin.html` still has PayPal panels and a "copy pay link" action. They are inert in production because the PayPal tables and the `pay_token` column do not exist. Remove them when the shared dashboard is rebuilt.
- `portal.html` and `booking-widget.js` still reference the booking pay pages.

## Honest limits

- No PayPal credentials were created, stored or tested in this change.
- Supabase Edge Function secrets were not inspected. The API used does not list secrets.
