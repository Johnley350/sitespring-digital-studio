#!/usr/bin/env bash
# Backs up a Postgres/Supabase database to a local folder and PROVES the backup can be restored.
# Run it on YOUR computer. It only READS the database (pg_dump). It never writes to it and never prints the connection string.
#
#   export BK_DB_URL='postgresql://...'      # typed by you in your own terminal; never paste it into chat or a file in git
#   bash scripts/backup_db.sh [output-folder]
#
# Requires pg_dump / pg_restore / psql (PostgreSQL client tools, version >= the server's).
# Supabase: use the "Session pooler" or direct connection string from the dashboard (Connect). Prefer a read-only database role if you made one.
# Step 2 (restore check) restores into a THROWAWAY local database only if BK_VERIFY_URL is set to a local server you own; it refuses anything
# that is not localhost, so it can never overwrite the real project.
set -euo pipefail
: "${BK_DB_URL:?Set BK_DB_URL in your own terminal first (see header). Not set.}"
out="${1:-./db-backups}"; stamp="$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$out"; chmod 700 "$out"
dump="$out/sitespring-$stamp.dump"
echo "1/3 dumping (read-only) ..."
pg_dump --dbname="$BK_DB_URL" --format=custom --no-owner --no-privileges --schema=public --file="$dump"
chmod 600 "$dump"
pg_restore --list "$dump" > "$out/sitespring-$stamp.toc" && echo "    dump readable: $(grep -c . "$out/sitespring-$stamp.toc") entries, $(du -h "$dump" | cut -f1)"
# row counts of every public table, for comparison after a restore
psql "$BK_DB_URL" -Atq -c "select relname||'|'||(xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', relname), false, true, '')))[1]::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where nspname='public' and relkind='r' order by 1" > "$out/sitespring-$stamp.counts"
echo "2/3 live row counts saved: $(wc -l < "$out/sitespring-$stamp.counts") tables"
if [ -z "${BK_VERIFY_URL:-}" ]; then echo "3/3 SKIPPED restore check (set BK_VERIFY_URL to a LOCAL throwaway database to prove the backup restores)."; echo "A backup that has never been restored is not yet proven."; exit 0; fi
case "$BK_VERIFY_URL" in *localhost*|*127.0.0.1*|*"[::1]"*|*/var/run/postgresql*|*host=/*) ;; *) echo "REFUSED: BK_VERIFY_URL must point at a local database (localhost / 127.0.0.1)."; exit 3;; esac
[ "$BK_VERIFY_URL" = "$BK_DB_URL" ] && { echo "REFUSED: verify target equals the source."; exit 3; }
echo "3/3 restoring into the throwaway database and comparing ..."
# The dump holds only the public schema, but our tables point at auth.users. For the check we create a stand-in auth.users holding just the user ids
# (copied read-only from the source) so the foreign keys can be rebuilt. No emails, passwords or tokens are copied.
# It also creates the Supabase roles and auth.uid()/auth.jwt() stand-ins that the saved policies mention. All of this lives only in the throwaway database.
psql "$BK_VERIFY_URL" -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
do $$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if not exists (select 1 from pg_roles where rolname=r) then execute format('create role %I nologin', r); end if; end loop; end $$;
create schema if not exists auth; create schema if not exists extensions;
create table if not exists auth.users(id uuid primary key);
create or replace function auth.jwt() returns jsonb language sql stable as $f$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $f$;
create or replace function auth.uid() returns uuid language sql stable as $f$ select nullif(auth.jwt()->>'sub','')::uuid $f$;
SQL
psql "$BK_DB_URL" -Atq -c "select id from auth.users" 2>/dev/null | psql "$BK_VERIFY_URL" -q -c "\\copy auth.users(id) from stdin" 2>/dev/null || echo "    (no auth.users readable: assuming a test database without it)"
grep -v -E '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' "$out/sitespring-$stamp.toc" > "$out/sitespring-$stamp.restore.toc"
pg_restore --dbname="$BK_VERIFY_URL" --no-owner --no-privileges --exit-on-error -L "$out/sitespring-$stamp.restore.toc" "$dump"
psql "$BK_VERIFY_URL" -Atq -c "select relname||'|'||(xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', relname), false, true, '')))[1]::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where nspname='public' and relkind='r' order by 1" > "$out/sitespring-$stamp.restored-counts"
if diff -q "$out/sitespring-$stamp.counts" "$out/sitespring-$stamp.restored-counts" >/dev/null; then echo "PASS: every table has the same row count after restore. Backup file: $dump"; else echo "FAIL: row counts differ after restore:"; diff "$out/sitespring-$stamp.counts" "$out/sitespring-$stamp.restored-counts" || true; exit 1; fi
echo "Note: rows written to the live database between step 1 and 2 can cause a harmless difference; re-run if so."
