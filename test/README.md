# Tests
- `paypal_core.test.mjs`: `node --test test/paypal_core.test.mjs`
- `sql/run.sh`: multi-client isolation suite on a SCRATCH PostgreSQL (see header). Never point it at production.
- `browser/*.py`: Playwright (Python) UI tests with mocked Supabase calls: `python3 test/browser/booking_widget.py` etc.
