# Booking deposits with PayPal: how it works, what is proven, what you must do

STATUS: **built and tested against a stand-in for PayPal. Never run against real PayPal, not even the Sandbox** (this workspace has no network and no credentials). Deposits are OFF for every business. Nothing is applied or deployed. Existing PayPal invoice/CRM features were not touched.

## How a deposit works
1. A service can have a deposit (`deposit_cents`) set by the owner. The amount is always read from the database; the browser never sends an amount.
2. After the customer submits a request for such a service, they get a private pay link (`book-pay.html?t=<64-hex token>`). The token lives in a table nobody can read directly.
3. "Pay with PayPal" asks our Edge Function `bk-payments` to create the order. The customer approves at PayPal. Returning to our page is **not** proof of payment.
4. The server captures the order at PayPal itself, then verifies: status COMPLETED, `custom_id` = this appointment, USD, exact amount. Only then is the booking marked paid. A mismatch, duplicate or payment for a cancelled booking is stored as **needs review** (never lost, never auto-refunded).
5. A signed PayPal webhook is a backup path (signature checked with PayPal's verify API, events de-duplicated).
6. Refunds: only the business owner or the Founder (login verified by Supabase Auth), amount reserved before PayPal is called, idempotency key per refund, so a double click cannot refund twice.
7. Unpaid pending holds expire via `bk_pay_expire_unpaid()` (**you must schedule it**, like `bk_housekeeping`).
The appointment is never "confirmed" by payment: the business still approves it.

## What was proven (stand-in PayPal, scratch Postgres)
SQL: 354 checks (isolation, phase 2, payments; was 351 before the fail-closed payment tests were added); apply/verify/rollback of the payments migration (16); service logic 14 subtests (order, capture, wrong amount, wrong custom_id, duplicate capture, replayed webhook, bad signature, refund full/partial/over, concurrent double refund, unauthorized refund); sandbox script logic 3; browser UI 40 (pay page, widget deposit labels, refund screen). These prove our logic and the request shapes we believe PayPal accepts. **They do not prove real PayPal accepts them.**

## What you must do (each step yours; secrets typed by you in the dashboard, never in chat)
| # | Step | Why / access |
|---|---|---|
| 1 | Create a PayPal **Developer** account (free) and a **Sandbox** REST app; note it creates a sandbox *business* (merchant) and *personal* (buyer) test account | Needs your PayPal login. Sandbox only: no real money |
| 2 | Supabase, Edge Functions, Secrets: `PAYPAL_ENV=sandbox`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `SITE_URL` (the exact site address), later `PAYPAL_WEBHOOK_ID`. Per-business accounts: same names with suffix `__<ACCOUNT>` | Least privilege: only the sandbox app's keys |
| 3 | On your computer run `PAYPAL_CLIENT_ID=... PAYPAL_CLIENT_SECRET=... node test/paypal_sandbox_live.mjs`; open the printed link, pay with the sandbox **buyer** account | This is the first real contact with PayPal. It refuses to run unless sandbox. Send me the PASS/FAIL lines only |
| 4 | Approve me to apply `20261210` (runbook) and deploy `bk-payments` with **verify_jwt OFF** (customers are not logged in; refunds verify the login inside the function) | Deployment approval |
| 5 | PayPal dashboard: create a sandbox webhook to `https://<project>.supabase.co/functions/v1/bk-payments/webhook` with events `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `.DENIED`, `.PENDING`, `.REFUNDED`, `.REVERSED`; put its id in `PAYPAL_WEBHOOK_ID` | Webhook signature check cannot work without it |
| 6 | Set `pay-config.js` `bookingApiBase` to `https://<project>.supabase.co/functions/v1/bk-payments` (one-line commit on `salon-booking`) | Page is inert until set |
| 7 | Schedule `select public.bk_pay_expire_unpaid();` every 15 minutes | Releases unpaid holds |
| 8 | Founder enables deposits for ONE test business in `bk_pay_settings`; run an end-to-end sandbox booking, a webhook replay and a refund | Final sandbox proof |
| 9 | **Live money is a separate decision.** Requires `PAYPAL_ENV=live` plus `PAYPAL_LIVE_CONFIRM=YES_I_APPROVE_LIVE_PAYMENTS`, live keys, and all items below decided | Not before steps 1 to 8 pass |

## Known limits (honest)
- Chargebacks/`REVERSED` events are flagged for review, not handled automatically. There is no payee-account check, no deposit emails, and the Founder dashboard has no payments overview yet.
- PayPal fees are charged to the merchant; refunds may not return fees. Wording is OWNER DECISION.
- **OWNER DECISION:** who is merchant of record (each client's PayPal vs yours), refund policy per business, whether SiteSpring may hold client funds (it does not in this design: each business uses its own PayPal account via the `__ACCOUNT` secrets). Get legal/tax advice before taking live money for clients.
- Real supabase-js, sign-in and RLS under real tokens remain untested here.
