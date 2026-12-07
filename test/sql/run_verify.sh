#!/bin/bash
# Runs supabase/verify/post_apply_checks.sql on a FRESH scratch database (both migrations applied) and fails unless every row is ok.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; Q="psql -q -At -X -v ON_ERROR_STOP=1"
$Q -d postgres -c "drop database if exists bk_vf" -c "create database bk_vf" >/dev/null 2>&1
$Q -d bk_vf -f "$D/bootstrap.sql" -f "$D/../../supabase/migrations/20261208_booking_multitenant.sql" -f "$D/../../supabase/migrations/20261209_booking_phase2.sql" >/dev/null 2>&1 || { echo "FAIL setup"; exit 1; }
OUT=$($Q -F'|' -d bk_vf -f "$D/../../supabase/verify/post_apply_checks.sql"); echo "$OUT" | sed 's/^/  /'
BAD=$(echo "$OUT" | awk -F'|' '$3!="t"' | wc -l); N=$(echo "$OUT" | wc -l)
$Q -d postgres -c "drop database if exists bk_vf" >/dev/null 2>&1
[ "$BAD" = 0 ] && [ "$N" = 10 ] && echo "VERIFY SCRIPT: ALL 10 CHECKS OK on a fresh scratch install" || { echo "VERIFY SCRIPT: FAILURES ($BAD bad of $N)"; exit 1; }
