# Production apply runbook: the booking migrations (two required, one optional)

STATUS: **nothing here has been run against your live Supabase project.** Every step below that touches production needs your explicit "yes" first.
Order is fixed: `20261208_booking_multitenant.sql`, then `20261209_booking_phase2.sql`, and only later (optional, deposits) `20261210_booking_payments.sql`. Never the reverse (the database refuses it).

## What these migrations are (reviewed)
| | 20261208 (phase 1) | 20261209 (phase 2) |
|---|---|---|
| Size | 352 lines | 472 lines |
| Creates | 5 tables (`bk_businesses, bk_members, bk_services, bk_hours, bk_appointments`), 12 functions, policies, triggers, indexes, the demo business `lumen-lace` with 20 demo services and 5 open days | 4 more tables (`bk_audit_log, bk_throttle, bk_outbox, bk_invites`), new columns on `bk_businesses` / `bk_appointments` / `bk_members`, more functions (onboarding, privacy tools, overview, email queue), indexes |
| Changes existing objects | **None.** No CRM, invoice, payment, PayPal or Auth object is altered | Only `bk_*` objects. It replaces phase-1 versions of `bk_request_appointment`, `bk_public_catalog` and slot calculation (nothing live uses the phase-1 versions, because phase 1 is not installed yet) |
| Needs already in the database | `public.is_admin()`, `public.set_updated_at()`, `auth.users`, roles `anon` / `authenticated` | phase 1 installed |
| Transaction | one transaction (explicit `begin; ... commit;`, added in this pass and tested) | same |
| If something fails | nothing is left behind (tested, including a failure on the very last statement) | same |
| Pre-flight | refuses with `PREREQUISITE MISSING: ...` if a requirement is absent (tested) | refuses if phase 1 is missing; phase 1 refuses if phase 2 is already installed (tested) |
| Data written | the demo business (closed), 20 demo services, 5 opening-hour rows. No customer data | none |

Proven only on a **scratch PostgreSQL 16** with a mock of Supabase's roles: 274 isolation/phase-2 checks, rollback scripts, the pre-flight and all-or-nothing tests, and the 10-row verification script. Not yet proven on real Supabase. That is what steps 6 to 8 are for.

## Before you start (nothing here changes anything)
1. **Confirm the project.** The site is configured for project `jyzogizsoobgoipsuxkm` (see `supabase-config.js`). In the SQL editor, check the URL contains exactly that reference. If it does not, stop.
2. **Plan and backups.** Dashboard, Database, Backups. Per Supabase's backup documentation: Pro, Team and Enterprise projects get daily backups automatically (7, 14 and up to 30 days of history); the page does not say Free projects get automatic backups and recommends exporting regularly instead. Point-in-time recovery is a paid add-on (listed there at about $100 a month for 7 days). **Do not enable or buy anything without telling me.** Write down which plan you are on. This decides step 3.
3. **Take a backup you can restore from, whichever plan you are on.**
   - Always: sign in to the Founder dashboard, Backup, download the JSON (your CRM, invoices, payments). This does not include Auth users.
   - **Best and tested: `scripts/backup_db.sh`** (needs `pg_dump`/`pg_restore`/`psql` on your computer). In your own terminal run `export BK_DB_URL='<connection string from Dashboard > Connect>'` (never paste it into chat), then `bash scripts/backup_db.sh ./db-backups`. It only READS, writes a private dump, saves row counts, and, if you also set `BK_VERIFY_URL` to a throwaway **local** database, restores the dump there and compares every table's row count (it refuses any non-local target). Tested on a scratch server with the full booking schema: 8/8 checks. A backup you have not restored is not proven: do the restore check at least once before step 6.
   - Alternative, from a computer with the Supabase CLI installed: `supabase db dump --db-url "<connection string from Dashboard > Connect>" -f before_booking.sql` (and again with `--data-only -f before_booking_data.sql`). Keep both files privately. The connection string contains your database password: never paste it into chat.
   - On Pro: also note the time of the latest daily backup in Dashboard, Database, Backups.
4. **Read-only pre-flight** (paste into the SQL editor; changes nothing):
```sql
select to_regprocedure('public.is_admin()')        as is_admin_exists,
       to_regprocedure('public.set_updated_at()')  as set_updated_at_exists,
       (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%') as existing_bk_objects,
       (select count(*) from public.clients)  as clients,
       (select count(*) from public.invoices) as invoices;
```
   Expected: both functions present (not null), `existing_bk_objects = 0`. Save the clients/invoices counts: you will compare them afterwards. If `existing_bk_objects` is not 0, stop and send me the result.
5. **Pick a quiet time.** The migrations only create new tables, so they do not lock your CRM tables, and the whole run takes seconds. Still avoid doing it while you are mid-invoice.

## Apply (needs your approval for each)
6. **Phase 1.** SQL editor, new query, paste the entire contents of `supabase/migrations/20261208_booking_multitenant.sql`, run once. Expected: "Success. No rows returned". Any error: nothing was changed (single transaction); send me the exact message and do not retry blindly.
7. **Phase 2.** Same, with `20261209_booking_phase2.sql`.
8. **Verify.** Paste `supabase/verify/post_apply_checks.sql` (read-only). All 10 rows must show `ok = true`. Then re-run the step 4 counts: clients and invoices must equal the saved numbers. Then Dashboard, Advisors, Security Advisor: send me what it lists (I will triage; some notes about functions callable by `anon` are intentional: only the three public booking functions).
9. **Live isolation test** (throwaway data only): I prepare the script, you approve running it, and it removes its own data. It creates two test businesses and two test accounts, and confirms A cannot see B. Needs sign-ups to be handled first (Supabase security checklist, section B).

## Pending migration you may have missed: CRM prospects and quotes (`20261207_crm_prospects_quotes.sql`)
Independent of booking and PayPal. Additive only: two new tables (`prospects`, `quotes`) and one sequence; no existing table, policy or row changes. Admin-only (Founder). Applies **before** the booking migrations or after them, either order. Procedure: backup (step 3), run the file once in the SQL editor, then run `supabase/verify/post_apply_checks_crm.sql` (12 checks, all `ok = true`). Tested on a production-shaped scratch copy: applies twice cleanly, admin can use it, non-admin and anonymous users cannot, invalid stage and negative amount refused, existing policies and grants unchanged, quote deposit default 25% (`test/sql/crm_apply_test.sh`, all pass). Full procedure and the demo-business decision: `MIGRATION_REVIEW_2026-12-07.md`.

## Optional third migration: booking deposits (`20261210_booking_payments.sql`)
Do this ONLY after steps 6 to 9 passed and you decided to take deposits. It adds payment tables and functions, changes no CRM/invoice/PayPal-invoice object, and leaves deposits OFF for every business. Procedure: backup again (step 3), paste and run the file once, then run `supabase/verify/post_apply_checks_payments.sql` (12 checks, all must be `ok = true`; **use this file instead of `post_apply_checks.sql` after this migration**, because the original expects the nine tables of the pre-payments state). Rollback: `supabase/rollback/20261210_booking_payments_down.sql` (deletes payment records: export first). Then follow `PAYPAL_BOOKING_PAYMENTS.md`; no customer can pay until you deploy the function, add PayPal secrets and switch deposits on for a business.

## Optional fourth migration: unpaid-hold release (`20261211_booking_hold_expiry.sql`)
Only after `20261210` is applied and verified. It releases unpaid deposit holds every 5 minutes, logs every run, and provides a Founder-only health check. It is **not scheduled** until pg_cron is enabled in the Supabase dashboard and `select public.bk_expire_holds_schedule();` is run. Procedure: backup (step 3), paste and run the file once, then run `supabase/verify/post_apply_checks_expiry.sql` (row 6, the schedule, stays `false` until the dashboard step). Rollback: `supabase/rollback/20261211_booking_hold_expiry_down.sql`. Full steps and the known edge case: `HOLD_EXPIRY_SCHEDULE.md`. Separate approval.

## If something goes wrong
| Situation | Action | Data impact |
|---|---|---|
| Migration errors while running | Nothing was applied. Send me the message. | none |
| Applied, but the verify script shows a `false` | Do not open the site to the public. Send me the row. If needed, roll back (next row). | none yet (no customers) |
| Want to remove only phase 2 | Run `supabase/rollback/20261209_booking_phase2_down.sql` | deletes phase-2 data: audit log, queued emails, invitations, consent records. Phase-1 bookings are kept |
| Want to remove everything booking-related | Run `supabase/rollback/20261209_booking_phase2_down.sql`, then `20261208_booking_multitenant_down.sql` (the second script also removes phase 2 if it is present, per its header) | **deletes all bookings permanently.** Export first once real clients exist |
| Want to remove the unpaid-hold release or deposits | If applied: `20261211_booking_hold_expiry_down.sql` first, then `20261210_booking_payments_down.sql`. The payment rollback refuses while real payments exist unless exported and confirmed | deletes payment and refund records (accounting history) when run; deletes the hold-release run log |
| CRM data looks wrong | Should be impossible (proven unchanged on scratch, counts compared in step 8). Restore from the step 3 backup. On Pro the dashboard restore makes the project unavailable for a while and replaces the current state: restore into a **new** project first if you want to compare | restore replaces data since the backup |

Backups do not include Edge Function secrets or Storage objects (Supabase backup documentation), so keep your own copy of anything you configure there (without writing secrets into documents).

## After applying: what a visitor will see
- The demo salon `lumen-lace` is **CLOSED**: `booking_enabled` is off (set by the 20261208 seed) and there is no privacy link. Its booking form says online booking is unavailable. That is intended: Founder decision A, keep it as a closed internal demo. Opening it would need both settings changed. A fictional salon should never take real bookings from real people.
- No business can take real bookings until its owner sets a privacy link (see `BUSINESS_LEGAL_INFO_REQUIRED.md`).
