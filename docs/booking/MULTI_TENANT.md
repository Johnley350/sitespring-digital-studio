# SiteSpring booking platform: multi-client architecture

**Status: code complete and tested locally. The migration (`supabase/migrations/20261208_booking_multitenant.sql`) is NOT applied, and nothing is merged or deployed.** It replaces the earlier single-tenant draft, which was never applied.

## What it is
One shared Supabase project serves many independent client businesses. Lumen & Lace (the fictional demo salon) is business #1, slug `lumen-lace`.

| Piece | File |
|---|---|
| Database (tables, row level security, functions, Lumen seed) | `supabase/migrations/20261208_booking_multitenant.sql` |
| Reusable public booking widget (one script for every client site) | `booking-widget.js` (+ optional `booking-widget.css`) |
| Widget markup example for a new client | `docs/booking/widget-example.html` |
| Client owner/staff portal (own business only) | `portal.html`, `portal.js`, `portal.css` |
| Founder view across all businesses | `admin.html` > Bookings |
| Shared bookings admin UI used by both | `booking-admin.js` |
| New-client onboarding SQL template | `supabase/templates/onboard_business.sql` |

## Isolation model
- Every row has a `business_id`. The tables are `bk_businesses`, `bk_members`, `bk_services`, `bk_hours`, `bk_appointments`.
- **Public visitors (anon)** have no table access at all. They can call exactly three functions, each scoped by business slug: `bk_public_catalog` (that business's services, prices, hours, no personal data), `bk_available_slots` (open times only), `bk_request_appointment` (validates, then saves a PENDING request).
- **Business owner / staff** are ordinary Supabase users listed in `bk_members`. Row level security shows them only their own business's rows. Staff manage appointments. Owners also manage services, hours and settings, and can switch online booking on/off. **Members (who has access) are managed by the Founder only.**
- **Founder** is the existing `public.is_admin()` role (JWT `app_metadata.role = admin`) and can access every business. Owners and staff are NOT given that role, so the CRM, quotes, invoices, payments and PayPal tables (which require it) stay closed to them.
- **Admin functions** (`bk_admin_set_status`, `bk_admin_reschedule`) take only an appointment id. The server looks up that appointment's business and re-checks membership. An id from another business returns NOT_FOUND, so neither access nor existence leaks. Members can only be changed through `bk_add_member`, `bk_remove_member` and `bk_list_members`, which are **Founder-only**. An owner gets the identical `FORBIDDEN` answer for every email, so owners cannot discover which people have accounts (tested).
- The database enforces that an appointment's service belongs to the same business (composite foreign key). Capacity, lead time, horizon, spam caps (pending per email, pending total) and the double-booking lock are all per business. Each business has its own timezone.
- **Audit:** every status change or reschedule stores who did it (`status_changed_by`, taken from the login, never from input; it cannot be forged or edited directly). Customer requests have no actor. If an account is deleted the booking is kept and the pointer is cleared. The admin and portal show "changed by you / another account".
- Owners cannot change their own slug or Founder pause switch (`status`). Founder-only.
- The migration only creates `bk_*` objects. It does not alter any existing table, policy or function (proved by a policy/grant fingerprint test).

## Test evidence (all local, nothing on production)
A scratch PostgreSQL 16 instance with a mock of Supabase auth/roles was built from scratch and the real migration applied to it.
(Phase 1 figure, kept for history.) - **132 SQL isolation checks, 0 failures** (`run_sql_tests.sh` in the scratchpad). They cover, for Business A against Business B: read, create, modify, delete, cancel, approve, reschedule, service/hours/settings edits, member management, `p_exclude` abuse, moving rows across businesses, direct table writes, staff vs owner limits, no-membership users, forged `user_metadata` admin claims, Founder access, paused/disabled businesses, per-business capacity and caps, validation, anon privileges, and "existing tables unchanged". The suite also checks CRM/invoice/payment tables stay closed to owners and staff.
- **Mutation check:** the suite was run against three deliberately broken copies of the migration (membership check always true; cross-business check removed from the admin function; service lookup not scoped by business). Each was caught.
- **Rollback test:** 8/8 (`test/sql/rollback_test.sh`): the rollback removes every booking object and leaves existing tables, policies, permissions, rows and auth users identical; see `supabase/rollback/README.md`.
- **Vendoring tool test:** 4/4 against a fake registry (good download, tampered download, unreachable registry, `--check`); see `docs/booking/SUPPLY_CHAIN.md`.
- Browser tests: booking widget 40/40 (includes a second business using the same widget), admin 26/26, multi-business admin and portal 24/24, salon page 39/39, plus the full existing regression (UI, CRM, PayPal sandbox, XSS, payments) all passing.

## NOT proven / still required
- Not yet run against the real Supabase project (needs your approval to apply). The real project's `auth.users`, API roles and grants differ slightly from the local mock, so a live isolation test with real owner accounts must follow the apply.
- No customer notifications (email/SMS). Owners must contact customers.
- No owner-facing screens yet to edit services or hours (the database already allows owners to do this under row level security), and members are Founder-only by design. Until a UI exists the Founder does these through SQL or the Supabase table editor using `onboard_business.sql`.
- **Login library is still loaded from jsDelivr until the vendoring step is run** (see `docs/booking/SUPPLY_CHAIN.md`). That step needs internet access, which the build sandbox lacks, so it is a required step before merging.
- No CAPTCHA. Spam defense is the honeypot plus per-business caps.
- Shared project risk: all clients share one database and one free-tier quota, and a future policy mistake could leak across clients. Keep the isolation suite and re-run it on every change to `bk_*`.
- Each client is the owner of its customers' data. Before onboarding real clients, decide the privacy notice, data retention and deletion process (owners can delete appointments), and have the terms reviewed (OWNER DECISION).
- Portal sign-in uses Supabase email and password with no MFA. Founder must create accounts and reset passwords.

## Phase 2 additions (migration `20261209_booking_phase2.sql`, NOT applied)
Audit log, abuse throttle, consent, email queue, invitations, Founder one-call onboarding, privacy tools: see `README.md` and `SECURITY.md`. Same isolation rules: every new table carries `business_id` (except the throttle counters, which hold only hashed keys), RLS is on for all nine `bk_` tables, and the new functions check the caller's role for the target business.
Test evidence now: 265 SQL checks (132 isolation + 133 phase 2 and scale), rollback tests for phase 2 only and full, 25 end-to-end checks of the real widget against the real SQL functions, 54 management-screen checks, 16 booking-page checks, plus the earlier suites. Run everything with `test/run_all.sh`.
