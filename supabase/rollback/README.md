# Rollback: booking platform and CRM

Each migration has one rollback file. Use them in reverse order (211, 210, 209, 208, 207). Each runs in one transaction with no `cascade`: if anything unexpected depends on its objects, it fails and changes nothing.

| Rollback file | Undoes | Refuses while rows exist? | Permanently deletes |
|---|---|---|---|
| `20261211_booking_hold_expiry_down.sql` | hold-expiry schedule, its 3 functions, the run log | No | the operational run log only (no money) |
| `20261210_booking_payments_down.sql` | booking deposits: payment, refund, PayPal event and token tables, deposit functions and columns | **Yes**, while real payments exist, unless exported and confirmed | payment, refund and PayPal event records (accounting history) |
| `20261209_booking_phase2_down.sql` | phase 2: audit log, throttle, email queue, invitations, phase-2 functions and columns | No (warns) | audit history, queued emails, invitations, consent timestamps |
| `20261208_booking_multitenant_down.sql` | the whole booking platform | No (warns) | every booking row, including all customer bookings |
| `20261207_crm_prospects_quotes_down.sql` | prospects and quotes tables and the quote number sequence | **Yes**, while either table has rows | prospect and quote records |

## When to use them
- A migration was applied and you need to remove it, or the whole platform.
- None is needed before applying: each migration runs as one transaction, so a failed apply leaves nothing behind.

## 20261208 in detail: what it does and does not do
| | |
|---|---|
| Removes | the 5 `bk_*` tables (with their policies, triggers, indexes) and the 12 `bk_*` functions |
| Never touches | clients, invoices, payments, projects, tasks, expenses, services, settings, service_requests, deliverables, CRM tables, PayPal tables, Supabase Auth users |
| Data loss | **everything in the booking tables, permanently**, including all customer bookings. Export first once real clients exist |
| Safety | one transaction, no `cascade`: if anything unexpected depends on a booking object it fails and changes nothing |

## Verified
Each rollback is exercised on scratch PostgreSQL only: `20261207` by `test/sql/crm_rollback_test.sh`; `20261208` and `20261209` by `test/sql/rollback_test.sh`; `20261210` by `test/sql/payments_apply_test.sh` (refuses with real payments, removes only payment objects); `20261211` by `test/sql/expiry_test.sh`.

For `20261208`, `test/sql/rollback_test.sh` builds a database with sample CRM/invoice/payment rows, applies the migration, adds bookings, runs this rollback, and checks that:
1. no `bk_*` table or function remains,
2. the policy/permission fingerprint of every existing table is identical to before the migration,
3. the existing CRM/invoice/payment rows and auth users are unchanged,
4. running the rollback a second time is harmless.

## After a live rollback
Also revert the website: the salon demo form and `portal.html` would show "booking unavailable" (honest failure) until the migration is applied again or the pages are removed.
