## Booking platform (salon-booking into main)
Adds the multi-business booking platform: public booking widget and page, owner portal, Founder bookings screens, email queue, optional PayPal deposits, scripts and tests.

**Live-site impact (reviewed):** `admin.html` (Bookings/Businesses nav only when booking tables exist), `index.html`/`portal.html` (library loading; CSP), `demo/salon/*` (demo now uses the real widget but stays CLOSED until a privacy link is set), new pages `book.html`, `book-pay.html`, `portal.html`. CRM, invoices and existing PayPal invoice code unchanged.
**Also on main already:** `supabase/migrations/20261207_crm_prospects_quotes.sql` (CRM prospects and quotes, unapplied; verify with `post_apply_checks_crm.sql`).
**Not applied by this PR:** no database migration runs from a merge; nothing is deployed to Supabase.
**Before merging:** migrations 20261208/09 applied and verified (10/10), live isolation test passed, vendoring committed (`node scripts/vendor-supabase-js.mjs --check` OK), `bash test/run_all.sh` green.
**After merging:** `bash scripts/smoke_test.sh https://johnley350.github.io/sitespring-digital-studio --expect-vendored`.
**Rollback:** `git revert -m 1 <merge sha>` on main (Pages redeploys); database rollback scripts in `supabase/rollback/` (delete booking data; back up first).
