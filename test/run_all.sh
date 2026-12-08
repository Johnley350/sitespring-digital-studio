#!/bin/bash
# FULL REGRESSION for the booking platform and the existing SiteSpring features. Everything runs locally; nothing touches production.
# Needs: node 18+, python3 + playwright (with chromium), and a SCRATCH PostgreSQL 14+ server you can create databases on.
#   PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/run_all.sh
# Prints one line per suite and a final PASS/FAIL. Exit code 1 if anything fails.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; cd "$D/.."; FAIL=0; SUM=""
run(){ local name="$1"; shift; local out; out=$("$@" 2>&1); local rc=$?; local last; last=$(echo "$out" | grep -E "^(SQL ISOLATION|ROLLBACK TEST|[0-9]+ / [0-9]+|# pass|# fail)" | tr '\n' ' '); [ $rc -ne 0 ] && { FAIL=1; echo "$out" | grep -E "^FAIL|^not ok|ERROR" | head -8; echo "--- last lines of $name:"; echo "$out" | tail -12; }; SUM="$SUM\n$( [ $rc -eq 0 ] && echo PASS || echo FAIL )  $name  ${last:-(rc=$rc)}"; }
# WITHDRAWN (PayPal removed 2026-12-07): run "node: PayPal core"            node --test test/paypal_core.test.mjs
run "node: vendoring tool"         node --test test/vendor_script.test.mjs
run "node: email sender core"      node --test test/notify_core.test.mjs
run "node: business legal page generator" node --test test/business_legal.test.mjs
run "node: email queue + sender against scratch DB (fake provider)" node --test test/notify_db.test.mjs
# WITHDRAWN (booking deposits, PayPal-only, 2026-12-07): run "SQL: payments migration apply, verify, rollback" bash test/sql/payments_apply_test.sh
# WITHDRAWN (deposit holds need PayPal deposits, 2026-12-07): run "SQL: hold-expiry schedule, retry, monitoring, rollback (20261211)" bash test/sql/expiry_test.sh
run "backup + restore proof" bash test/backup_restore_test.sh
# WITHDRAWN (PayPal, 2026-12-07): run "node: booking deposits (real DB functions + fake PayPal)" node --test test/bk_payments.test.mjs
run "node: invoice 25/75 split arithmetic + admin wiring" node --test test/invoice_split.test.mjs
# WITHDRAWN (PayPal, 2026-12-07): run "node: real-sandbox script (tested against the fake)" node --test test/paypal_sandbox_script.test.mjs
run "SQL: isolation + phase 2"     bash test/sql/run.sh
run "SQL: isolation on PRODUCTION-SHAPED schema" env BOOT=test/sql/prod_shape.sql bash test/sql/run.sh
run "SQL: migration order + repeat (207/208/209)" bash test/sql/order_test.sh
run "SQL: CRM rollback (20261207)" bash test/sql/crm_rollback_test.sh
run "SQL: rollback scripts"        bash test/sql/rollback_test.sh
run "SQL: migration inventory matches a fresh run (drift check)" python3 test/sql/inventory.py --check
run "edge function: partial type-check (tsc + shims)" bash test/edge/typecheck_partial.sh
run "browser: booking widget"      python3 test/browser/booking_widget.py
run "browser: Founder bookings"    python3 test/browser/admin_bookings.py
run "browser: portal + multi-biz"  python3 test/browser/portal_and_multibiz.py
run "browser: management screens"  python3 test/browser/manage_ui.py
run "browser: per-business booking page + mobile" python3 test/browser/book_page.py
run "browser: error/empty/loading states" python3 test/browser/states.py
# WITHDRAWN (PayPal, 2026-12-07): run "browser: booking deposits (pay page, widget, refund screen)" python3 test/browser/payments_ui.py
run "SQL: post-apply verification script on fresh install" bash test/sql/run_verify.sh
run "SQL: CRM prospects/quotes migration (20261207) apply, verify, security" bash test/sql/crm_apply_test.sh
run "browser: phone-width audit (no overflow, all screens)" python3 test/browser/mobile_overflow.py
run "SQL: six-service catalog migration (scratch: 6 checks, applied twice)" bash test/sql/six_services_test.sh
run "browser: six-service catalog on the homepage (list, fallback, phone width)" python3 test/browser/six_services.py
run "node: six tool logic (website, logo, design, brand, SEO, social)" node --test test/app/tools_core.test.mjs
run "SQL: platform workspace (client, Founder, anonymous and storage access; migration applied twice)" bash test/sql/platform_workspace_test.sh
run "browser: SiteSpring workspace (six tools, projects, files, account, Founder; 390 px)" python3 test/browser/platform_app.py
run "end-to-end: real widget + real SQL functions" bash test/e2e/run.sh
run "deployment smoke test against local server" bash -c '(python3 -m http.server 8798 >/dev/null 2>&1 & echo $! >/tmp/smk.pid); sleep 1; bash scripts/smoke_test.sh http://localhost:8798; rc=$?; kill $(cat /tmp/smk.pid); exit $rc'
echo -e "$SUM"; [ $FAIL = 0 ] && echo "ALL SUITES PASS" || { echo "SOME SUITES FAILED"; exit 1; }
