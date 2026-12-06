#!/bin/bash
# Proves the rollback script removes only booking objects. SCRATCH PostgreSQL only (see run.sh header). Exit 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; R="$D/../../supabase/rollback/20261208_booking_multitenant_down.sql"; M="$D/../../supabase/migrations/20261208_booking_multitenant.sql"
P="psql -q -At -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
$P -d postgres -c "drop database if exists bk_rb" -c "create database bk_rb" >/dev/null 2>&1; P="$P -d bk_rb"
$P -f "$D/bootstrap.sql" >/dev/null
FP="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s"
DATA="select (select count(*) from public.clients)||'/'||(select count(*) from public.invoices)||'/'||(select count(*) from public.payments)||'/'||(select count(*) from auth.users)"
$P -c "insert into auth.users(email) values ('a@x.test')" >/dev/null
BEFORE_FP=$($P -c "$FP"); BEFORE_DATA=$($P -c "$DATA")
$P -f "$M" >/dev/null 2>&1; chk "migration applies" "$($P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%' and c.relkind='r'")" "5"
$P -c "set role anon" -c "select public.bk_request_appointment('lumen-lace','Brow tint',(current_date+3 + ((3 - extract(dow from current_date+3)::int + 7) % 7)),'10:00','Roll Back','rb@x.test','4075550100')" >/dev/null
chk "booking data exists before rollback" "$($P -c "select count(*) from public.bk_appointments")" "1"
$P -f "$R" >/dev/null 2>&1; chk "rollback runs" "$?" "0"
chk "no bk_ tables or functions remain" "$($P -c "select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%')+(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%')")" "0"
chk "policy/permission fingerprint of existing tables identical to before" "$($P -c "$FP")" "$BEFORE_FP"
chk "CRM/invoice/payment/auth rows unchanged" "$($P -c "$DATA")" "$BEFORE_DATA"
$P -f "$R" >/dev/null 2>&1; chk "second run is harmless" "$?" "0"
$P -f "$M" >/dev/null 2>&1; chk "migration can be re-applied after rollback" "$($P -c "select count(*) from public.bk_businesses")" "1"
[ $fail = 0 ] && echo "ROLLBACK TEST: ALL PASS" || { echo "ROLLBACK TEST: FAILURES"; exit 1; }
