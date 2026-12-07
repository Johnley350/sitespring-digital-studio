# Launch status, end of the 2026-12-07 session

## Verified in this session
- Full suite on `salon-booking`: **all suites pass** (exit 0), including the new CRM migration test (`test/sql/crm_apply_test.sh`).
- CRM migration 20261207: applies cleanly, applies twice, verification 11/11, behaviour 11/11 on scratch.
- Supabase backup export and restore check: fingerprint match, 16 of 16 rows (`SUPABASE_BACKUP_2026-12-07.md`).
- Live project read-only: healthy (Postgres 17), RLS enabled on all 10 public tables, 0 booking tables, CRM tables empty, 8 migrations applied (20261207 to 20261210 NOT applied).
- Email templates reviewed (SQL): "request received" says NOT confirmed; approval and rejection wording only after the business acts.

## Found and recorded, not changed (need your decision)
1. **Public contact email mismatch:** the public site and the privacy/terms pages use `llan72403@gmail.com`. Your requested contact is `johnleyjeanlouis26@gmail.com`. Changing a public page is your call.
2. **Email footer has no business contact details** (transactional wording only). Minor; add a contact line before real sends.
3. **Deposit default:** the quotes table defaults to a 50% deposit. Business choice; confirm.
4. **Migration status:** 20261207 is on `main` but unapplied in production. It was missing from the earlier pending list and is now in the runbook.

## Not verified (cannot be done from this environment)
- PayPal Sandbox and Live: no network to PayPal from here; the Edge Function needs a Deno runtime that isn't installed here, so `index.ts` is reviewed by reading only.
- Resend and DNS: no network to the Resend API.
- The live GitHub Pages site: not on the fetch allowlist.
- Real iPhone, real client, real sign-in under row-level security.
