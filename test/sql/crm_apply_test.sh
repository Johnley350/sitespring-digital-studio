#!/bin/bash
# Proves migration 20261207 (CRM prospects + quotes) on a SCRATCH PostgreSQL only: applies cleanly, applies twice, verification passes,
# admin can use it, a non-admin / anonymous user cannot, constraints hold, and existing CRM policies/grants are unchanged. Exit 1 on failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; MG="$D/../../supabase/migrations"; V="$D/../../supabase/verify"
Q="psql -q -At -X -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
db(){ $Q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; }
FP="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' and tablename not in ('prospects','quotes') union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not in ('prospects','quotes')) s"
db crm1; $Q -d crm1 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" >/dev/null 2>&1
BEFORE=$($Q -d crm1 -c "$FP")
$Q -d crm1 -f "$MG/20261207_crm_prospects_quotes.sql" >/dev/null 2>&1 && a1=ok || a1=fail; chk "CRM migration applies cleanly" "$a1" ok
$Q -d crm1 -f "$MG/20261207_crm_prospects_quotes.sql" >/dev/null 2>&1 && a2=ok || a2=fail; chk "...and a second run is harmless" "$a2" ok
OUT=$($Q -F'|' -d crm1 -f "$V/post_apply_checks_crm.sql"); BAD=$(echo "$OUT" | awk -F'|' '$3!="t"' | wc -l); N=$(echo "$OUT" | wc -l); chk "CRM verification: all 12 checks ok" "$BAD/$N" "0/12"
D2=$($Q -d crm1 -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"11111111-1111-4111-8111-111111111111\",\"app_metadata\":{\"role\":\"admin\"}}', false); with p as (insert into public.prospects(business_name) values ('Default test') returning id) insert into public.quotes(prospect_id,title,amount) select id,'Default deposit',100 from p; select deposit_percent from public.quotes where title='Default deposit';" 2>&1 | tail -1)
chk "a new quote defaults to a 25 percent deposit (stored value)" "$D2" 25
chk "existing CRM/booking policies and grants unchanged (new prospects/quotes objects excluded)" "$($Q -d crm1 -c "$FP")" "$BEFORE"
# admin (Founder) can create a prospect and a quote; the quote number is generated
A=$($Q -d crm1 -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"11111111-1111-4111-8111-111111111111\",\"app_metadata\":{\"role\":\"admin\"}}', false); insert into public.prospects(business_name,stage) values ('Acme Salon','new'); insert into public.quotes(prospect_id,title,amount) select id,'Website',499 from public.prospects where business_name='Acme Salon'; select quote_number from public.quotes;" 2>&1 | tail -1)
chk "admin can create a prospect and a quote, number generated (format Q-nnnn)" "$(echo "$A" | grep -cE '^Q-[0-9]{4}$')" 1
# a signed-in NON-admin sees nothing and cannot write
NA=$($Q -d crm1 -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"22222222-2222-4222-8222-222222222222\",\"app_metadata\":{\"role\":\"customer\"}}', false); select count(*) from public.prospects;" 2>&1 | tail -1)
chk "non-admin sees no prospects" "$NA" 0
NW=$($Q -d crm1 -c "set role authenticated; select set_config('request.jwt.claims','{\"sub\":\"22222222-2222-4222-8222-222222222222\",\"app_metadata\":{\"role\":\"customer\"}}', false); insert into public.prospects(business_name) values ('x');" 2>&1 | grep -c "row-level security\|permission denied")
chk "non-admin cannot insert a prospect" "$NW" 1
# anonymous: no access at all
AN=$($Q -d crm1 -c "set role anon; select count(*) from public.quotes;" 2>&1 | grep -c "permission denied")
chk "anonymous cannot read quotes" "$AN" 1
# constraints
C1=$($Q -d crm1 -c "insert into public.prospects(business_name,stage) values ('Bad','bogus');" 2>&1 | grep -c "check constraint")
chk "invalid prospect stage is refused" "$C1" 1
C2=$($Q -d crm1 -c "insert into public.quotes(title,amount) values ('No party',100);" 2>&1 | grep -c "quotes_has_party")
chk "a quote with no client or prospect is refused" "$C2" 1
C3=$($Q -d crm1 -c "insert into public.quotes(prospect_id,title,amount) select id,'Neg',-5 from public.prospects limit 1;" 2>&1 | grep -c "check constraint")
chk "a negative quote amount is refused" "$C3" 1
db crm1b; $Q -d crm1b -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" >/dev/null 2>&1
echo "crm_apply: $([ $fail = 0 ] && echo ALL PASS || echo SOME FAILED)"; exit $fail
