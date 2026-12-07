#!/usr/bin/env bash
# Read-only smoke test of a deployed (or local) SiteSpring site. It only does GET requests. It changes nothing and sends nothing.
#   bash scripts/smoke_test.sh https://johnley350.github.io/sitespring-digital-studio      # after you approved the deploy
#   bash scripts/smoke_test.sh http://localhost:8000                                         # before: python3 -m http.server 8000
# Add --expect-vendored once the vendoring step has been committed (checks no page loads a third-party script).
set -uo pipefail
base="${1:?usage: smoke_test.sh <base-url> [--expect-vendored]}"; base="${base%/}"; vend=0; [ "${2:-}" = "--expect-vendored" ] && vend=1
pass=0; fail=0; ok(){ if [ "$1" = 0 ]; then pass=$((pass+1)); echo "PASS $2"; else fail=$((fail+1)); echo "FAIL $2"; fi; }
get(){ curl -fsS --max-time 20 "$base/$1" 2>/dev/null; }
code(){ curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$base/$1"; }
for p in index.html admin.html portal.html book.html book-pay.html privacy.html terms.html booking-widget.js booking-admin.js pay-config.js; do [ "$(code "$p")" = 200 ]; ok $? "serves $p"; done
get index.html | grep -qi "<form"; ok $? "public inquiry form present on index.html"
get book-pay.html | grep -q 'noindex'; ok $? "book-pay.html is noindex"
get book-pay.html | grep -q "connect-src https://\*.supabase.co"; ok $? "book-pay.html CSP limits connections to Supabase"
for p in admin.html portal.html book.html book-pay.html index.html; do get "$p" | grep -qi "Content-Security-Policy"; ok $? "$p has a Content-Security-Policy"; done
# a service key or PayPal secret must never be in a served file
bad=0; for p in index.html admin.html portal.html book.html book-pay.html booking-widget.js booking-admin.js pay-config.js; do get "$p" | grep -E -q "service_role|sb_secret_|PAYPAL_CLIENT_SECRET|re_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{30,}\.eyJ[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{20,}.*service_role" && bad=1; done; [ $bad = 0 ]; ok $? "no secret-looking text in served pages"
get pay-config.js | grep -q "apiBase"; ok $? "pay-config.js defines the config object (empty until you set it)"
if [ $vend = 1 ]; then for p in admin.html index.html portal.html; do ! get "$p" | grep -q "cdn.jsdelivr.net"; ok $? "$p loads no jsDelivr script"; done; [ "$(code vendor/supabase-js/2.45.4/supabase.js)" = 200 ]; ok $? "vendored supabase.js is served"; else echo "SKIP vendoring checks (pass --expect-vendored after the vendoring commit)"; fi
[ "$(code does-not-exist-$RANDOM.html)" = 404 ]; ok $? "unknown page returns 404"
echo "smoke: $pass passed, $fail failed"; [ "$fail" = 0 ]
