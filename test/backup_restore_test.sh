#!/usr/bin/env bash
# Proves scripts/backup_db.sh dumps and restores correctly, using the scratch Postgres (never Supabase).
set -uo pipefail
export PATH=/usr/lib/postgresql/16/bin:$PATH PGHOST=/var/lib/postgresql/bkscratch PGPORT=5544 PGUSER=postgres
cd "$(dirname "$0")/.."
pass=0; fail=0; ok(){ if [ "$1" = 0 ]; then pass=$((pass+1)); echo "PASS $2"; else fail=$((fail+1)); echo "FAIL $2"; fi; }
for d in bk_bsrc bk_brestore; do dropdb --if-exists $d; createdb $d; done
for f in supabase/migrations/20261208*.sql supabase/migrations/20261209*.sql supabase/migrations/20261210*.sql; do psql -v ON_ERROR_STOP=1 -q -d bk_bsrc -f "$f" >/dev/null 2>&1 || { echo "(migration $f needs supabase roles; using test bootstrap)"; break; }; done
n=$(psql -d bk_bsrc -Atc "select count(*) from pg_tables where schemaname='public'")
if [ "$n" -lt 2 ]; then psql -q -d bk_bsrc -c "create table public.t1(id int primary key, v text); create table public.t2(id int, note text); insert into public.t1 select g,'x'||g from generate_series(1,250) g; insert into public.t2 select g,'n' from generate_series(1,40) g;" ; fi
dir=$(mktemp -d)
BK_DB_URL="postgresql://postgres@localhost:5544/bk_bsrc?host=/var/lib/postgresql/bkscratch" BK_VERIFY_URL="postgresql://postgres@localhost:5544/bk_brestore?host=/var/lib/postgresql/bkscratch" bash scripts/backup_db.sh "$dir" > "$dir/out.txt" 2>&1; rc=$?
ok $rc "backup + restore script exits 0"; grep -q "^PASS: every table" "$dir/out.txt"; ok $? "row counts equal after restore"
a=$(psql -d bk_bsrc -Atc "select count(*) from public.t1" 2>/dev/null || echo x); b=$(psql -d bk_brestore -Atc "select count(*) from public.t1" 2>/dev/null || echo y); [ "$a" = "$b" ]; ok $? "spot-check t1 count source=$a restored=$b"
[ "$(stat -c %a "$dir"/*.dump)" = 600 ]; ok $? "dump file is private (600)"
! grep -q "postgresql://" "$dir/out.txt"; ok $? "connection string never printed"
BK_DB_URL="postgresql://postgres@localhost:5544/bk_bsrc?host=/var/lib/postgresql/bkscratch" BK_VERIFY_URL="postgresql://u:p@db.abc.supabase.co:5432/postgres" bash scripts/backup_db.sh "$dir" >"$dir/r.txt" 2>&1; [ $? = 3 ]; ok $? "refuses a non-local restore target"
env -u BK_DB_URL bash scripts/backup_db.sh "$dir" >/dev/null 2>&1; [ $? != 0 ]; ok $? "refuses to run without BK_DB_URL"
# the real booking schema (policies, FKs to auth.users, functions) restores too, if the isolation database exists
if psql -d bk_iso -Atc "select 1" >/dev/null 2>&1; then dropdb --if-exists bk_brestore; createdb bk_brestore; BK_DB_URL="postgresql://postgres@localhost:5544/bk_iso?host=/var/lib/postgresql/bkscratch" BK_VERIFY_URL="postgresql://postgres@localhost:5544/bk_brestore?host=/var/lib/postgresql/bkscratch" bash scripts/backup_db.sh "$dir" >"$dir/real.txt" 2>&1; grep -q "^PASS: every table" "$dir/real.txt"; ok $? "full booking schema (policies, auth FKs) restores with equal row counts"; fi
for d in bk_bsrc bk_brestore; do dropdb --if-exists $d; done; rm -rf "$dir"
echo "backup_restore: $pass passed, $fail failed"; [ "$fail" = 0 ]
