#!/bin/bash
# Proves the RLS performance migration keeps access identical (SCRATCH ONLY, never production).
#   Two copies of the rebuilt schema (sitespring_rebuild, built by rebuild_check.sh): one unchanged, one with
#   supabase/migrations/20261212000000_rls_performance_fixes.sql applied. The same access matrix runs on both; the outcomes must match.
# Usage: PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/rls_equivalence.sh   (run rebuild_check.sh first)
set -u
D="$(cd "$(dirname "$0")/../.." && pwd)"
SRC="${REBUILD_DB:-sitespring_rebuild}"
P0="psql -X -q -v ON_ERROR_STOP=1 -d postgres"
for db in rls_before rls_after; do
  $P0 -c "drop database if exists $db" -c "create database $db template $SRC" >/dev/null || { echo "FAILED: cannot create $db"; exit 1; }
done
psql -X -q -v ON_ERROR_STOP=1 -d rls_after -f "$D/supabase/migrations/20261212000000_rls_performance_fixes.sql" >/dev/null \
  || { echo "FAILED: RLS performance migration did not apply"; exit 1; }
OUT=$(mktemp -d)
psql -X -At -v ON_ERROR_STOP=1 -d rls_before -f "$D/test/sql/rls_matrix.sql" > "$OUT/before.txt" || { echo "FAILED: matrix on unchanged schema"; exit 1; }
psql -X -At -v ON_ERROR_STOP=1 -d rls_after  -f "$D/test/sql/rls_matrix.sql" > "$OUT/after.txt"  || { echo "FAILED: matrix on changed schema"; exit 1; }
if diff -u "$OUT/before.txt" "$OUT/after.txt" > "$OUT/diff.txt"; then
  echo "RLS EQUIVALENCE: PASS ($(wc -l < "$OUT/before.txt") outcomes identical before and after)"
else
  echo "RLS EQUIVALENCE: FAIL"; cat "$OUT/diff.txt"; exit 1
fi
echo "initplan-safe admin policies after migration: $(psql -X -At -d rls_after -c "select count(*) from pg_policies where schemaname = 'public' and coalesce(qual, '') || coalesce(with_check, '') like '%SELECT auth.jwt()%'")"
echo "policies still calling auth.jwt() per row: $(psql -X -At -d rls_after -c "select count(*) from pg_policies where schemaname = 'public' and (coalesce(qual, '') || coalesce(with_check, '')) like '%auth.jwt()%' and (coalesce(qual, '') || coalesce(with_check, '')) not like '%SELECT auth.jwt()%'")"
echo "--- matrix outcomes (after) ---"
cat "$OUT/after.txt"
