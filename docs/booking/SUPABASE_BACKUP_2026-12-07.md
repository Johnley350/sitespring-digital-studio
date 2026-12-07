# Supabase backup and restore check (2026-12-07): done through the Supabase connection, no terminal needed

**Method:** a read-only SQL export through the Supabase connection already authorized for this project. It runs only SELECT statements. Nothing was written, changed or deleted in production.

**What was exported:** all 10 public tables (clients, deliverables, expenses, invoices, payments, projects, service_requests, services, settings, tasks) as JSON. Live contents: 16 rows in `services`; the other 9 tables are empty.
**Not included:** `auth.users` (login accounts, which hold password hashes and emails), storage files, Edge Function secrets, and the table structure itself. Accounts and structure are covered by the repo migrations and by Supabase's own backups (see "What you still need to check").

**Restore test (done):** the export was loaded into a throwaway local database and compared with the live data, row by row.
- Live fingerprint (md5 of all 16 rows, byte-order sort): `0042e31cbe2299f1930113270acff3e0`
- Restored copy fingerprint: `0042e31cbe2299f1930113270acff3e0`. **Identical**, 16 of 16 rows.
- One real issue found and fixed in the test: the JSON export drops trailing zeros, so `price_from` 199.00 came back as 199. Same value, different text. The restore must use the live column type `numeric(10,2)`. Any restore script must use the exact live column types.

**Security check (read-only):** row-level security is ON for all 10 live tables. Security Advisor: one warning, leaked-password protection disabled (dashboard setting; your decision).

## What you still need to check (cannot be done from here)
1. In Supabase dashboard, Database, Backups: confirm which plan you are on and whether daily backups exist. Note that backups on the free plan may not be automatic. I did not change the plan.
2. Keep the JSON export file privately (location: the session scratchpad, not in git).
