# Migration review: 20261207, 20261208, 20261209 (for your approval; NOTHING has been applied to production)

Reviewed 2026-12-07 against the live project's catalog (read-only). Object-level inventory: `MIGRATION_INVENTORY_2026-12-07.txt`. 20261210 is reviewed separately in `MIGRATION_REVIEW_20261210.md`.

## 1. Summary

| | 20261207 CRM prospects and quotes | 20261208 booking phase 1 | 20261209 booking phase 2 |
|---|---|---|---|
| Purpose | Founder's sales pipeline and quotes | Multi-business booking: businesses, staff, services, hours, appointments, demo business | Booking hardening: audit log, email queue, invitations, throttling, privacy and consent, phase-2 functions |
| Changes existing live objects | **No** | **No** (no statement alters any of the 10 live tables, policies or functions) | No live object. Booking-only: removes `bk_request_appointment` (8-argument version) and adds the 9-argument version; **redefines `bk_public_catalog` and `bk__slots`** (same names and arguments, new bodies). None of these exists in production yet. |
| New tables | 2 (`prospects`, `quotes`) | 5 (`bk_businesses`, `bk_members`, `bk_services`, `bk_hours`, `bk_appointments`) | 4 (`bk_audit_log`, `bk_throttle`, `bk_outbox`, `bk_invites`) |
| New functions | 0 | 12 | 20 new, plus 3 redefined (see section 5) |
| New policies / indexes / grants | 2 / 5 / 22 | 15 / 12 / 50 | 4 / 9 / 31 |
| Sequences | `quote_number_seq` | none | 1 |
| **Inserts data into the live database** | No | **YES: one fictional demo business `lumen-lace` (closed, see below), 20 services, 5 opening-hour rows, 0 bookings, 0 members** | No (its guard refuses to run without phase 1) |
| Reads / needs | `public.clients`, `public.is_admin()`, `public.set_updated_at()` (all exist live) | `is_admin()`, `set_updated_at()`, `auth.users`, `auth.uid()` (all exist live) | 20261208 installed first (refuses otherwise: "PREREQUISITE MISSING") |
| Can be applied before or after the others? | Yes, independent | Must come before 20261209 | Must come after 20261208 |
| Public (anonymous) access granted | None | 3 booking functions (`bk_public_catalog`, `bk_available_slots`, `bk_request_appointment`); no direct table access | Same 3 functions. The request function requires consent when the business asks for it. |
| Rollback | `supabase/rollback/20261207_crm_prospects_quotes_down.sql` (refuses while rows exist) | `supabase/rollback/20261208_booking_multitenant_down.sql` (**deletes all bookings**: export first) | `supabase/rollback/20261209_booking_phase2_down.sql` (deletes phase-2 data; phase-1 bookings kept) |

## 2. Decisions

1. **Demo business `lumen-lace` (20261208). DECIDED: A, keep it as an internal demo, closed to public booking.**
   It is closed by two independent settings, so it stays closed even if one migration is applied without the other:
   - `booking_enabled = false`, set by the seed in 20261208. This is a change made in this review; before it, the seed relied only on the privacy rule.
   - No privacy link (`privacy_url` is null), and 20261209 refuses public requests while consent is required and no privacy link is set.
   The demo still appears in the Founder dashboard and holds 20 sample services.
2. **Deposit wording. DECIDED and DONE: 25%** everywhere it applies (section 5). Booking deposits are fixed per-service dollar amounts and are a separate arrangement.

## 3. Dependencies and order

- Order that is tested: 20261208 then 20261209. 20261207 can go before or after either (both orders tested, see section 6).
- **Apply 20261208 and 20261209 in the same sitting.** The demo is closed even if 20261209 is skipped, but the booking functions in 20261208 alone have no consent rule, and the runbook assumes both are applied.
- None of the three alters a live table, column, policy or grant on the 10 existing CRM and finance tables. Every DDL statement targets a new `bk_` or `prospects` / `quotes` object, a `bk_` table column, or a booking function. Checked line by line: the only `DROP` statements target policies or triggers on new tables, plus the one removed booking function.
- The payments migration (20261210) is NOT part of this approval.

## 4. Risks (honest)

| Risk | Level | Mitigation |
|---|---|---|
| Demo business and sample services inserted into live data | Low | Closed by two settings (section 2). Founder decision A. |
| Public booking path (anonymous) writes appointments | Medium by design | Only through `bk_request_appointment`; throttled; verification checks 3, 4, 5 and 7 confirm the grants |
| 20261209 changes what the public catalog returns for **every** business: services and hours are hidden until a privacy link is set, while consent is required (the default) | Medium, intended | New businesses must set a privacy link before they appear. No live business exists yet. |
| Same-signature redefinitions (`bk_public_catalog`, `bk__slots`) are not visible in the catalog-diff inventory, which reports only the removed and added objects | Low (documentation) | Reviewed by comparing the function bodies (section 5). Inventory note added. |
| Phase-1 request function (8 arguments) removed by 20261209 | Low | Nothing live uses it. Verified 10 of 10 after either order. |
| Email queue table exists but no sender is deployed | None | Nothing is sent from the database; the sender is not deployed (needs your approval) |
| Rollbacks delete data | High if used | 20261207 refuses while rows exist; 20261208 deletes bookings (export first); 20261209 deletes phase-2 data |
| Verification ran on a production-SHAPED copy, not the live database | Medium | Copy rebuilt from catalog reads (exact columns, constraints, policies, grants). Not reproduced: primary-key and index names, Supabase internals. The live check after applying is the real proof. |
| Re-running 20261208 after 20261209 | None | Refuses with a clear error and changes nothing (tested) |

## 5. Exact changes made in this review (repo only, not production)

**Deposit wording (decision 2):**
- `20261207`: quote deposit default **50 -> 25** (`deposit_percent integer not null default 25`). Verification now has 12 checks, including this default.
- `admin.html`: quote form label "Deposit % (default 50)" -> "(default 25)"; quote fallback 50 -> 25 (used only when a quote has no value).
- `admin.html` invoice split: button "Split 50/50" -> "Split 25/75"; the math is now in `invoice-split.js` (`SiteSpringInvoiceSplit.splitAmounts`: deposit = total × 25%, rounded to the nearest cent; refuses a split where either side would be under one cent; moved out of `admin.html` after this review and tested in `test/invoice_split.test.mjs`); descriptions say "25% deposit" and "remaining 75% balance". The split was hard-coded to half before.
- `pay.html`: the label for a deposit invoice is "(deposit)", without a percentage. Invoices already split at 50% keep their amounts, so a fixed "25%" label would be wrong for them.
- `terms.html` section 5: "25% deposit" in both places. The owner-approval note still says the payment terms are not yet approved by the owner. The 25% is the Founder's decision; the other terms remain unapproved.
- `docs/sales/04-quote-proposal-templates.md`: placeholder already 25.
- `docs/sales/06-packages-and-pricing.md`: "25% deposit, 75% before launch".
- `docs/PAYPAL.md`, `supabase/README.md`: wording updated to 25%.
- `supabase/migrations/20261206_paypal_online_payments.sql`: comment only, "(full / deposit / balance)". That file is not applied, so the change is safe.
- Left unchanged on purpose: booking deposits (`bk_services.deposit_cents`, fixed dollar amounts, none set by default); stored invoice descriptions that already say "(50% deposit)" on invoices split before this change.

**Demo closure (decision 1, hardening):**
- `20261208` seed: `booking_enabled = false` added, with a comment.
- Tests that open the demo on the scratch database now set `booking_enabled = true` explicitly: `test/sql/isolation.sql`, `test/sql/rollback_test.sh` (two places), `test/e2e/run.sh`. Production is not affected; these run only on scratch databases.

**Inventory note:** `MIGRATION_INVENTORY_2026-12-07.txt` is a catalog diff. It does not show same-signature body redefinitions. See section 5a below.

### 5a. 20261209 redefinitions (body diff against 20261208)

- `bk_public_catalog`: the business is `enabled` only when booking is on AND (consent is not required OR a privacy link is set). Services and hours are empty unless that holds. Adds `privacy_url`, `terms_url` and `require_consent` to the public business object.
- `bk__slots`: adds a one-day window on existing appointments (`appt_date between p_date - 1 and p_date + 1`).
- `bk_request_appointment`: 9 arguments (adds `p_consent`); refuses when consent is required and not given; requires the privacy-link rule above.

## 6. Verification results (scratch databases only)

| Test | Result |
|---|---|
| Apply order A: 20261207 -> 20261208 -> 20261209 on the production-shaped copy | Success, all three |
| Apply order B: 20261208 -> 20261209 -> 20261207 | Success, all three |
| Booking verification `post_apply_checks.sql` (both orders) | **10 of 10 ok** |
| CRM verification `post_apply_checks_crm.sql` (both orders) | **12 of 12 ok** |
| Isolation suite (351 checks at the time of this review), stand-in schema | **351 pass, 0 fail** (with `booking_enabled = true` set explicitly for the test businesses). Now 354 after the 20261210 fail-closed tests; see `MIGRATION_REVIEW_20261210.md` |
| Isolation suite (351 checks at the time of this review), production-shaped schema | **351 pass, 0 fail**. Now 354 (same note) |
| Repeat: 20261207 and 20261209 re-run | Harmless |
| Repeat: 20261208 after phase 2 | **Refused**, and every function and policy unchanged; verification still 10 of 10 |
| CRM behaviour: admin can use it; non-admin and anonymous cannot; constraints refuse bad stage, no party, negative amount; default deposit 25 | **12 of 12** |
| 20261207 rollback: refuses with rows; removes only CRM objects when empty; booking still 10 of 10 | **6 of 6** |
| Demo closed after 20261208 **alone** (scratch database): catalog shows `enabled=false`, 0 services; an anonymous request returns `BOOKING_CLOSED` and creates no appointment | Verified |
| Rollback suite for 20261208 and 20261209 (seed closed on a fresh database; rollback scenarios) | Pass in the final suite run (see below) |
| Full suite (`test/run_all.sh`), final state of this commit | **26 of 26 suites PASS, 0 FAIL when this review was written. At the current commit: 30 of 30 suites PASS, 0 FAIL** (includes the isolation suite on both schemas at 351/351 when written and 354/354 now, both apply orders, repeat safety, both rollback suites, the CRM apply and rollback tests, and the end-to-end widget at 25/25) |

## 7. Rollback order (if needed after applying)

1. `20261209_booking_phase2_down.sql` (phase-2 data only)
2. `20261208_booking_multitenant_down.sql` (**all bookings**; export first)
3. `20261207_crm_prospects_quotes_down.sql` (independent; refuses while rows exist)

Back up before any rollback. Rollbacks never touch the CRM, invoices, payments or PayPal tables.

## 8. Steps to run after your approval (SQL editor, project jyzogizsoobgoipsuxkm)

1. Confirm backup (dashboard backups, or `docs/booking/SUPABASE_BACKUP_2026-12-07.md`).
2. Paste `supabase/migrations/20261207_crm_prospects_quotes.sql`, run once. Expect: "Success. No rows returned".
3. Paste `supabase/migrations/20261208_booking_multitenant.sql`, run once. Expect success. It inserts the demo business, closed.
4. Paste `supabase/migrations/20261209_booking_phase2.sql`, run once. Expect success.
5. Paste `supabase/verify/post_apply_checks.sql`: 10 rows, all `true`. Paste `supabase/verify/post_apply_checks_crm.sql`: 12 rows, all `true`.
6. Re-run the pre-flight counts: `clients` 0, `invoices` 0, `payments` 0, `services` 16 (plus the 20 demo services in the booking tables, separate). Any change means stop and roll back.
7. Security Advisor: expect only the known leaked-password warning, plus the intentional anonymous functions.

## 9. Live database state (read-only check, this session)

- **Applied migration history** (`list_migrations`): eight versions, `20261130021051`, `20261130021149`, `20261201170321`, `20261203184810`, `20261203200510`, `20261203211114`, `20261203222956`, `20261206001533` (`restrict_cascade_deletes`).
- **The repo file `20261206_paypal_online_payments.sql` is NOT applied.** The live `20261206001533` is a different migration. `LIVE_PREFLIGHT_2026-12-07.md` says "20261206" and can be misread as this file.
- **Live `invoices` table** has no `kind` and no `pay_token` column. Both come from the unapplied 20261206 file. Effects: the "Split 25/75" button is not shown on the live admin page (it needs `pay_token`), and the pay-link flow is not live. The live table does have `description`, `notes`, `paid_at` and the other columns the current invoice form uses.
- **Quotes:** the `quotes` table does not exist live yet. The quote screen needs 20261207 applied first.
