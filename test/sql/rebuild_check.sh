#!/bin/bash
# Rebuilds SiteSpring's public schema on a SCRATCH PostgreSQL (never production), then compares it with production.
#   1. each recorded migration file must hash to the md5 that production stores for that version
#   2. build: platform stand-ins, then the pre-history baseline, then the eight recorded migrations in version order
#   3. the catalog fingerprint of the rebuilt schema must equal the production fingerprint in expected/production_fingerprint.tsv
# Usage: PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/rebuild_check.sh
set -u
D="$(cd "$(dirname "$0")/../.." && pwd)"
E="$D/test/sql/expected"
DB="${REBUILD_DB:-sitespring_rebuild}"
MIGS=(
  20261130021051_phase1_agency_schema
  20261130021149_phase1_grant_admin_table_access
  20261201170321_record_invoice_payment_rpc
  20261203184810_payment_integrity_and_hardening
  20261203200510_refund_workflow
  20261203211114_inquiry_not_blank_check
  20261203222956_payments_only_via_function
  20261206001533_restrict_cascade_deletes
)

bad=0
for m in "${MIGS[@]}"; do
  want=$(awk -v v="${m%%_*}" '$1 == v {print $2}' "$E/recorded_migrations.md5")
  have=$(md5sum "$D/supabase/migrations/$m.sql" | cut -d' ' -f1)
  if [ "$want" != "$have" ]; then echo "MISMATCH ${m}: production=$want repo=$have"; bad=1; fi
done
[ "$bad" = 0 ] || { echo "REBUILD: FAILED (a migration file does not match production)"; exit 1; }
echo "migration files: 8 of 8 match production md5"

P0="psql -X -q -v ON_ERROR_STOP=1 -d postgres"
$P0 -c "drop database if exists $DB" -c "create database $DB" >/dev/null || { echo "REBUILD: FAILED (cannot create $DB)"; exit 1; }
P="psql -X -q -v ON_ERROR_STOP=1 -d $DB"
$P -f "$D/test/sql/platform_standin.sql" >/dev/null || { echo "REBUILD: FAILED (platform stand-in)"; exit 1; }
$P -f "$D/supabase/migrations/20261129000000_prehistory_baseline.sql" >/dev/null || { echo "REBUILD: FAILED (pre-history baseline)"; exit 1; }
for m in "${MIGS[@]}"; do
  $P -f "$D/supabase/migrations/$m.sql" >/dev/null || { echo "REBUILD: FAILED at $m"; exit 1; }
done
echo "build: platform stand-in, baseline, and 8 of 8 recorded migrations applied in order"

OUT=$(mktemp)
$P -At -F'|' -f "$D/test/sql/catalog_fingerprint.sql" > "$OUT" || { echo "REBUILD: FAILED (fingerprint query)"; exit 1; }
if diff -u "$E/production_fingerprint.tsv" "$OUT" > "$OUT.diff"; then
  echo "REBUILD: PASS (scratch catalog fingerprint equals production in all $(wc -l < "$OUT") categories)"
  exit 0
fi
echo "REBUILD: FAIL (scratch catalog differs from production)"
cat "$OUT.diff"
exit 1
