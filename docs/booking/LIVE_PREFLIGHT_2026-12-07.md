# Live Supabase read-only pre-flight (2026-12-07)
Done with read-only queries (SELECTs and metadata listings) against project `jyzogizsoobgoipsuxkm` ("SiteSpring", us-west-2, ACTIVE_HEALTHY). Nothing was written, applied, deleted or changed.

| Check | Result | Meaning |
|---|---|---|
| Postgres version | **17.12** | My scratch tests ran on **16**. Not a known problem, but the migrations have never run on 17. Use `pg_dump` 17 or newer for the backup. Run the migrations first on a free Supabase branch/new project only if you want extra safety (needs your approval; may cost money on branches) |
| `public.is_admin()` and `public.set_updated_at()` | both exist | Migration prerequisites met |
| Existing `bk_*` objects | **0** | Nothing booking-related installed: clean start |
| Row counts | clients 0, invoices 0, payments 0, projects 0, tasks 0, expenses 0, deliverables 0, service_requests 0, settings 0, services 16 | **The live CRM holds no customer data**, so the risk of the migrations harming data is very low. The only data is 16 service rows |
| Applied migrations | 8 (20261130 to 20261206); none of 20261208/09/10 | Matches expectation. Note: the live "20261206" is `20261206001533` (restrict_cascade_deletes). The repo file `20261206_paypal_online_payments.sql` is NOT applied. |
| Extensions `pg_cron`, `pg_net` | not enabled | Needed only to schedule the email sender / payment expiry inside Supabase (or use a free external scheduler) |
| Security Advisor | 1 warning: leaked-password protection disabled | Dashboard setting, Authentication; may need a paid plan; your decision |

## Backup status
**No backup was taken by me**: a real backup needs the database connection string (a secret), which I must not receive in chat. Because the CRM tables are empty, the content at risk is tiny, but take the backup anyway (below) so the recovery path is proven before real data exists.
