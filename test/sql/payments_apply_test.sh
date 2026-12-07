#!/bin/bash
# Proves, on a SCRATCH PostgreSQL only: (1) the payments migration applies cleanly after phases 1+2, twice in a row (repeatable), and its post-apply
# verification script passes; (2) its guards refuse a bad starting point; (3) the rollback refuses to destroy real payments, then removes ONLY the payment
# objects and leaves bookings and everything else untouched; (4) booking still works after the rollback. Exit 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; MG="$D/../../supabase/migrations"; V="$D/../../supabase/verify"; RB="$D/../../supabase/rollback/20261210_booking_payments_down.sql"
Q="psql -q -At -X -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
db(){ $Q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; }
# --- (2) guard: payments migration on a database without phase 2 must refuse and change nothing
db bk_pg1; $Q -d bk_pg1 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" >/dev/null 2>&1
OUT=$($Q -d bk_pg1 -f "$MG/20261210_booking_payments.sql" 2>&1); echo "$OUT" | grep -q "PREREQUISITE MISSING" && r=refused || r=applied
chk "payments migration refuses to run without phase 2" "$r" refused
chk "...and left no payment objects behind" "$($Q -d bk_pg1 -c "select to_regclass('public.bk_payments') is null")" t
# --- (1) apply, verify, apply again
db bk_pg2; $Q -d bk_pg2 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" >/dev/null 2>&1
BAD0=$($Q -F'|' -d bk_pg2 -f "$V/post_apply_checks.sql" | awk -F'|' '$3!="t"' | wc -l); chk "original verify passes before the payments migration (10 ok)" "$BAD0" 0
FP="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' and tablename not like 'bk\_%' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s"
BEFORE=$($Q -d bk_pg2 -c "$FP")
$Q -d bk_pg2 -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1 && a1=ok || a1=fail; chk "payments migration applies cleanly" "$a1" ok
$Q -d bk_pg2 -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1 && a2=ok || a2=fail; chk "...and applying it a second time is harmless" "$a2" ok
OUT=$($Q -F'|' -d bk_pg2 -f "$V/post_apply_checks_payments.sql"); echo "$OUT" | sed 's/^/  /'
BAD=$(echo "$OUT" | awk -F'|' '$3!="t"' | wc -l); N=$(echo "$OUT" | wc -l); chk "payments post-apply verification: all 12 checks ok" "$BAD/$N" "0/12"
chk "existing CRM/invoice/payment tables: policies and grants unchanged by the migration" "$($Q -d bk_pg2 -c "$FP")" "$BEFORE"
# --- (3) rollback: refuses with real payments, then removes only payment objects
$Q -d bk_pg2 -c "
 insert into public.bk_businesses(slug,name,privacy_url,require_consent,capacity,lead_minutes,horizon_days) values ('rb-pay','Rb Pay','https://x.test/p',false,5,0,60);
 insert into public.bk_hours(business_id,dow,open_time,close_time) select id,g,'09:00','17:00' from public.bk_businesses, generate_series(0,6) g where slug='rb-pay';
 insert into public.bk_services(business_id,category,name,price_text,duration_min,deposit_cents) select id,'A','Cut','\$30',30,2000 from public.bk_businesses where slug='rb-pay';
 insert into public.bk_pay_settings(business_id,deposits_enabled) select id,true from public.bk_businesses where slug='rb-pay';" >/dev/null
$Q -d bk_pg2 -c "set role anon; set request.headers = '{\"cf-connecting-ip\":\"198.51.100.21\"}'; select public.bk_request_appointment('rb-pay','Cut',(now()+interval '3 days')::date,'10:00','Rb One','rb1@x.test','4075550111')" >/dev/null
REF=$($Q -d bk_pg2 -c "select ref_code from public.bk_appointments where customer_email='rb1@x.test'")
TOK=$($Q -d bk_pg2 -c "set role anon; set request.headers = '{\"cf-connecting-ip\":\"198.51.100.20\"}'; select public.bk_pay_token('$REF','rb1@x.test')" | tail -1)
$Q -d bk_pg2 -c "set role service_role; select public.bk_pay_order_created('$TOK','RBORDER-001'); select public.bk_pay_record('RBORDER-001','RBCAP-0001',2000,'USD')" >/dev/null 2>&1
chk "a real payment is recorded before the rollback test" "$($Q -d bk_pg2 -c "select count(*) from public.bk_payments where status='completed'")" 1
OUT=$($Q -d bk_pg2 -f "$RB" 2>&1); echo "$OUT" | grep -q "REFUSED: real payments exist" && r=refused || r=ran
chk "rollback REFUSES while real payments exist and nothing was removed" "$r/$($Q -d bk_pg2 -c "select count(*) from public.bk_payments")" "refused/1"
$Q -d bk_pg2 -c "select set_config('bk.i_have_exported_payments','yes',false)" -f "$RB" >/dev/null 2>&1 && r=ran || r=failed; chk "rollback runs after the explicit export confirmation" "$r" ran
chk "payment tables and functions are gone" "$($Q -d bk_pg2 -c "select count(*) from pg_class where relname in ('bk_payments','bk_refunds','bk_pay_tokens','bk_paypal_events','bk_pay_settings') and relnamespace='public'::regnamespace")/$($Q -d bk_pg2 -c "select count(*) from pg_proc where proname like 'bk\_pay\_%' or proname like 'bk\_\_deposit%' or proname='bk_deposit_info'")" "0/0"
chk "bookings, services and businesses are untouched" "$($Q -d bk_pg2 -c "select (select count(*) from public.bk_appointments where customer_email='rb1@x.test')||'/'||(select count(*) from public.bk_services where name='Cut' and business_id=(select id from public.bk_businesses where slug='rb-pay'))")" "1/1"
chk "existing CRM/invoice/payment tables unchanged by the rollback" "$($Q -d bk_pg2 -c "$FP")" "$BEFORE"
chk "original verify passes again after the rollback (10 ok)" "$($Q -F'|' -d bk_pg2 -f "$V/post_apply_checks.sql" | awk -F'|' '$3!="t"' | wc -l)" 0
# --- (4) booking still works after the rollback
r=$($Q -d bk_pg2 -c "set role anon; set request.headers = '{\"cf-connecting-ip\":\"198.51.100.22\"}'; select (public.bk_request_appointment('rb-pay','Cut',(now()+interval '4 days')::date,'11:00','Rb Two','rb2@x.test','4075550112'))->>'status'" | tail -1); chk "a new booking works after the rollback" "$r" pending
# re-apply after rollback
$Q -d bk_pg2 -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1 && a=ok || a=fail; chk "payments migration re-applies after a rollback" "$a" ok
for d in bk_pg1 bk_pg2; do $Q -d postgres -c "drop database if exists $d" >/dev/null 2>&1; done
[ "$fail" = 0 ] && echo "PAYMENTS APPLY/ROLLBACK: ALL PASS" || { echo "PAYMENTS APPLY/ROLLBACK: FAILURES"; exit 1; }
