#!/bin/bash
# FULL REGRESSION for the booking platform and the existing SiteSpring features. Everything runs locally; nothing touches production.
# Needs: node 18+, python3 + playwright (with chromium), and a SCRATCH PostgreSQL 14+ server you can create databases on.
#   PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/run_all.sh
# Prints one line per suite and a final PASS/FAIL. Exit code 1 if anything fails.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; cd "$D/.."; FAIL=0; SUM=""
run(){ local name="$1"; shift; local out; out=$("$@" 2>&1); local rc=$?; local last; last=$(echo "$out" | grep -E "^(SQL ISOLATION|ROLLBACK TEST|[0-9]+ / [0-9]+|# pass|# fail)" | tr '\n' ' '); [ $rc -ne 0 ] && { FAIL=1; echo "$out" | grep -E "^FAIL|^not ok|ERROR" | head -8; }; SUM="$SUM\n$( [ $rc -eq 0 ] && echo PASS || echo FAIL )  $name  ${last:-(rc=$rc)}"; }
run "node: PayPal core"            node --test test/paypal_core.test.mjs
run "node: vendoring tool"         node --test test/vendor_script.test.mjs
run "node: email sender core"      node --test test/notify_core.test.mjs
run "node: email queue + sender against scratch DB (fake provider)" node --test test/notify_db.test.mjs
run "SQL: isolation + phase 2"     bash test/sql/run.sh
run "SQL: rollback scripts"        bash test/sql/rollback_test.sh
run "browser: booking widget"      python3 test/browser/booking_widget.py
run "browser: Founder bookings"    python3 test/browser/admin_bookings.py
run "browser: portal + multi-biz"  python3 test/browser/portal_and_multibiz.py
run "browser: management screens"  python3 test/browser/manage_ui.py
run "browser: per-business booking page + mobile" python3 test/browser/book_page.py
run "browser: error/empty/loading states" python3 test/browser/states.py
run "SQL: post-apply verification script on fresh install" bash test/sql/run_verify.sh
run "browser: phone-width audit (no overflow, all screens)" python3 test/browser/mobile_overflow.py
run "end-to-end: real widget + real SQL functions" bash test/e2e/run.sh
echo -e "$SUM"; [ $FAIL = 0 ] && echo "ALL SUITES PASS" || { echo "SOME SUITES FAILED"; exit 1; }
