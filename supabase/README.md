# Supabase notes

The live database is managed through the Supabase project (`jyzogizsoobgoipsuxkm`), not by running scripts in this folder.

**`service-requests.sql` is superseded and stale.** It was the original one-table setup. Do not run it: the database now has 10 tables with row-level security (RLS), and re-running it would only add a duplicate, misleading policy.

## Migrations applied to the live database
Recorded in Supabase's migration history, in this order:

1. `phase1_agency_schema` - clients, projects, tasks, invoices, payments, expenses, services; RLS on all tables; admin-only access via the `app_metadata.role = 'admin'` claim.
2. `phase1_grant_admin_table_access` - table grants for the `authenticated` role. RLS still decides which rows are visible.
3. `record_invoice_payment_rpc` - `record_invoice_payment(p_invoice_id)`: records a payment and marks the invoice paid in one transaction, with a row lock.
4. `payment_integrity_and_hardening` - triggers that stop a paid invoice or its payment from being changed inconsistently. Payments can no longer be deleted by cascade (RESTRICT). One paid payment per invoice.

5. `refund_workflow` - `refund_invoice_payment(p_invoice_id, p_reason)`: admin-only, atomic. The payment becomes `refunded` (kept as a permanent record) and the invoice becomes `void`, with the reason added to the invoice notes. The invoice and payment guard triggers allow exactly this one transition and nothing else. Refunded payments cannot be deleted or changed. To correct a mistake, refund, then create a new invoice.
6. `inquiry_not_blank_check` - rejects inquiries whose name, email or service is only whitespace (constraint `service_requests_not_blank_chk`).
7. `payments_only_via_function` - a payment can only become `paid`, and an invoice can only become `paid`, inside `record_invoice_payment` (it sets the transaction-local flag `sitespring.recording`). Direct API inserts of paid payments, direct "mark paid" updates, zero-amount paid payments and unlinked paid payments are rejected by the guard triggers. `record_invoice_payment` also refuses zero-amount invoices. Verified 3 Dec 2026 with a rollback-only test as the admin role (8/8 checks: direct paid insert, direct mark-paid, pending-to-paid and zero-amount payment all blocked; normal payment, double-payment block, paid-invoice lock and refund all behaved correctly; nothing persisted).

8. `restrict_cascade_deletes` - deleting a client, or a project that still has tasks or deliverables, is now blocked instead of silently deleting the linked projects, tasks and deliverables (these three foreign keys were `ON DELETE CASCADE`, now `RESTRICT`). The admin shows a "linked to other records" message.

## Security model
- The browser uses only the project URL and the public anon key (`supabase-config.js`). Never put a service-role key in browser code.
- Visitors can only insert inquiries (status `new`) and read active services.
- Everything else requires a signed-in user whose `app_metadata.role` is `admin`.
- Invoices become `paid` only through `record_invoice_payment`, so invoices and payments cannot disagree.

## Data changes made directly (not migrations)
- Service "Portfolio Websites" (sort order 16) was added as a quote-only service (no starting price). Set a price in Admin, Services & Pricing, when decided.
- The invoice number counter was reset to 1 after rollback-only tests had advanced it (there were no invoices at the time), so the first real invoice is INV-0001.
- Payments are manual records. No payment provider is connected, and nothing on the website charges cards.
- 5 Dec 2026: Social Media Management is shown as "Starting at $199/month". Its `price_note` now begins with "Billed monthly." (the public page adds "/month" when a note starts with that phrase). Portfolio Websites has no price, so it shows "Custom quote". No other service was changed.

## Backup and restore
- **Download backup** exports every row of: inquiries, clients, projects, tasks, invoices, payments, expenses, services, deliverables and settings, plus a `_meta` block (app name, format 2, date, row counts).
- **Admin login accounts are handled separately.** They live in Supabase Auth, are not part of the backup, and cannot be safely copied like ordinary rows. If the account were lost it must be re-created and given `app_metadata.role = admin` by someone with access to the Supabase project.
- **Restore only adds missing records.** Matching is by `id` (by `key` for settings). Existing records are never changed, replaced or deleted. Before anything happens the admin sees a confirmation listing, per table, how many records will be added, how many already exist, and how many are unusable.
- **Restored:** clients, projects, tasks, inquiries, unpaid invoices (draft/sent/overdue), expenses, services, deliverables, settings. Restored in that order so links resolve.
- **Not restored:** paid or refunded invoices and all payments. They can only be created through Mark paid and Refund (database guards), which keeps invoices and payments consistent. They stay in the backup file as a record. Admin login accounts are also not restored.
- **Validation:** file must be valid JSON, under 20 MB, an object, and (if it has `_meta`) from SiteSpring. Each table must be a list; rows with a missing or non-UUID id are rejected. Rows that fail (for example a missing linked record or a duplicate invoice number) are skipped one by one and reported; they never abort the rest.
- A backup file contains customer information. Store it privately.
- Tested on a simulated backend (33 checks). Not run against the live database with real data.

## Legal pages
`privacy.html` and `terms.html` are drafts written to match how the site works. They are not legal advice. The pages state plain default terms (25% deposit and 14-day invoices, deposit not refundable once work starts, ownership passes on full payment, 12-month retention of unconverted inquiries, backups deleted after 12 months). Items marked OWNER APPROVAL need the owner's personal decision: legal business name and location, liability wording (lawyer review), governing law, retention periods, and the backup practice.

## PayPal online payments
See `docs/PAYPAL.md`. Migration `migrations/20261206_paypal_online_payments.sql` and function `functions/paypal-payments` are NOT applied/deployed yet.

## CRM prospects and quotes
Migration `migrations/20261207_crm_prospects_quotes.sql` is NOT applied. Until it is, the admin hides Prospects and Quotes automatically. It was validated in a rolled-back transaction (constraints, RLS, anon/non-admin denial).

## Booking platform (multi-client)
Migration `migrations/20261208_booking_multitenant.sql` is NOT applied. Architecture, isolation proof and what is still needed: `docs/booking/MULTI_TENANT.md`. New-client template: `templates/onboard_business.sql`.
Rollback: `rollback/20261208_booking_multitenant_down.sql` (see `rollback/README.md`; tested by `test/sql/rollback_test.sh`).

## Booking platform migrations (NOT applied to the live database; need the Founder's approval)
- `migrations/20261208_booking_multitenant.sql`: businesses, members, services, hours, appointments, row level security, public request functions, Lumen & Lace demo business (kept closed to public booking).
- `migrations/20261209_booking_phase2.sql`: audit log, abuse throttle, consent, email queue, invitations, onboarding, privacy tools.
- `migrations/20261210_booking_payments.sql`: booking deposits with PayPal. Deposits stay OFF until switched on per business. Needs 20261209. Separate approval; not applied.
- `migrations/20261211_booking_hold_expiry.sql`: releases unpaid deposit holds on a 5-minute schedule, with a run log and a Founder-only health check. Needs 20261210. Separate approval; not applied. See `docs/booking/HOLD_EXPIRY_SCHEDULE.md`.
- `rollback/`: one file per migration, listed with what each deletes in `rollback/README.md`. Each delete is permanent; the payment rollback refuses while real payments exist.
- `functions/bk-send-notifications/`: email sender, not deployed. See `docs/booking/NOTIFICATIONS.md`.
