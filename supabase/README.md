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

## Backup and restore (what it covers)
- **Download backup** exports: inquiries, clients, projects, tasks, invoices, expenses, services, payments and settings, with every column.
- **Not included:** the `deliverables` table, admin login accounts (Supabase Auth), and anything outside the database (for example your email).
- **Restore** only adds missing records, matched by `id`; it never changes or replaces an existing record. It restores clients, projects, tasks, inquiries, expenses and services only. It does not restore invoices, payments or settings. Invoices and payments can only be created through the normal workflow, which protects against invoices and payments disagreeing.
- A backup file contains customer information. Store it privately.
- Tested on a simulated backend only (restore adds missing records, skips existing ones, rejects invalid files). Not run against the live database.

## Legal pages
`privacy.html` and `terms.html` are drafts written to match how the site works. They are not legal advice. Items marked OWNER REVIEW on the pages need the owner's decision (legal business name, payment schedule, refund policy, ownership of work, liability wording, governing law, data retention, backup storage).
