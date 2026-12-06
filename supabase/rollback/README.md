# Rollback: booking platform

`20261208_booking_multitenant_down.sql` undoes `migrations/20261208_booking_multitenant.sql`.

## When to use it
- The migration was applied and you need to remove the booking platform completely.
- It is NOT needed before applying: the migration runs as one transaction, so a failed apply leaves nothing behind.

## What it does and does not do
| | |
|---|---|
| Removes | the 5 `bk_*` tables (with their policies, triggers, indexes) and the 12 `bk_*` functions |
| Never touches | clients, invoices, payments, projects, tasks, expenses, services, settings, service_requests, deliverables, CRM tables, PayPal tables, Supabase Auth users |
| Data loss | **everything in the booking tables, permanently**, including all customer bookings. Export first once real clients exist |
| Safety | one transaction, no `cascade`: if anything unexpected depends on a booking object it fails and changes nothing |

## Verified
`test/sql/rollback_test.sh` (scratch PostgreSQL only) builds a database with sample CRM/invoice/payment rows, applies the migration, adds bookings, runs this rollback, and checks that:
1. no `bk_*` table or function remains,
2. the policy/permission fingerprint of every existing table is identical to before the migration,
3. the existing CRM/invoice/payment rows and auth users are unchanged,
4. running the rollback a second time is harmless.

## After a live rollback
Also revert the website: the salon demo form and `portal.html` would show "booking unavailable" (honest failure) until the migration is applied again or the pages are removed.
