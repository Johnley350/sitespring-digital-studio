# Tests
- `paypal_core.test.mjs`: `node --test test/paypal_core.test.mjs`
- `sql/run.sh`: multi-client isolation suite on a SCRATCH PostgreSQL (see header). Never point it at production.
- `browser/*.py`: Playwright (Python) UI tests with mocked Supabase calls: `python3 test/browser/booking_widget.py` etc.
- `sql/rollback_test.sh`: proves the rollback script removes only booking objects (scratch PostgreSQL only).
- `vendor_script.test.mjs`: `node --test test/vendor_script.test.mjs` (local fake registry, no internet).
