# Email notifications: how it works, what is tested, what you must set up

## Design (no fake integrations)
The database never sends email. When a business has **Queue email notifications** switched on, new requests and status changes add rows to `bk_outbox` (customer "request received", owner "new request", and customer "approved / rejected / cancelled / rescheduled"). A separate sender (`supabase/functions/bk-send-notifications`) reads that queue, sends each row through one email provider, and records success or failure. Rows are claimed with a lock, so two runs never send the same email. Failed rows retry up to 5 times.

Default: notifications are **OFF for every business**, including the demo salon (fictional customers must never be emailed). Nothing is queued while OFF.

## What was tested
- Queue content, recipients, isolation (owner A cannot read B's queue), header-injection stripping, no internal notes in emails, scrubbing of erased customers: 25+ SQL checks.
- Real widget -> real database -> two queued rows with the right addresses, none sent (end-to-end test).
- Sender logic (batching, daily cap, dry-run, bad-address refusal, failure recording, provider request shape) with a fake HTTP client: 9 tests.

## NOT tested
No real provider has accepted a message from this code. The request formats follow each provider's public documentation as I know it, but a live test is required (step E in `LAUNCH_CHECKLIST.md`). Delivery to inboxes (spam filtering, domain verification) depends on your sender setup.

## Free options (verify current limits on each provider's pricing page; I could not check them from here)
- **Resend**: free plan with a small daily/monthly allowance; to email people other than yourself you must verify a sending domain.
- **Brevo**: free plan with a daily allowance; you can verify a single sender address.
The sender stops at `BK_EMAIL_DAILY_CAP` (default 90 a day) so a flood cannot exceed a free plan or run up a bill.

## Setup (Founder; each step needs your approval)
1. Create the provider account and verify a sender address/domain.
2. Supabase > Edge Functions > Secrets: `BK_EMAIL_PROVIDER` (`resend` or `brevo`), `BK_EMAIL_API_KEY`, `BK_EMAIL_FROM`, `BK_CRON_SECRET` (long random text). Optional `BK_EMAIL_DAILY_CAP`, `BK_EMAIL_FROM_NAME`, `BK_EMAIL_DRY_RUN=true`.
3. Deploy `bk-send-notifications`.
4. Schedule it every 5 minutes, sending a **POST** request with the header `x-cron-secret: <BK_CRON_SECRET>` (the secret must be at least 24 random characters, or the function refuses every call) (Supabase scheduled functions via pg_cron + pg_net, or any free external scheduler). Run once with `BK_EMAIL_DRY_RUN=true` first: it locks and counts rows but sends nothing.
5. Switch notifications on for ONE business and send yourself a test request.
6. Housekeeping: `select public.bk_housekeeping();` (SQL editor) deletes sent mail older than 30 days and old throttle counters. Schedule it weekly.

## Abuse to know about
Anyone can type any email address into a booking form, so a business's notification could email a stranger "we received your request". Limits: 3 pending requests per email per business, 6 requests per hour per visitor, 60 per hour per business, 90 emails a day from the sender. Email verification (customer clicks a link before the request counts) is the proper fix and is listed as a follow-up.

## Dry run (safe rehearsal)
Set `BK_EMAIL_DRY_RUN=true` and call the function. It reads the queue with `bk_outbox_peek` (read-only), reports how many messages are waiting, and sends and changes nothing, however many times it runs. Tested offline against a real queue with a fake provider (`test/notify_db.test.mjs`).
What the offline tests do NOT prove: that Resend or Brevo accept our request, that your sending domain is verified, or that mail reaches inboxes.
Messages that fail 5 times stop being retried and stay in the queue with the last error (visible to the owner under Activity). There is no automatic alert for this yet: check Activity after the first sends.


## Wording note
A queue row marked `sent_at` means it was **handed to the email service**, not that it reached an inbox. There is no delivery or bounce tracking. Until a real provider is connected (see `EMAIL_PROVIDER_REQUIREMENTS.md`) nothing is sent at all; dry-run rows are not real emails.
