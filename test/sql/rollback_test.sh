#!/bin/bash
# Proves the rollback script removes only booking objects. SCRATCH PostgreSQL only (see run.sh header). Exit 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; R="$D/../../supabase/rollback/20261208_booking_multitenant_down.sql"; M="$D/../../supabase/migrations/20261208_booking_multitenant.sql"; M2="$D/../../supabase/migrations/20261209_booking_phase2.sql"; R2="$D/../../supabase/rollback/20261209_booking_phase2_down.sql"
P="psql -q -At -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
$P -d postgres -c "drop database if exists bk_rb" -c "create database bk_rb" >/dev/null 2>&1; P="$P -d bk_rb"
$P -f "$D/bootstrap.sql" >/dev/null
FP="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s"
FP2="select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' and tablename not like 'bk\_%' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s"
DATA="select (select count(*) from public.clients)||'/'||(select count(*) from public.invoices)||'/'||(select count(*) from public.payments)||'/'||(select count(*) from auth.users)"
$P -c "insert into auth.users(email) values ('a@x.test')" >/dev/null
BEFORE_FP=$($P -c "$FP"); BEFORE_FP2=$($P -c "$FP2"); BEFORE_DATA=$($P -c "$DATA")
$P -f "$M" >/dev/null 2>&1; chk "phase 1 applies" "$($P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%' and c.relkind='r'")" "5"
$P -f "$M2" >/dev/null 2>&1; chk "phase 2 applies on top" "$($P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%' and c.relkind='r'")" "9"
chk "SEED: on a FRESH database the demo salon (lumen-lace) is CLOSED to the public (no privacy link yet) and exposes no services" "$($P -c "select (public.bk_public_catalog('lumen-lace')->'business'->>'enabled')||'/'||jsonb_array_length(public.bk_public_catalog('lumen-lace')->'services')||'/'||coalesce(public.bk_public_catalog('lumen-lace')->'business'->>'privacy_url','none')")" "false/0/none"
$P -c "update public.bk_businesses set privacy_url='https://example.test/privacy', booking_enabled=true where slug='lumen-lace'" >/dev/null
$P -c "set role anon" -c "set request.headers = '{\"cf-connecting-ip\":\"198.51.100.40\"}'" -c "select public.bk_request_appointment('lumen-lace','Brow tint',(current_date+3 + ((3 - extract(dow from current_date+3)::int + 7) % 7)),'10:00','Roll Back','rb@x.test','4075550100',null,true)" >/dev/null
chk "booking data exists before rollback" "$($P -c "select count(*) from public.bk_appointments")" "1"
$P -f "$R" >/dev/null 2>&1; chk "rollback runs" "$?" "0"
chk "no bk_ tables or functions remain" "$($P -c "select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%')+(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%')")" "0"
chk "policy/permission fingerprint of existing tables identical to before" "$($P -c "$FP")" "$BEFORE_FP"
chk "CRM/invoice/payment/auth rows unchanged" "$($P -c "$DATA")" "$BEFORE_DATA"
$P -f "$R" >/dev/null 2>&1; chk "second run is harmless" "$?" "0"
$P -f "$M" >/dev/null 2>&1; chk "phase 1 can be re-applied after rollback" "$($P -c "select count(*) from public.bk_businesses")" "1"
# --- scenario 2: roll back ONLY phase 2, keep phase 1 data
$P -f "$M2" >/dev/null 2>&1
$P -c "update public.bk_businesses set privacy_url='https://example.test/privacy', booking_enabled=true where slug='lumen-lace'" >/dev/null
$P -c "set role anon" -c "set request.headers = '{\"cf-connecting-ip\":\"198.51.100.41\"}'" -c "select public.bk_request_appointment('lumen-lace','Gel manicure',(current_date+3 + ((3 - extract(dow from current_date+3)::int + 7) % 7)),'10:00','Keep Me','keep@x.test','4075550100',null,true)" >/dev/null
chk "scenario 2: booking exists with consent recorded" "$($P -c "select count(*) from public.bk_appointments where consent_at is not null")" "1"
$P -f "$R2" >/dev/null 2>&1; chk "scenario 2: phase-2 rollback runs" "$?" "0"
chk "scenario 2: only phase-1 tables remain (5)" "$($P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%' and c.relkind='r'")" "5"
chk "scenario 2: phase-1 booking data kept" "$($P -c "select count(*) from public.bk_appointments")" "1"
chk "scenario 2: policy/permission fingerprint of existing tables identical" "$($P -c "$FP2")" "$BEFORE_FP2"
chk "scenario 2: CRM/invoice/payment/auth rows unchanged" "$($P -c "$DATA")" "$BEFORE_DATA"
$P -f "$R2" >/dev/null 2>&1; chk "scenario 2: second run is harmless" "$?" "0"
$P -f "$M" >/dev/null 2>&1; chk "scenario 2: re-running phase 1 restores its functions" "$($P -c "select count(*) from pg_proc where proname='bk_request_appointment' and pronargs=8")" "1"
$P -f "$M2" >/dev/null 2>&1; chk "scenario 2: phase 2 can be re-applied" "$($P -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%' and c.relkind='r'")" "9"
$P -f "$R" >/dev/null 2>&1; chk "scenario 3: full rollback removes phase 1 AND 2" "$($P -c "select (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%')+(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%')")" "0"
# --- scenario 4: re-running phase 1 over phase 2 must be refused (it would restore the unprotected request function)
$P -f "$M" >/dev/null 2>&1; $P -f "$M2" >/dev/null 2>&1
$P -f "$M" >/dev/null 2>&1; RC=$?; chk "scenario 4: phase 1 refuses to run over phase 2" "$([ $RC -ne 0 ] && echo refused || echo ran)" "refused"
chk "scenario 4: the protected 9-argument request function is still the only one" "$($P -c "select count(*)||'/'||max(pronargs) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='bk_request_appointment'")" "1/9"
# --- scenario 5: pre-flight guards and all-or-nothing behaviour (SCRATCH databases)
Q="psql -q -At -X"
$Q -d postgres -c "drop database if exists bk_rb5" -c "create database bk_rb5" >/dev/null 2>&1
OUT=$($Q -v ON_ERROR_STOP=1 -d bk_rb5 -f "$D/bootstrap.sql" -c "drop function public.set_updated_at() cascade" -f "$M" 2>&1); RC=$?
chk "scenario 5: phase 1 without the CRM prerequisite is refused with a clear message" "$(echo "$OUT" | grep -c 'PREREQUISITE MISSING: public.set_updated_at')" "1"
chk "scenario 5: and leaves NOTHING behind (all-or-nothing)" "$($Q -d bk_rb5 -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%'")" "0"
$Q -d postgres -c "drop database if exists bk_rb5" -c "create database bk_rb5" >/dev/null 2>&1
OUT=$($Q -v ON_ERROR_STOP=1 -d bk_rb5 -f "$D/bootstrap.sql" -f "$M2" 2>&1)
chk "scenario 5: phase 2 without phase 1 is refused with a clear message" "$(echo "$OUT" | grep -c 'PREREQUISITE MISSING: apply 20261208')" "1"
chk "scenario 5: and leaves NOTHING behind" "$($Q -d bk_rb5 -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%'")" "0"
# a failure in the MIDDLE of phase 2 must roll the whole file back: break it on purpose with a copy that ends in an error
$Q -d postgres -c "drop database if exists bk_rb5" -c "create database bk_rb5" >/dev/null 2>&1
$Q -v ON_ERROR_STOP=1 -d bk_rb5 -f "$D/bootstrap.sql" -f "$M" >/dev/null 2>&1
BEFORE5=$($Q -d bk_rb5 -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%'")
sed 's/^commit;$/select 1\/0;\ncommit;/' "$M2" > /tmp/bk_phase2_broken.sql
$Q -v ON_ERROR_STOP=1 -d bk_rb5 -f /tmp/bk_phase2_broken.sql >/dev/null 2>&1; RC=$?
chk "scenario 5: phase 2 that fails at the very end is rolled back completely (still only the phase-1 tables)" "$([ $RC -ne 0 ] && echo failed || echo ok)/$($Q -d bk_rb5 -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%'")" "failed/$BEFORE5"
rm -f /tmp/bk_phase2_broken.sql; $Q -d postgres -c "drop database if exists bk_rb5" >/dev/null 2>&1
[ $fail = 0 ] && echo "ROLLBACK TEST: ALL PASS" || { echo "ROLLBACK TEST: FAILURES"; exit 1; }
