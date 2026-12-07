# Real email: what is needed, and what each status honestly means

STATUS: **no real email has ever been sent by this system.** Everything below was tested only against a fake provider. The sender function is **not deployed**.

## The five states (and the words the screens use)
| State | How it looks in the database | Screen says | What it really means |
|---|---|---|---|
| Not queued | no row | "No emails queued" | The business has "Queue email notifications" OFF (default for every business, including the demo). Nothing is prepared |
| Queued | `bk_outbox` row, `sent_at` empty, no error | **waiting** | A message is prepared. Nothing has contacted any provider |
| Retrying | `attempts` 1 to 4, `last_error` set | **failed (reason)** until it succeeds | The provider refused or was unreachable; it will be tried again on the next run (up to 5 attempts) |
| Handed over | `sent_at` set | **handed to email service** | The provider's API **accepted** the message. This is not delivery and not an inbox: spam filtering, a bounce or a typo in the address can still stop it. The page says so |
| Gave up | 5 attempts used | **failed (reason)**, stays visible | Needs a person. There is no alert yet: check Activity after the first sends |
| Dry run | nothing changes | not shown to customers | `BK_EMAIL_DRY_RUN=true`: the function reports **how many are waiting** and sends nothing and changes nothing, however often it runs. **A dry-run result is never evidence that an email works** |

Never describe a message to a client as "sent" or "delivered". The product has no delivery receipts, no bounce handling and no open tracking.

## What I need from you (all external; none done)
| # | Requirement | Detail |
|---|---|---|
| 1 | **Choose a provider** | The code supports **Resend** and **Brevo** (HTTP API). Free allowances change: check the provider's pricing page yourself. I could not verify current limits. Do not subscribe to anything paid without telling me |
| 2 | **A domain you control** | To email customers (not just yourself) you must verify a sending domain or sender address with the provider. For a domain: add the provider's **SPF and DKIM** DNS records (and a DMARC record is advisable). That needs access to the domain's DNS. If each client should send as their own name, that is a separate decision; today every business sends from the one `BK_EMAIL_FROM` address with the business name in the text |
| 3 | **API key** | Created in the provider's dashboard. **You** enter it in Supabase, Edge Functions, Secrets. Never paste it into chat or a file |
| 4 | **Secrets to create** | `BK_EMAIL_PROVIDER` (`resend` or `brevo`), `BK_EMAIL_API_KEY`, `BK_EMAIL_FROM` (the verified address), `BK_CRON_SECRET` (at least 24 random characters; shorter and the function refuses every call). Optional: `BK_EMAIL_FROM_NAME`, `BK_EMAIL_DAILY_CAP` (default 90), `BK_EMAIL_DRY_RUN` |
| 5 | **Deploy the function** `bk-send-notifications` | Needs your approval. **Important:** Supabase Edge Functions check for a valid Supabase login token by default. The scheduler is not a logged-in user, so either send the project's anon key as `Authorization: Bearer <anon key>` together with `x-cron-secret`, or deploy with JWT verification off (`--no-verify-jwt`). The shared secret is the real protection; the function compares it in constant time, accepts POST only, and returns only counts. I have not verified this deployment behavior on your project: the first test must show it |
| 6 | **Schedule it** | Every 5 minutes, POST with the header(s) above. Options: Supabase scheduled functions (`pg_cron` + `pg_net`, both extensions must be enabled) or any free external scheduler that can POST with headers. Also schedule `select public.bk_housekeeping();` weekly |
| 7 | **Per business** | Turn on "Queue email notifications" and set the owner's notification email (Manage business, Settings) |
| 8 | **Authentication emails** | Separate from this. Supabase's built-in mailer sends **only to your organization's team members at 2 per hour** (Supabase docs), so it cannot serve clients. Today owners get accounts you create, so you can launch without it; self-service password reset needs custom SMTP (the same provider can supply SMTP credentials) |

## Staged test plan (each stage needs your approval)
1. **Dry run in production**, notifications OFF for everyone: call the function with `BK_EMAIL_DRY_RUN=true`. Expected: `{"claimed":N,"sent":0,"failed":0,"skipped":N,"capped":false,"dryRun":true}` where N is how many are waiting (here `claimed` means "looked at", nothing is claimed). No mail, queue unchanged. In a real run, `sent` means "accepted by the provider", not delivered. (Proves the schedule, the secret check and the permissions; proves nothing about the provider.)
2. **Wrong secret** and **GET** requests must return 403 / 405. Check in the function logs.
3. **One real message to yourself**: turn notifications ON for the demo-or-test business only, with your own email as the customer, submit one `ZZ_TEST` request, run the function once with dry-run OFF. Confirm in the provider's own dashboard that it was accepted, and in your inbox. Check spam and the message headers (SPF, DKIM, DMARC pass).
4. Approve, reject and reschedule it; check each email's wording (it says "request received", never "confirmed", until approved).
5. Break it on purpose (wrong API key): the row must show **failed (reason)** and retry, and must not show "handed to email service".
6. Only then enable one real client. Check Activity daily for a week.

## Added in the launch-completion phase
- **No duplicate sends on retry (Resend):** each message is sent with an `Idempotency-Key` of `bk-outbox-<id>`, so if the function times out after Resend accepted a message, the retry will not email the customer twice. Tested against the fake provider. Brevo has no equivalent header in our integration, so a rare duplicate is possible there; this is the main reason to prefer Resend.
- **One-message live check (you run it, on your computer):** `BK_EMAIL_PROVIDER=resend BK_EMAIL_API_KEY=... BK_EMAIL_FROM=... node test/email_provider_live.mjs --send you@your-own-address.example` sends exactly ONE test message to the address you give (your own). Without `--send` it only validates configuration and sends nothing. Never run it with a customer's address. The key is read from your environment and never printed.
- **Free-plan allowances are not stated here:** I could not verify current provider limits; check the provider's pricing page. The function's daily cap (`BK_EMAIL_DAILY_CAP`, default 90) is a safety limit, not a provider guarantee.
- **Secrets (names only):** `BK_EMAIL_PROVIDER`, `BK_EMAIL_API_KEY`, `BK_EMAIL_FROM`, `BK_CRON_SECRET`. You enter the values in Supabase, Edge Functions, Secrets.
- **Not verified:** a real Resend/Brevo call has never been made. Tests prove our request shape and error handling against a stand-in only.

## Limits you should tell clients
- A flood of fake requests could email strangers "we received your request"; the caps (3 pending per email per business, 6 per visitor per hour, 60 per business per hour, 90 emails a day) limit this but do not prevent it. Customer email addresses are not verified.
- The platform does not send marketing mail and has no unsubscribe flow; messages are transactional about the customer's own request.
