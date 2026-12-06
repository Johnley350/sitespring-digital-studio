#!/bin/bash
# Multi-client isolation test on a SCRATCH local PostgreSQL (never on production).
# Usage: PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/run.sh
# Needs a throwaway server where the user can create databases and roles. Builds a mock of Supabase auth/roles, applies the
# real migration, runs the isolation suite, prints PASS/FAIL counts. Exit code 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; M="${MIG:-$D/../../supabase/migrations/20261208_booking_multitenant.sql}"
P="psql -q -v ON_ERROR_STOP=0"
$P -d postgres -c "drop database if exists bk_iso" -c "create database bk_iso" 2>&1 | grep -v NOTICE
P="$P -d bk_iso"
$P -v ON_ERROR_STOP=1 -f "$D/bootstrap.sql" || exit 1
BEFORE=$($P -At -c "select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s")
$P -v ON_ERROR_STOP=1 -f "$M" 2>&1 | grep -v NOTICE
sed "s/__BEFORE__/$BEFORE/" "$D/isolation.sql" | $P 2>&1 | grep -v NOTICE
$P -At -F'|' -c "select case when ok then 'PASS' else 'FAIL' end, name, detail from t.results order by n" | awk -F'|' '{c[$1]++; if($1=="FAIL")print} END{print "SQL ISOLATION: PASS",c["PASS"]+0,"FAIL",c["FAIL"]+0; exit (c["FAIL"]>0||c["PASS"]==0)}'
