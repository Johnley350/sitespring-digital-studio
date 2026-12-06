# Tests
Run everything: `PGHOST=<dir> PGPORT=5544 PGUSER=postgres test/run_all.sh` (needs node 18+, python3 + playwright, and a SCRATCH PostgreSQL). Nothing here touches production.

- `paypal_core.test.mjs`, `vendor_script.test.mjs`, `notify_core.test.mjs`: `node --test test/<file>`
- `sql/run.sh`: isolation suite (`isolation.sql`) + phase-2 suite (`phase2.sql`) on a scratch PostgreSQL. Fails if any test block aborts.
- `sql/rollback_test.sh`: proves both rollback scripts remove only booking objects and keep CRM/payment data.
- `browser/*.py`: Playwright UI tests with an in-memory stand-in for the login library (`stub.js`). They test the screens, not the database.
- `e2e/run.sh`: the REAL widget in a browser against the REAL public SQL functions on a scratch PostgreSQL (through `e2e/rpc_proxy.py`, a small stand-in for Supabase's REST gateway). Not tested here: the real Supabase gateway, Auth and email providers.
