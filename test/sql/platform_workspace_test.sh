#!/bin/bash
# Tests supabase/migrations/20261214000000_platform_workspace.sql on a SCRATCH database. Never touches production.
# Steps: rebuild the scratch schema, add a storage stand-in, apply the migration twice, then check who can read and change what
# (client, another client, anonymous visitor, Founder, database owner) for projects, profiles, file records and stored files.
#   PGHOST=<socket dir or host> PGPORT=5544 PGUSER=postgres test/sql/platform_workspace_test.sh
set -u
D="$(cd "$(dirname "$0")/../.." && pwd)"
P0="psql -X -q -v ON_ERROR_STOP=1 -d postgres"
bash "$D/test/sql/rebuild_check.sh" >/dev/null 2>&1 || { echo "PLATFORM WORKSPACE: FAILED (scratch rebuild did not pass)"; exit 1; }
$P0 -c "drop database if exists platform_test" -c "create database platform_test template sitespring_rebuild" >/dev/null \
  || { echo "PLATFORM WORKSPACE: FAILED (cannot create the scratch copy)"; exit 1; }
psql -X -q -v ON_ERROR_STOP=1 -d platform_test -f "$D/test/sql/platform_storage_standin.sql" >/dev/null \
  || { echo "PLATFORM WORKSPACE: FAILED (storage stand-in)"; exit 1; }
if psql -X -q -v ON_ERROR_STOP=1 -d platform_test -v MIG="$D/supabase/migrations/20261214000000_platform_workspace.sql" \
     -f "$D/test/sql/platform_workspace_checks.sql"; then
  echo "PLATFORM WORKSPACE: PASS (access checks for 5 kinds of caller; migration applied twice)"
else
  echo "PLATFORM WORKSPACE: FAIL"; exit 1
fi
