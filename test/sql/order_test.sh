#!/bin/bash
# Migration ORDER and REPEAT checks on a SCRATCH server, against the production-shaped schema (test/sql/prod_shape.sql).
# Order A: 20261207 -> 20261208 -> 20261209.  Order B: 20261208 -> 20261209 -> 20261207.  Both must end with 10/10 booking and 12/12 CRM checks.
# Repeat: 20261207 and 20261209 may be re-run harmlessly; 20261208 must REFUSE to re-run once phase 2 is installed, and the refusal changes nothing.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; M="$D/../../supabase/migrations"; V="$D/../../supabase/verify"; Q="psql -q -At -X -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
ok_run(){ $Q -d "$1" -f "$2" >/dev/null 2>&1 && echo ok || echo fail; }
FP="select md5(string_agg(x,'|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' union all select p.proname||md5(pg_get_functiondef(p.oid)) from pg_proc p where p.pronamespace='public'::regnamespace) s"
fresh(){ $Q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; $Q -d "$1" -f "$D/prod_shape.sql" >/dev/null 2>&1; }
bk(){ $Q -F'|' -d "$1" -f "$V/post_apply_checks.sql" | awk -F'|' '$3=="t"' | wc -l; }
crm(){ $Q -F'|' -d "$1" -f "$V/post_apply_checks_crm.sql" | awk -F'|' '$3=="t"' | wc -l; }
fresh orda; chk "order A: 20261207 applies" "$(ok_run orda $M/20261207_crm_prospects_quotes.sql)" ok
chk "order A: 20261208 applies" "$(ok_run orda $M/20261208_booking_multitenant.sql)" ok
chk "order A: 20261209 applies" "$(ok_run orda $M/20261209_booking_phase2.sql)" ok
chk "order A: booking verification 10 of 10" "$(bk orda)" 10; chk "order A: CRM verification 12 of 12" "$(crm orda)" 12
fresh ordb; chk "order B: 20261208 applies" "$(ok_run ordb $M/20261208_booking_multitenant.sql)" ok
chk "order B: 20261209 applies" "$(ok_run ordb $M/20261209_booking_phase2.sql)" ok
chk "order B: 20261207 applies" "$(ok_run ordb $M/20261207_crm_prospects_quotes.sql)" ok
chk "order B: booking verification 10 of 10" "$(bk ordb)" 10; chk "order B: CRM verification 12 of 12" "$(crm ordb)" 12
chk "repeat: 20261207 re-run is harmless" "$(ok_run ordb $M/20261207_crm_prospects_quotes.sql)" ok
chk "repeat: 20261209 re-run is harmless" "$(ok_run ordb $M/20261209_booking_phase2.sql)" ok
B=$($Q -d ordb -c "$FP")
chk "repeat: 20261208 REFUSES to re-run after phase 2" "$(ok_run ordb $M/20261208_booking_multitenant.sql)" fail
chk "repeat: the refused 20261208 re-run changed no function or policy" "$($Q -d ordb -c "$FP")" "$B"
chk "repeat: booking verification still 10 of 10 afterwards" "$(bk ordb)" 10
$Q -d postgres -c "drop database if exists orda" -c "drop database if exists ordb" >/dev/null 2>&1
echo "migration_order: $([ $fail = 0 ] && echo ALL PASS || echo SOME FAILED)"; exit $fail
