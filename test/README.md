# Tests
Run everything: `PGHOST=<dir> PGPORT=5544 PGUSER=postgres test/run_all.sh` (needs node 18+, python3 + playwright, and a SCRATCH PostgreSQL). Nothing here touches production.

- `paypal_core.test.mjs`, `vendor_script.test.mjs`, `notify_core.test.mjs`: `node --test test/<file>`
- `sql/run.sh`: isolation suite (`isolation.sql`) + phase-2 suite (`phase2.sql`) on a scratch PostgreSQL. Fails if any test block aborts.
- `sql/rollback_test.sh`: proves both rollback scripts remove only booking objects and keep CRM/payment data.
- `browser/*.py`: Playwright UI tests with an in-memory stand-in for the login library (`stub.js`). They test the screens, not the database.
- `e2e/run.sh`: the REAL widget in a browser against the REAL public SQL functions on a scratch PostgreSQL (through `e2e/rpc_proxy.py`, a small stand-in for Supabase's REST gateway). Not tested here: the real Supabase gateway, Auth and email providers.
- `browser/book_page.py`: the standalone per-business booking page at phone and desktop width (touch targets, unsafe links, bad or unknown business names).
- Scale tests (30,000 stored bookings, neighbouring-day slot correctness) are in `sql/phase2.sql` section P10; the Founder overview is P11.

## Mutation checks (tests proven able to fail)
Each of these was broken on purpose in a scratch copy and the suites failed as they should: no visitor throttle, owner allowed to invite owners, invitation claim not rate limited, audit log containing an email address, email queue leaking an internal note, consent not checked, anon allowed to claim an invitation, widget accepting a `javascript:` privacy link, a full rollback missing a new function.
Known weakness: the "slot lookup stays fast" test cannot tell the old query from the new one at 30,000 rows (both take about 1 ms).

## Phase 3 additions
- `notify_db.test.mjs`: real sender logic + real queue functions on a scratch PostgreSQL, fake provider (dry runs, cap, retries, no secrets stored, sender functions closed to anon/signed-in users).
- `browser/states.py`: loading, error and empty states of the booking page and widget (catalog down, no services, availability down, no free times, double click, network drop, each error code).
- `browser/mobile_overflow.py`: at 320, 360 and 390 px, every owner and Founder screen (bookings, services, opening hours, team, settings, activity, privacy tools, embed, security, all-businesses, new-business dialog): nothing may stick out past the screen edge and the page may not scroll sideways.
- `sql/phase2.sql` P12: all 42 status transitions. `sql/rollback_test.sh` scenario 4: phase 1 refuses to run over phase 2.
- `browser/admin_bookings.py`: bounded loading window and period selector.


## Added in launch prep
`sql/run_verify.sh` (post-apply verification on a fresh install), `browser/mobile_overflow.py` (every owner/Founder screen at 320/360/390 px), scale tests in `admin_bookings.py`, ref-code collision and constraint tests in `sql/phase2.sql`, pre-flight refusal and seed checks in `sql/rollback_test.sh`.
