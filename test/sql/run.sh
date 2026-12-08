#!/bin/bash
# Multi-client isolation test on a SCRATCH local PostgreSQL (never on production).
# Usage: PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/run.sh
# Needs a throwaway server where the user can create databases and roles. Builds a mock of Supabase auth/roles, applies the
# real migration, runs the isolation suite, prints PASS/FAIL counts. Exit code 1 on any failure.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; # WITHDRAWN 2026-12-07: the PayPal-only booking-deposit step (20261210 + payments.sql) runs only with WITH_DEPOSITS=1.
# BOOT=prod_shape.sql runs the same suite on the production-shaped schema
 M="${MIG:-$D/../../supabase/migrations/20261208_booking_multitenant.sql}"; M2="${MIG2:-$D/../../supabase/migrations/20261209_booking_phase2.sql}"; M3="${MIG3:-$D/../../supabase/migrations/20261210_booking_payments.sql}"
P="psql -q -v ON_ERROR_STOP=0"
$P -d postgres -c "drop database if exists bk_iso" -c "create database bk_iso" 2>&1 | grep -v NOTICE
P="$P -d bk_iso"
$P -v ON_ERROR_STOP=1 -f "${BOOT:-$D/bootstrap.sql}" || exit 1
BEFORE=$($P -At -c "select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s")
$P -v ON_ERROR_STOP=1 -f "$M" 2>&1 | grep -v NOTICE
$P -v ON_ERROR_STOP=1 -f "$M2" 2>&1 | grep -v NOTICE
LOG=$(mktemp); { sed "s/__BEFORE__/$BEFORE/" "$D/isolation.sql" | $P 2>&1; [ -f "$D/phase2.sql" ] && $P -f "$D/phase2.sql" 2>&1;
  # The optional payments migration is applied only AFTER the phase 1+2 suites, so their "exactly nine tables / exactly three public functions" assertions stay meaningful.
  if [ "${WITH_DEPOSITS:-0}" = 1 ]; then $P -v ON_ERROR_STOP=1 -f "$M3" 2>&1; [ -f "$D/payments.sql" ] && $P -f "$D/payments.sql" 2>&1; fi; } | grep -v NOTICE | tee "$LOG"
# a test block that crashed would silently record fewer results, so any SQL error in the suites is a failure
if grep -q "ERROR" "$LOG"; then echo "SQL ERRORS IN TEST RUN (a test block aborted):"; grep -B1 -A2 ERROR "$LOG" | head -20; ERRFAIL=1; else ERRFAIL=0; fi
$P -At -F'|' -c "select case when ok then 'PASS' else 'FAIL' end, name, detail from t.results order by n" | awk -F'|' '{c[$1]++; if($1=="FAIL")print} END{print "SQL ISOLATION: PASS",c["PASS"]+0,"FAIL",c["FAIL"]+0; exit (c["FAIL"]>0||c["PASS"]==0)}'; RC=$?; [ "$ERRFAIL" = 1 ] && { echo "SQL ISOLATION: FAILED (errors above)"; exit 1; }; exit $RC
