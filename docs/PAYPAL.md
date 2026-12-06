# PayPal Business online payments (SANDBOX FIRST) - status: code written, NOT deployed, NOT tested against real PayPal

## How it works
1. Admin creates an invoice and sets it to **sent**. If the migration is applied, each invoice has a private `pay_token`; Admin shows **Copy pay link** (only when `pay-config.js` has an `apiBase`).
2. Customer opens `pay.html?t=<token>`, sees only invoice number, amount and status, and clicks **Pay with PayPal**.
3. The Edge Function creates a PayPal order. **The amount comes from the database, never from the browser.** The customer approves on PayPal.
4. On return, the browser only asks the server to capture. **A browser return never marks anything paid.**
5. PayPal sends webhooks. The function verifies the signature with PayPal (`verify-webhook-signature`), stores the event id (duplicates ignored), re-fetches the order from PayPal and cross-checks capture status, USD, amount and invoice id, then calls `record_online_payment()` (service role only). That single atomic, row-locked, idempotent function inserts the payment and marks the invoice paid.
6. Anything odd (amount mismatch, unknown order, second payment on a paid invoice, refund/reversal) is stored as **needs_review** and shown in Admin > Payments. Nothing is auto-refunded.

Manual **Mark paid** / **Refund** are unchanged. 50% deposits: draft invoice -> **Split 50/50** creates a deposit invoice and a balance invoice, each with its own pay link.

## Files
`supabase/migrations/20261206_paypal_online_payments.sql` (not applied), `supabase/functions/paypal-payments/{core.mjs,index.ts}` (not deployed), `pay.html`, `pay-config.js`, `admin.html` (gated changes), `test/paypal_core.test.mjs`.

## Backend required
GitHub Pages cannot receive webhooks or keep secrets. Backend = Supabase Edge Function (free tier). Webhook URL (after deploy): `https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/paypal-payments/webhook`, deployed with JWT verification OFF (routes validate themselves).

## Secrets/config (set privately with `supabase secrets set` or the Supabase dashboard, never in chat or git)
`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_ENV=sandbox`, `SITE_URL=https://johnley350.github.io/sitespring-digital-studio`. Live additionally needs `PAYPAL_LIVE_CONFIRM=YES_I_APPROVE_LIVE_PAYMENTS`; without it the function refuses to run in live mode. `SUPABASE_SERVICE_ROLE_KEY` is provided automatically to Edge Functions. Only after deployment, put the function URL in `pay-config.js` (public, not secret).

## Steps to sandbox testing (owner)
1. PayPal Developer dashboard (free): create a Sandbox app; copy client id/secret into Supabase secrets yourself.
2. Create a sandbox webhook pointing at the function URL with events CHECKOUT.ORDER.APPROVED, PAYMENT.CAPTURE.COMPLETED/DENIED/PENDING/REFUNDED/REVERSED; copy its Webhook ID into the secret.
3. Approve applying the migration and deploying the function (ask Claude).
4. Send a ZZ_TEST invoice, pay with a sandbox buyer account, confirm it flips to paid exactly once; replay the webhook from the PayPal dashboard and confirm no duplicate.
## Before live
Update Terms/Privacy/payment wording (they currently say the site does not take online payments), disclose PayPal fees/refund policy, decide who bears fees, owner approval, then a separate explicit go-live decision.

## Tests so far
Offline only (mock PayPal + in-memory DB): 15 Node tests; migration SQL run inside a rolled-back transaction on production (nothing persisted); pay.html browser tests with mocked API. **No real PayPal sandbox call has been made.**
