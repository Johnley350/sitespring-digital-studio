> **WITHDRAWN 2026-12-07.** PayPal has been removed from the SiteSpring scope. This document is kept for history only. See docs/ROADMAP.md and docs/PAYPAL_WITHDRAWAL.md. Do not apply or deploy anything described here.

# PayPal Business online payments (SANDBOX FIRST) - status: code written, NOT deployed, NOT tested against real PayPal

## How it works
1. Admin creates an invoice and sets it to **sent**. If the migration is applied, each invoice has a private `pay_token`; Admin shows **Copy pay link** (only when `pay-config.js` has an `apiBase`).
2. Customer opens `pay.html?t=<token>`, sees only invoice number, amount and status, and clicks **Pay with PayPal**.
3. The Edge Function creates a PayPal order. **The amount comes from the database, never from the browser.** The customer approves on PayPal.
4. On return, the browser only asks the server to capture. **A browser return never marks anything paid.**
5. PayPal sends webhooks. The function verifies the signature with PayPal (`verify-webhook-signature`), stores the event id (duplicates ignored), re-fetches the order from PayPal and cross-checks capture status, USD, amount and invoice id, then calls `record_online_payment()` (service role only). That single atomic, row-locked, idempotent function inserts the payment and marks the invoice paid.
6. Anything odd (amount mismatch, unknown order, second payment on a paid invoice, refund/reversal) is stored as **needs_review** and shown in Admin > Payments. Nothing is auto-refunded.

Manual **Mark paid** / **Refund** are unchanged. 25% deposits: draft invoice -> **Split 25/75** creates a 25% deposit invoice and a 75% balance invoice, each with its own pay link.

## Files
`supabase/migrations/20261206001534_paypal_online_payments.sql` (not applied), `supabase/functions/paypal-payments/{core.mjs,index.ts}` (not deployed), `pay.html`, `pay-config.js`, `admin.html` (gated changes), `test/paypal_core.test.mjs`.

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

---
## Sandbox setup, step by step (free; no payment, no live mode)
**A. PayPal sandbox app**
1. Go to developer.paypal.com and log in with your PayPal account (a normal free account is enough).
2. Open **Apps & Credentials**, switch the toggle at the top to **Sandbox**.
3. Click **Create App**. Name: `SiteSpring Sandbox`. Type: **Merchant**. Click **Create App**.
4. On the app page you will see **Client ID** and **Secret** (click Show). Keep this tab open; copy them straight into Supabase (section C). Do not paste them into chat, email or GitHub.
5. Left menu **Testing Tools > Sandbox Accounts**: PayPal auto-creates a **Business** (receiver) and a **Personal** (buyer) test account. Use the Personal one to pay. Its password is shown under account details ("View/Edit account"). These are fake accounts with fake money.

**B. Sandbox webhook** (on the same app page, scroll to **Webhooks**, **Add Webhook**)
1. Webhook URL: `https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/paypal-payments/webhook`
2. Select these events: Checkout order approved; Payment capture completed, denied, pending, refunded, reversed.
3. Save. Copy the **Webhook ID** shown (a short code). Do NOT use the "Webhooks Simulator": its fake events cannot pass signature verification and will be rejected, which is correct.

**C. Supabase secrets** (Supabase dashboard > project > **Edge Functions > Secrets > Add new secret**; or `supabase secrets set NAME=value` on your own computer)
| Secret name | Value |
|---|---|
| `PAYPAL_CLIENT_ID` | Client ID from step A4 |
| `PAYPAL_CLIENT_SECRET` | Secret from step A4 |
| `PAYPAL_WEBHOOK_ID` | Webhook ID from step B3 |
| `PAYPAL_ENV` | `sandbox` |
| `SITE_URL` | `https://johnley350.github.io/sitespring-digital-studio` |
Do not add `PAYPAL_LIVE_CONFIRM`. Do not add anything starting with `SUPABASE_` (provided automatically).

## Pre-deployment checklist
- [ ] Owner has approved applying the migration (additive only: 2 invoice columns, 4 payment columns, 2 new tables; every existing invoice gets a pay token and kind=full; no existing value changes).
- [ ] Be aware: once the pay link feature is on, any invoice in `sent`/`overdue` status becomes payable by whoever has its link. Existing real `sent` invoices only get a link if you copy it from Admin.
- [ ] Secrets in section C set (sandbox values only).
- [ ] Function deployed with JWT verification OFF (required so PayPal and customers can call it; every route validates itself).
- [ ] Function health: calling `status` with a bad token returns 400, not 503 (503 = missing secrets).
- [ ] Only then set `apiBase` in `pay-config.js` and push.
- [ ] Test with ZZ_TEST invoice only; clean up only ZZ_TEST rows afterwards (payments/invoices are protected by RESTRICT FKs, so cleanup must remove the payment, order and event rows first, and needs your approval).
