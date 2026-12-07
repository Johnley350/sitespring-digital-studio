#!/bin/bash
# Proves the 20261207 rollback on a SCRATCH database: refuses while rows exist, removes ONLY the CRM objects once empty, leaves the booking
# verification (10/10) and the existing CRM policies/grants unchanged. Exit 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; MG="$D/../../supabase/migrations"; RB="$D/../../supabase/rollback/20261207_crm_prospects_quotes_down.sql"; V="$D/../../supabase/verify"
Q="psql -q -At -X -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
FP="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' and tablename not in ('prospects','quotes') union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not in ('prospects','quotes')) s"
$Q -d postgres -c "drop database if exists crmrb" -c "create database crmrb" >/dev/null 2>&1
$Q -d crmrb -f "$D/prod_shape.sql" >/dev/null 2>&1; $Q -d crmrb -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" -f "$MG/20261207_crm_prospects_quotes.sql" >/dev/null 2>&1
BEFORE=$($Q -d crmrb -c "$FP")
$Q -d crmrb -c "insert into public.prospects(business_name) values ('Keep me');" >/dev/null 2>&1
OUT=$($Q -d crmrb -f "$RB" 2>&1); echo "$OUT" | grep -q "REFUSED" && r=refused || r=ran; chk "rollback refuses while a prospect exists" "$r" refused
chk "...and the prospect is still there" "$($Q -d crmrb -c "select count(*) from public.prospects")" 1
$Q -d crmrb -c "delete from public.prospects;" >/dev/null 2>&1
$Q -d crmrb -f "$RB" >/dev/null 2>&1 && r2=ok || r2=fail; chk "rollback runs once the CRM tables are empty" "$r2" ok
chk "prospects and quotes tables removed" "$($Q -d crmrb -c "select (to_regclass('public.prospects') is null) and (to_regclass('public.quotes') is null) and (to_regclass('public.quote_number_seq') is null)")" t
chk "existing CRM/booking policies and grants unchanged by the rollback" "$($Q -d crmrb -c "$FP")" "$BEFORE"
chk "booking verification still 10 of 10 after the rollback" "$($Q -F'|' -d crmrb -f "$V/post_apply_checks.sql" | awk -F'|' '$3=="t"' | wc -l)" 10
$Q -d postgres -c "drop database if exists crmrb" >/dev/null 2>&1
echo "crm_rollback: $([ $fail = 0 ] && echo ALL PASS || echo SOME FAILED)"; exit $fail
