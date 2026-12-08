#!/bin/bash
# Tests supabase/migrations/20261213000000_six_services_catalog.sql on a SCRATCH database. Never touches production.
# Steps: rebuild the scratch schema, load the 16 production service rows, run the migration, check the result,
# run the migration a second time and check that nothing changed.
#   PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/six_services_test.sh
set -u
D="$(cd "$(dirname "$0")/../.." && pwd)"
P0="psql -X -q -v ON_ERROR_STOP=1 -d postgres"
bash "$D/test/sql/rebuild_check.sh" >/dev/null 2>&1 || { echo "SIX SERVICES: FAILED (scratch rebuild did not pass)"; exit 1; }
$P0 -c "drop database if exists sixsvc_test" -c "create database sixsvc_test template sitespring_rebuild" >/dev/null \
  || { echo "SIX SERVICES: FAILED (cannot create the scratch copy)"; exit 1; }
if psql -X -q -v ON_ERROR_STOP=1 -d sixsvc_test -v MIG="$D/supabase/migrations/20261213000000_six_services_catalog.sql" \
     -f "$D/test/sql/expected/production_services_snapshot.sql" -f "$D/test/sql/six_services_checks.sql"; then
  echo "SIX SERVICES: PASS (6 checks on scratch; migration run twice, second run changed nothing)"
else
  echo "SIX SERVICES: FAIL"; exit 1
fi
