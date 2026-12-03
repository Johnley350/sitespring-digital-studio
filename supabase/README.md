# Supabase notes

The live database is managed through the Supabase project (`jyzogizsoobgoipsuxkm`), not by running scripts in this folder.

**`service-requests.sql` is superseded and stale.** It was the original one-table setup. Do not run it: the database now has 10 tables with row-level security (RLS), and re-running it would only add a duplicate, misleading policy.

## Migrations applied to the live database
Recorded in Supabase's migration history, in this order:

1. `phase1_agency_schema` - clients, projects, tasks, invoices, payments, expenses, services; RLS on all tables; admin-only access via the `app_metadata.role = 'admin'` claim.
2. `phase1_grant_admin_table_access` - table grants for the `authenticated` role. RLS still decides which rows are visible.
3. `record_invoice_payment_rpc` - `record_invoice_payment(p_invoice_id)`: records a payment and marks the invoice paid in one transaction, with a row lock.
4. `payment_integrity_and_hardening` - triggers that stop a paid invoice or its payment from being changed inconsistently. Payments can no longer be deleted by cascade (RESTRICT). One paid payment per invoice.

## Security model
- The browser uses only the project URL and the public anon key (`supabase-config.js`). Never put a service-role key in browser code.
- Visitors can only insert inquiries (status `new`) and read active services.
- Everything else requires a signed-in user whose `app_metadata.role` is `admin`.
- Invoices become `paid` only through `record_invoice_payment`, so invoices and payments cannot disagree.

## Data changes made directly (not migrations)
- Service "Portfolio Websites" (sort order 16) was added as a quote-only service (no starting price). Set a price in Admin, Services & Pricing, when decided.
