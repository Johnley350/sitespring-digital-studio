# Migration review: 20261210 booking deposits with PayPal

**Status: reviewed, NOT approved, NOT applied.** This is separate from the approval request for 20261207, 20261208 and 20261209 (see `MIGRATION_REVIEW_2026-12-07.md`). Nothing here should be applied until the Founder approves it on its own, after the prerequisites in section 8 are met.

File: `supabase/migrations/20261210_booking_payments.sql` (274 lines, one transaction). Rollback: `supabase/rollback/20261210_booking_payments_down.sql`. Verification: `supabase/verify/post_apply_checks_payments.sql` (12 checks).

## 1. Summary

Adds optional deposits for booking requests, paid through PayPal. Deposits are OFF for every business by default (`bk_pay_settings.deposits_enabled = false`). The migration inserts no rows, replaces no existing function, and touches no CRM, invoice, payments or PayPal-invoice object. Its only effect on the existing booking flow, while deposits are off, is that each new booking gets `payment_status = 'none'` from a trigger.

## 2. Exact objects

| Kind | Objects | Notes |
|---|---|---|
| Tables (new, 5) | `bk_pay_settings`, `bk_pay_tokens`, `bk_payments`, `bk_refunds`, `bk_paypal_events` | `bk_pay_tokens` has no policies and no grants: only functions read it. `bk_paypal_events` is service role only. |
| Columns (new, 4) | `bk_services.deposit_cents` (nullable, $1.00 to $1,000.00); `bk_appointments.deposit_cents`, `payment_status` (default `'none'`), `paid_at` | Booking tables only. |
| Triggers (new, 2) | `bk_deposit_ins` (BEFORE INSERT on `bk_appointments`: sets the deposit from the database); `bk_deposit_tok` (AFTER INSERT: creates a private pay token when a payment is awaited) | Neither trigger changes anything when deposits are off. |
| Functions (new, 14) | `bk__deposit_trg`, `bk__deposit_tok_trg`, `bk_deposit_info`, `bk_pay_token`, `bk_pay_get`, `bk_pay_order_created`, `bk_pay_order`, `bk_pay_fail`, `bk_pay_record`, `bk_pay_can_refund`, `bk_pay_refund_reserve`, `bk_pay_refund_recorded`, `bk_pay_refund_release`, `bk_pay_expire_unpaid` | All new names (checked against the 20261208 and 20261209 function lists: no overlap). |
| Policies (4) | `bk_paysettings_select` (owners), `bk_paysettings_write` (Founder only), `bk_payments_select` (owners), `bk_refunds_select` (owners) | Owners cannot change `pay_account` or switch deposits on. |
| Indexes (2) | `bk_payments_one_paid` (unique: one completed payment per booking), `bk_payments_biz_idx` | |

**Privileges after apply**
- `anon`: may run exactly two new functions, `bk_deposit_info` (service names and deposit amounts for businesses that have deposits on) and `bk_pay_token` (returns a private pay token only for a matching booking reference and email). With the original three booking functions, `anon` can run exactly five.
- `authenticated`: may read the three payment tables under RLS (owners see their own business). Insert, update and delete on `bk_pay_settings` only, and only for the Founder (`is_admin()`).
- `service_role` (the Edge Function only): may run the ten payment functions and read or write the payment tables.

## 3. Money path (design, as written)

- The amount is always the stored service deposit. The browser never sends an amount.
- `bk_pay_record` is idempotent per PayPal capture id. A wrong amount, wrong currency, second payment, or payment on a closed booking is stored as `needs_review`. The money is never discarded.
- Refunds reserve the amount first (row lock), so two clicks cannot refund more than was paid. PayPal refund ids are recorded once.
- Live PayPal requires `PAYPAL_ENV=live` **and** `PAYPAL_LIVE_CONFIRM=YES_I_APPROVE_LIVE_PAYMENTS` in the Edge Function (`core.mjs` returns `LIVE_NOT_APPROVED` otherwise).

## 4. Dependencies

- **Requires 20261208 and 20261209 applied first.** The migration refuses to run otherwise (guard at lines 14 to 17).
- **Edge Function `bk-payments`:** written, tested against a fake PayPal, **not deployed**. Needs your approval to deploy and your PayPal Sandbox credentials entered yourself as Supabase secrets.
- **Scheduling:** `bk_pay_expire_unpaid()` releases unpaid holds, but nothing calls it yet. No scheduled job is installed.
- **Independent of** 20261207 (CRM), the live invoice flow and the PayPal invoice flow (`20261206_paypal_online_payments.sql`, not applied; see section 7 of the 20261207 to 20261209 review).

## 5. Risks

| Risk | Level | Status and mitigation |
|---|---|---|
| The money path has never run against real PayPal, not even the Sandbox | **High until tested** | Stand-in tests only (fake PayPal). Required before enabling: one Sandbox booking, one webhook replay and one refund, run by you or with your approved credentials. |
| `index.ts` (Edge Function entry) has only a **partial** type-check: no Deno here and npm is blocked. `tsc` 7.0.2 passes with labelled shims for Deno and supabase-js (`test/edge/typecheck_partial.sh`). A mutation check confirms the checker flags injected errors. Not checked: Deno's real types, the real supabase-js types, and runtime behaviour. | Medium | `core.mjs` (the logic) is tested by node. Run `deno check` on `index.ts` before deploy. |
| `bk_pay_token` throttle failed open when no client address was present (`bk__visitor_key` returns null and the check was skipped) | Was low; **fixed in this migration** | Now fails closed: a lookup with no client address returns nothing, and one address is capped at 30 lookups per hour. Tests: isolation suite (354 of 354, includes "no client address means no token" and "after 30 lookups, refused even with correct details"), payments apply suite, `bk_payments.test.mjs`. Mutation check: restoring the old line makes exactly the no-address test fail. |
| Unpaid deposit requests stay `pending` (holding capacity) until `bk_pay_expire_unpaid` is scheduled | Medium (business, not money) | **Prepared, not applied:** `20261211_booking_hold_expiry.sql` (own review: `MIGRATION_REVIEW_20261211.md`). Needs pg_cron enabled in the Supabase dashboard before it can schedule anything. Until then, unpaid holds are not released automatically. |
| A release can cancel a booking whose PayPal order is still open; a capture that arrives afterwards is kept and flagged `needs_review` (`BOOKING_CLOSED`), not lost | Low | Known edge, documented in `HOLD_EXPIRY_SCHEDULE.md`. Money is never dropped; a Founder must resolve the flagged payment. |
| Rollback deletes payment records (accounting history) | High if used | Refuses while any real payment exists, unless the records are exported and an explicit confirmation is set. Money already taken stays taken; rollback never contacts PayPal. |
| Chargebacks and reversals are flagged for review, not handled automatically | Known limit | Already documented in `PAYPAL_BOOKING_PAYMENTS.md`. |
| Owners can read their business's payment rows | By design | Owners see amounts and statuses for their own bookings only. |

## 6. Rollback

- File: `supabase/rollback/20261210_booking_payments_down.sql`. Single transaction, no cascade. Phases 1 and 2 stay installed.
- Removes 5 tables, 14 functions, 2 triggers, 4 columns. Touches no CRM, invoice or PayPal-invoice object, and no booking, service or hour rows.
- **Refuses** while any payment is not `created` or `failed`, unless the records are exported first and the confirmation is set in the same session (`bk.i_have_exported_payments`).
- Before any rollback with real money involved: back up, export `bk_payments`, `bk_refunds` and `bk_paypal_events`, then decide with the Founder.

## 7. Verification (scratch databases, this session)

| Check | Result |
|---|---|
| Apply, verify and rollback of 20261210 on the scratch database (suite: "payments migration apply, verify, rollback") | Pass in the final suite run (rc=0) |
| `post_apply_checks_payments.sql`: 12 read-only checks, including deposits OFF right after apply, anon can run exactly five booking functions, payment functions are security definer with a fixed search path, and privileges are as listed in section 2 | Run in the final suite (rc=0) |
| Deposit logic against a fake PayPal (`core.mjs`, 14 subtests, plus 3 for the Sandbox script against the fake) | Pass |
| Browser: pay page, widget deposit notice, refund screen (`deposits` suite) | 40 of 40 |
| Isolation suite including payments tests (after the fail-closed fix) | 354 of 354 |
| Fail-closed `bk_pay_token` mutation check: old fail-open line restored in a scratch copy | Exactly one failure, the no-client-address test (353 pass, 1 fail) |
| Hold-expiry migration `20261211` on scratch: 36 checks, with a stub cron schema for the scheduled path, a simulated outage with retry, and rollback (`test/sql/expiry_test.sh`) | Pass (ALL PASS, rc=0) |

| Partial type-check of the Edge Function entry (`index.ts`) with `tsc` 7.0.2 and labelled shims for Deno and supabase-js (`test/edge/typecheck_partial.sh`) | PASS (rc=0). Mutation check: an injected type error is flagged |

**Not verified:** any real PayPal call (Sandbox or live), the deployed Edge Function, a real `deno check` of `index.ts`, and the iPhone pay-page flow. Those need your approval and credentials, or a Deno install.

## 8. What must happen before you approve 20261210

1. 20261207, 20261208 and 20261209 are applied and verified first (separate approval).
2. ~~Decision on the fail-closed change to `bk_pay_token`~~ **Done** in this migration and tested (section 5). Your approval of the migration is still required.
3. Scheduling `bk_pay_expire_unpaid`: `20261211_booking_hold_expiry.sql` is prepared and tested. Enable pg_cron in the Supabase dashboard, then approve 20261211 and run `select public.bk_expire_holds_schedule();` (see `HOLD_EXPIRY_SCHEDULE.md`).
4. `deno check` of `index.ts` passed. (The partial `tsc` check with shims passes; it does not replace this.)
5. A PayPal Sandbox run succeeded with your own sandbox credentials entered in Supabase, not in chat: one booking, one webhook replay, one refund.
6. Then apply 20261210 with deposits still OFF everywhere. Enable deposits for one test business only, and only after the Sandbox proof.

Live PayPal is a separate, explicit go-live decision (`PAYPAL_LIVE_GO_LIVE.md`). It is not part of this migration review.

## 9. Security status (this review, branch `salon-booking`)

| Item | Status |
|---|---|
| Pay-token lookup fails closed (no client address = no token; 30 lookups per address per hour) | **Done**, tested and mutation-checked (section 5, 7) |
| Pay-token table: no grants to `anon`, `authenticated` or `PUBLIC`; service role only through functions | Checked by `post_apply_checks_payments.sql` (check 3) on scratch |
| `anon` can run exactly five booking functions (the three original plus `bk_deposit_info` and `bk_pay_token`) | Checked by `post_apply_checks_payments.sql` (check 4) on scratch |
| Edge Function entry (`index.ts`): partial `tsc` check with shims | PASS (`test/edge/typecheck_partial.sh`). **`deno check` not run** |
| PayPal Sandbox: one booking, one webhook replay, one refund | **Not run.** Needs your own sandbox credentials, entered in Supabase, never in chat |
| Webhook and capture logic against a fake PayPal (bad signature, replayed webhook, wrong amount, duplicate capture, refund limits) | Pass (`bk_payments.test.mjs`, `core.mjs` tests). Stand-in only |
| Unpaid holds released automatically | Prepared as `20261211` (separate review). Not scheduled; pg_cron not enabled |
| Release can cancel a booking whose PayPal order is still open | Known edge. A late capture is kept and flagged `needs_review`; documented in `HOLD_EXPIRY_SCHEDULE.md` |
| Owners can read their own business's payment rows | By design |

**Open before approval:** your decision on the sandbox proof, the Deno check, and whether to schedule 20261211. The fail-closed fix is in this migration only. The same per-address check in `bk_request_appointment` (20261209) is now fail-closed too (Option A, revision 2 of the 2026-12-07 package; see `APPROVAL_PACKAGE_2026-12-07.md` section 9).
