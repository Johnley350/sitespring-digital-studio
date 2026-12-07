# Migration review: 20261207, 20261208, 20261209 (for your approval; NOTHING has been applied to production)

Reviewed 2026-12-07 against the live project's catalog (read-only). Object-level inventory: `MIGRATION_INVENTORY_2026-12-07.txt`. 20261210 is deliberately NOT covered here.

## 1. Summary

| | 20261207 CRM prospects and quotes | 20261208 booking phase 1 | 20261209 booking phase 2 |
|---|---|---|---|
| Purpose | Founder's sales pipeline and quotes | Multi-business booking: businesses, staff, services, hours, appointments, demo business | Booking hardening: audit log, email queue, invitations, throttling, privacy tools, phase-2 functions |
| Modifies existing live objects | **No** | **No** (verified: no statement alters any of the 10 live tables, policies or functions) | Replaces ONE function: `bk_request_appointment` (phase-1 8-argument version, booking only) |
| New tables | 2 (`prospects`, `quotes`) | 5 (`bk_businesses`, `bk_members`, `bk_services`, `bk_hours`, `bk_appointments`) | 4 (`bk_audit_log`, `bk_throttle`, `bk_outbox`, `bk_invites`) |
| New functions | 0 | 12 | 20 added, 1 replaced |
| New policies / indexes / grants | 2 / 5 / 22 | 15 / 12 / 50 | 4 / 9 / 31 |
| Sequences | `quote_number_seq` | none | 1 |
| **Inserts data into the live database** | No | **YES: a fictional demo business `lumen-lace` with 20 services and 5 opening-hour rows (0 bookings, 0 members)** | No (its guard refuses to run without phase 1) |
| Reads/needs | `public.clients`, `public.is_admin()`, `public.set_updated_at()` (all exist live) | `is_admin()`, `set_updated_at()`, `auth.users`, `auth.uid()` (all exist live) | 20261208 installed first (refuses otherwise: "PREREQUISITE MISSING") |
| Can be applied before or after the others? | Yes, independent | Must come before 20261209 | Must come after 20261208 |
| Public (anonymous) access granted | None | 3 booking functions only (`bk_public_catalog`, `bk_available_slots`, `bk_request_appointment`), plus NO direct table access | Same 3 functions; the request function is replaced by the protected 9-argument version |
| Rollback | `supabase/rollback/20261207_crm_prospects_quotes_down.sql` (refuses while rows exist) | `supabase/rollback/20261208_booking_multitenant_down.sql` (**deletes all bookings**: export first) | `supabase/rollback/20261209_booking_phase2_down.sql` (deletes phase-2 data; phase-1 bookings kept) |

## 2. Decisions needed from you before approval
1. **Demo business in production (20261208).** The migration creates the fictional salon `lumen-lace` in the live database. It is closed (no privacy link), so nobody can book it, but it appears in the Founder dashboard and holds 20 sample services. Choose one:
   - **A (recommended):** keep it closed as an internal sales demo (the public demo page depends on it).
   - **B:** remove the seed from the migration, so production gets only the empty tables. The demo page then shows "unavailable" until a demo business is created another way.
   I have not changed the migration; tell me A or B.
2. **Deposit default.** Done: the quote default is now **25%** (see section 5). Public `terms.html` still says "a 50% deposit ... unless your written quote says otherwise", and the live invoice "Split 50/50" button is unchanged. Confirm whether those should also become 25%.

## 3. Dependencies and order
- Order that is tested: 20261208 then 20261209; 20261207 can go before or after either (both orders tested, see section 6).
- None of the three alters a live table, column, policy or grant on the 10 existing CRM/finance tables (checked: every DDL statement targets a new `bk_` or `prospects`/`quotes` object, plus the one function replacement).
- The payments migration (20261210) is outside this review and is NOT part of this approval.

## 4. Risks (honest)
| Risk | Level | Mitigation |
|---|---|---|
| Demo business and sample services inserted into live data | Low (closed) | Decision 1 above |
| Public booking path (anonymous) writes appointments | Medium by design | Only through `bk_request_appointment`; throttled; checks 3, 4, 5 and 7 of the booking verification confirm the grants |
| Function replaced by 20261209 (booking request) | Medium | Phase-1 version has no customers (nothing live uses it); verified 10/10 after either order |
| Email queue table exists but no sender is deployed | None | Nothing is sent from the database; the sender is not deployed (needs your approval) |
| Rollbacks delete data | High if used | 20261207 refuses while rows exist; 20261208 deletes bookings (export first); 20261209 deletes phase-2 data |
| Verification ran on a production-SHAPED copy, not the live database | Medium | Copy rebuilt from catalog reads (exact columns, constraints, policies, grants). Not reproduced: primary-key/index names, Supabase internals. The live check after applying is the real proof |
| Re-running 20261208 after 20261209 | None | Refuses with a clear error and changes nothing (tested) |

## 5. Exact changes requested in this session (repo only, not production)
- `20261207`: quote deposit default **50 -> 25** (`deposit_percent integer not null default 25`). Verification now has 12 checks including this default; behaviour test confirms a stored quote gets 25.
- `admin.html`: quotes screen fallback 50 -> 25 (used only when a quote has no value).
- `docs/sales/04-quote-proposal-templates.md`: template placeholder 50 -> 25.
- Not changed (waiting on your decision): live invoice split button and labels in `admin.html`/`pay.html`, `terms.html` section 5, `docs/sales/06`.
- Contact email decision recorded: keep `llan72403@gmail.com` (no change).

## 6. Verification results (all run in this session; scratch databases only)
| Test | Result |
|---|---|
| Apply order A: 20261207 -> 20261208 -> 20261209 on the production-shaped copy | Success, all three |
| Apply order B: 20261208 -> 20261209 -> 20261207 | Success, all three |
| Booking verification `post_apply_checks.sql` (both orders) | **10 of 10 ok** |
| CRM verification `post_apply_checks_crm.sql` (both orders) | **12 of 12 ok** |
| Isolation suite (351 checks), stand-in schema | **351 pass, 0 fail** |
| Isolation suite (351 checks), production-shaped schema | **351 pass, 0 fail** (after fixing one test that assumed the stand-in column name) |
| Repeat: 20261207 and 20261209 re-run | Harmless |
| Repeat: 20261208 after phase 2 | **Refused**, and every function and policy unchanged; verification still 10 of 10 |
| CRM behaviour: admin can use it; non-admin and anonymous cannot; constraints refuse bad stage, no party, negative amount; default deposit 25 | **12 of 12** |
| 20261207 rollback: refuses with rows; removes only CRM objects when empty; booking still 10 of 10 | **6 of 6** |
| Full suite (`test/run_all.sh`), final state of commit 521ea8d | **26 of 26 suites PASS, 0 FAIL** (node units, SQL, rollback, backup/restore, browser, phone-width, end-to-end, deployment smoke) |

## 7. Rollback order (if needed after applying)
1. `20261209_booking_phase2_down.sql` (phase-2 data only)
2. `20261208_booking_multitenant_down.sql` (**all bookings**; export first)
3. `20261207_crm_prospects_quotes_down.sql` (independent; refuses while rows exist)
Back up before any rollback. Rollbacks never touch the CRM, invoices, payments or PayPal tables.

## 8. Steps to run after your approval (SQL editor, project jyzogizsoobgoipsuxkm)
1. Confirm backup (dashboard backups, or `docs/booking/SUPABASE_BACKUP_2026-12-07.md`).
2. Paste `supabase/migrations/20261207_crm_prospects_quotes.sql`, run once. Expect: "Success. No rows returned".
3. Paste `supabase/migrations/20261208_booking_multitenant.sql`, run once. Expect success; it inserts the demo business (decision 1).
4. Paste `supabase/migrations/20261209_booking_phase2.sql`, run once. Expect success.
5. Paste `supabase/verify/post_apply_checks.sql`: 10 rows, all `true`. Paste `supabase/verify/post_apply_checks_crm.sql`: 12 rows, all `true`.
6. Re-run the pre-flight counts: `clients` 0, `invoices` 0, `payments` 0, `services` 16 (plus 20 demo services in the booking tables, separate). Any change means stop and roll back.
7. Security Advisor: expect only the known leaked-password warning, plus the intentional anonymous functions.
