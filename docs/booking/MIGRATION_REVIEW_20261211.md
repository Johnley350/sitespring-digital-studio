# Migration review: 20261211 unpaid-hold expiry schedule

**Status: reviewed on scratch, NOT approved, NOT applied, NOT scheduled.** Depends on `20261210_booking_payments.sql` (not yet applied). Full behaviour, retry, monitoring and failure handling: `HOLD_EXPIRY_SCHEDULE.md`.

## 1. Summary

Adds an automatic, logged, 5-minute release of unpaid deposit holds. It adds a run log, three functions and one scheduled job (only if pg_cron is enabled). It changes no existing object: `bk_pay_expire_unpaid()` (from 20261210) is called as it is.

## 2. Exact objects

| Kind | Name | Notes |
|---|---|---|
| Table | `public.bk_job_runs` | Run log. RLS on, no policies, no grants to `anon`, `authenticated` or `PUBLIC`. Kept 30 days. |
| Function | `public.bk_expire_holds_run()` | Security definer, search path pinned. Calls `bk_pay_expire_unpaid()` inside a sub-transaction; records `ok` or `failed`; never raises. Executable by the owner only (the scheduler). |
| Function | `public.bk_expire_holds_health()` | Security definer, search path pinned. Refuses unless `is_admin()`. Executable by `authenticated` only (the check is inside it). |
| Function | `public.bk_expire_holds_schedule()` | Security definer. Creates or replaces the `bk-expire-unpaid-holds` job. Raises `PG_CRON_NOT_ENABLED` when pg_cron is absent. Owner only. |
| Schedule | `bk-expire-unpaid-holds`, `*/5 * * * *` | Created at apply time only if `cron.job` exists. Otherwise a notice says so and nothing is scheduled. |

Nothing else is changed: no table, column, policy, trigger or existing function is altered, and no payment, PayPal, CRM or invoice object is touched.

## 3. Dependencies

1. `20261208`, `20261209` and `20261210` applied first. The migration refuses to run (`PREREQUISITE MISSING`) when `bk_pay_expire_unpaid` is absent, and it then changes nothing.
2. pg_cron enabled in the Supabase dashboard, for the schedule only. The functions work without it.
3. The Founder's approval, separately from 20261210.

## 4. Security review

- The run log is not readable or writable by app users.
- Only the Founder's signed-in session can read the health summary; the other two functions are owner-only.
- No function calls PayPal, sends email, or changes money.
- The release only cancels bookings that are unpaid and past their hold, and skips any booking with a completed or flagged payment (rule unchanged from 20261210).
- Scratch test: a signed-in non-admin is refused by the health check; `anon` can run none of the three functions; `authenticated` can run only the health check.

## 5. Risks

| Risk | Level | Mitigation / status |
|---|---|---|
| The schedule never starts because pg_cron is not enabled | Medium | Notice at apply time; `needs_attention` reports `scheduled: false`; the activation steps are in `HOLD_EXPIRY_SCHEDULE.md`. |
| A release cancels a booking whose PayPal order is still open | Low (money kept) | A late capture is recorded `needs_review` with `BOOKING_CLOSED`. Known edge, documented. |
| Failures go unnoticed (no email or admin screen) | Medium | Monitoring is the health check only, which needs a Founder session. An alert or screen needs a separate approved change. |
| The stub-cron test proves the logic, not the real pg_cron | Known limit | The real job is confirmed after the dashboard switch (steps 4 and 5 in `HOLD_EXPIRY_SCHEDULE.md`). |
| Log retention deletes history older than 30 days | Low | Operational log only; no money. Export before rollback if the history is wanted. |

## 6. Rollback

`supabase/rollback/20261211_booking_hold_expiry_down.sql`: unschedules the job if pg_cron exists, then drops the three functions and the run log. Single transaction, no cascade. Does not touch bookings or payments. Verified on scratch with and without a stub cron schema.

## 7. Verification (scratch database)

| Check | Result |
|---|---|
| `test/sql/expiry_test.sh`: 36 checks (refusal, apply with and without pg_cron, repeat apply, privileges, Founder-only health, release and keep, failed run logged and retried, retention, stub schedule created and replaced, verification script, rollback) | ALL PASS, rc=0 |
| Mutation: failure path no longer logged | Test fails (2 checks), as it must |
| `supabase/verify/post_apply_checks_expiry.sql` | Six rows; all `true` on the stub-schedule database. On the no-pg_cron database only row 6 is `false`, as intended |

**Not verified:** the real pg_cron scheduling a run (no pg_cron on the scratch server), and the real Founder session calling the health check. Both happen only after the dashboard switch and an approved apply.

## 8. Before you approve

1. Approve and verify 20261210 first.
2. Confirm you want the hold release automatic (and accept the known edge in section 5).
3. Decide whether to enable pg_cron (check plan and cost first). Nothing has been enabled.
4. Decide later whether an alert or admin screen is wanted. Neither is built, and neither is part of this approval.
