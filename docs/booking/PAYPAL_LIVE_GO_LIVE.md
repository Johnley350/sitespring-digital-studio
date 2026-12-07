# PayPal LIVE: prepare now, activate only on your explicit approval
STATUS: **live payments are OFF and stay off.** No live key exists in this project, `PAYPAL_ENV` is sandbox, and the function refuses live mode unless a second secret `PAYPAL_LIVE_CONFIRM=YES_I_APPROVE_LIVE_PAYMENTS` is also set by you. No new processor or bank link is involved: money goes from the customer's PayPal to YOUR existing PayPal Business account, which you already own.

## Linking your existing Business account to a Live REST app (you do this; no secret goes in chat)
1. Go to developer.paypal.com and **log in with the PayPal Business account itself** (the app is owned by whichever account you log in with, so this is the association).
2. Apps & Credentials, switch the toggle to **Live** (not Sandbox). If Live is not offered, PayPal is asking the account to finish verification or business details: complete that inside PayPal; I cannot do it.
3. Create App: name `SiteSpring Booking Live`, type Merchant. Enable only **Accept payments / Orders**; leave other features off.
4. Copy the Live Client ID and Secret **only into Supabase** (Edge Functions, Secrets). Do not store them anywhere else. Keep the Sandbox values saved elsewhere privately so you can switch back.
5. Live app, Webhooks: add `https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/bk-payments/webhook` with the same six events as sandbox; the new webhook id goes in the secret `PAYPAL_WEBHOOK_ID` (it is different from the sandbox one).
6. Do **not** yet change `PAYPAL_ENV` or add `PAYPAL_LIVE_CONFIRM`. Those two are the activation switch.

## Activation gate (all must be true; then you say "approved: activate live payments")
- [ ] Sandbox: every Stage A and Stage B test passed on real PayPal
- [ ] Backup taken and migrations 20261208/09/10 applied and verified
- [ ] Refund policy, merchant of record and privacy/terms for the first business approved by you (and lawyer)
- [ ] A **payee check** added (see below) and tested
- [ ] First live test is YOUR OWN $1 deposit on a test service, refunded immediately from the refund screen, confirmed in PayPal's Activity
## Known gap to close before live (I will do it when you approve)
The service verifies amount, currency and booking id but does not yet verify that the capture was paid to YOUR merchant account id. With one account this is low risk; I will add it as a secret `PAYPAL_MERCHANT_ID` check so a mismatch goes to "needs review".
## Switching live off again
Delete `PAYPAL_LIVE_CONFIRM` (or set `PAYPAL_ENV=sandbox`) in Supabase; deposits then stop. Per business, the Founder can also turn deposits off in `bk_pay_settings`.
## Existing PayPal invoice features
Untouched. This integration uses separate secrets and a separate function, so it cannot change how your CRM invoices work.
