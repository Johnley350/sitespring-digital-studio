# Unpaid deposit holds: automatic release schedule

**Status: prepared and tested on a scratch database. NOT applied. Nothing is scheduled.**

A booking that asks for a deposit holds a time slot while it waits for payment. If nobody pays, the hold should be released so the slot can be sold again. This document describes how the release runs automatically (migration `20261211_booking_hold_expiry.sql`), how it retries, how it is monitored, and what happens when it fails.

## What it does

Every 5 minutes, the job calls `public.bk_expire_holds_run()`. That function calls the existing release, `public.bk_pay_expire_unpaid()` (from `20261210`, unchanged), which:

- cancels bookings that are `pending`, still `awaiting` payment, and older than their business's hold (`bk_pay_settings.hold_minutes`, default 30, allowed 10 to 1440);
- leaves alone any booking that already has a `completed` or `needs_review` payment;
- changes no payment, refund, invoice or CRM row, and never contacts PayPal.

Each run writes one row to `public.bk_job_runs` (started, finished, status `ok` or `failed`, rows released, and the error text on failure). Rows older than 30 days are deleted by the next run.

## Schedule

- Job name: `bk-expire-unpaid-holds`, cron `*/5 * * * *`, command `select public.bk_expire_holds_run()`.
- The job is created only when **pg_cron** is enabled. Without it, the migration still applies (the functions and the log are created) and prints a notice that no schedule exists yet. Enabling pg_cron is a switch in the Supabase dashboard; **it has not been switched on.** Check the availability and any cost on your plan before enabling it.
- `public.bk_expire_holds_schedule()` creates or replaces the job. Running it twice leaves exactly one job.

## Retry

- There is no in-process retry loop. **The next scheduled run is the retry**, 5 minutes later.
- A run is idempotent. It releases only holds that still qualify, so running it again after a success, or after a failure, is safe. A booking is never cancelled twice, and a failed run changes nothing (the release runs inside its own sub-transaction; a failure rolls that back).
- A failure never raises an error to the scheduler: `bk_expire_holds_run()` catches it, records it and returns `failed`. The job keeps running on schedule, so a transient fault clears itself.

## Monitoring

`public.bk_expire_holds_health()` returns a JSON summary. It is **Founder only**: it refuses everyone else, and it works only for a signed-in session whose `app_metadata.role` is `admin`. The SQL editor runs without a signed-in user, so it cannot call this check; it has to be called from a Founder session.

| Field | Meaning |
|---|---|
| `scheduled` | pg_cron has the job. `false` until the dashboard switch and `bk_expire_holds_schedule()` have run. |
| `last_success_at` | Finish time of the last `ok` run. |
| `last_run_at`, `last_status` | Start of the latest run, and its status. |
| `consecutive_failures` | Runs that failed since the last success. |
| `stale` | No success in the last 15 minutes (the job should succeed every 5). |
| `overdue_unpaid_requests` | Unpaid requests already past their hold. Should be 0; a rise means releases are not happening. |
| `needs_attention` | `true` when the job is not scheduled, is stale, or has failed 3 or more times in a row. |

There is **no email or push alert** and **no admin screen** for this yet. Both need an approved change of their own. Until then the Founder has to call the check by hand.

## Failure handling

| What happens | Effect | What to do |
|---|---|---|
| One run fails (for example a database error) | Logged as `failed` with its reason. No booking changed. Next run retries in 5 minutes. | Nothing, if the next run succeeds. |
| Several runs fail in a row | `consecutive_failures` grows; `needs_attention` becomes `true` at 3. | Read `last_status` and the logged error; fix the cause; the next run then clears the backlog. |
| The job stops (pg_cron off, or the job removed) | No new rows; `stale` becomes `true` after 15 minutes; `scheduled` becomes `false`. | Enable pg_cron, then run `select public.bk_expire_holds_schedule();`. |
| The database is down | Nothing runs; nothing is lost. Holds stay pending until the next successful run. | Nothing to do beyond the normal database checks. |

Holds may last up to 5 minutes past the time set in `hold_minutes`, because releases run on the 5-minute cadence.

## Known edge: a payment in flight when the hold ends

A PayPal order is created when the customer starts paying. If the release runs between the order being created and the capture being recorded, the booking can already be `cancelled` when the capture arrives. The payment code then records the capture as `needs_review` with reason `BOOKING_CLOSED` instead of discarding it.

- The money is kept and flagged. It is not lost and is not applied to a closed booking automatically.
- The Founder resolves the flagged payment (refund it, or reopen the booking deliberately). That decision is manual.
- The release does **not** look at orders still in the `created` state. Doing so would need a rule for how long an order may stay open; that rule has not been decided.

This is documented in `MIGRATION_REVIEW_20261210.md` (risks).

## Activation, in order (each step needs the Founder's approval)

1. Apply and verify `20261208`, `20261209` and `20261210` (their own approval).
2. Apply `20261211_booking_hold_expiry.sql` (its own approval). Run `supabase/verify/post_apply_checks_expiry.sql`: row 6 (the schedule) is expected to be `false` at this point.
3. Enable pg_cron in the Supabase dashboard (a plan and cost check first).
4. Run `select public.bk_expire_holds_schedule();` once.
5. Run `supabase/verify/post_apply_checks_expiry.sql` again: all six rows must be `true`.
6. From a Founder session, call `bk_expire_holds_health()`: `scheduled` true, `stale` false, `consecutive_failures` 0.

## Rollback

`supabase/rollback/20261211_booking_hold_expiry_down.sql`. It unschedules the job when pg_cron is present, then drops the three functions and the run log. It never touches bookings or payments. Without the schedule, unpaid holds are no longer released automatically, which is the state before this change.

## Tests

`test/sql/expiry_test.sh` (in `test/run_all.sh`), on a scratch database only: refusal without the payments migration; apply with and without pg_cron; repeat-apply; Founder-only health; a release that keeps in-window holds; a simulated outage that is logged, changes nothing, and is retried successfully; retention of 30 days; the stub schedule created once and replaced; the verification script; the rollback. A mutation check (the failure path not logged) makes the test fail, as it should.

The stub pg_cron in the test is a fake `cron` schema inside the scratch database. It proves the migration's own logic. It does **not** prove that the real pg_cron runs the job; that is checked after the dashboard switch, using the steps above.
