#!/usr/bin/env python3
"""Regenerates docs/booking/MIGRATION_INVENTORY_2026-12-07.txt on a SCRATCH PostgreSQL server (never production).

It applies the production-shaped stand-in (test/sql/prod_shape.sql), then the booking and CRM migrations in order, and takes a catalog snapshot
before and after each one. The snapshot holds: tables, columns (name and type), indexes, policies, grants, sequences, triggers, functions (name and
arguments) and an md5 of each function's full definition. Comparing snapshots reports what each migration added (+), removed (-) and CHANGED (~).

A function redefined with the same name and arguments (a rewritten body) is reported as ~, which a name-and-argument diff cannot see.
Every migration must apply cleanly with ON_ERROR_STOP, or this script stops and reports the failure.

  python3 test/sql/inventory.py            print the inventory
  python3 test/sql/inventory.py --check    exit 1 if the committed inventory differs from a fresh run (drift)
  python3 test/sql/inventory.py --write    rewrite the committed inventory

Uses the same connection settings as the other scratch tests: PGHOST, PGPORT, PGUSER (and PSQL to choose the psql binary).
"""
import difflib
import os
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PSQL = os.environ.get("PSQL", "psql")
DB = "bk_inventory"
BASE = os.path.join(ROOT, "test", "sql", "prod_shape.sql")
COMMITTED = os.path.join(ROOT, "docs", "booking", "MIGRATION_INVENTORY_2026-12-07.txt")
MIGRATIONS = [
    ("20261207_crm_prospects_quotes", "supabase/migrations/20261207_crm_prospects_quotes.sql"),
    ("20261208_booking_multitenant", "supabase/migrations/20261208_booking_multitenant.sql"),
    ("20261209_booking_phase2", "supabase/migrations/20261209_booking_phase2.sql"),
    ("20261210_booking_payments", "supabase/migrations/20261210_booking_payments.sql"),
    ("20261211_booking_hold_expiry", "supabase/migrations/20261211_booking_hold_expiry.sql"),
]

SNAPSHOT_SQL = """
select 'table ' || c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p')
union all select 'column ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end
  from pg_attribute a join pg_class c on c.oid = a.attrelid
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and a.attnum > 0 and not a.attisdropped
union all select 'index ' || indexname from pg_indexes where schemaname = 'public'
union all select 'policy ' || tablename || '.' || policyname || ' (' || cmd || ')' from pg_policies where schemaname = 'public'
union all select 'grant ' || table_name || ' to ' || grantee || ' ' || privilege_type from information_schema.role_table_grants where table_schema = 'public'
union all select 'sequence ' || sequence_name from information_schema.sequences where sequence_schema = 'public'
union all select 'trigger ' || c.relname || '.' || t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relnamespace = 'public'::regnamespace
union all select 'function ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' from pg_proc p where p.pronamespace = 'public'::regnamespace
union all select 'body ' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') md5 ' || md5(pg_get_functiondef(p.oid)) from pg_proc p where p.pronamespace = 'public'::regnamespace
"""


def psql(args, check=True):
    cmd = [PSQL, "-q", "-At", "-X", "-v", "ON_ERROR_STOP=1"] + args
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=check)


def snapshot():
    out = psql(["-d", DB, "-c", SNAPSHOT_SQL]).stdout
    return sorted(line for line in out.splitlines() if line.strip())


def bodies(lines):
    """Map 'name(args)' -> md5 for the body lines of one snapshot."""
    found = {}
    for line in lines:
        if line.startswith("body "):
            sig, _, digest = line[len("body "):].rpartition(" md5 ")
            found[sig] = digest
    return found


def section(before, after):
    """Lines for one migration: +, -, and ~ for a same-signature body change."""
    old, new = set(before), set(after)
    old_bodies, new_bodies = bodies(before), bodies(after)
    changed = {sig for sig in old_bodies.keys() & new_bodies.keys() if old_bodies[sig] != new_bodies[sig]}
    out = []
    # body lines are not listed as + or -: a function added or removed already appears as a function line.
    # A same-signature change is reported once, below, as ~.
    for line in sorted(new - old):
        if not line.startswith("body "):
            out.append("+ " + line)
    for line in sorted(old - new):
        if not line.startswith("body "):
            out.append("- " + line)
    for sig in sorted(changed):
        out.append("~ function body changed (same name and arguments): " + sig)
    return out


def generate():
    psql(["-d", "postgres", "-c", f"drop database if exists {DB}", "-c", f"create database {DB}"])
    try:
        psql(["-d", DB, "-f", BASE])
        previous = snapshot()
        blocks = []
        for name, rel in MIGRATIONS:
            psql(["-d", DB, "-f", os.path.join(ROOT, rel)])
            current = snapshot()
            lines = section(previous, current)
            blocks.append((name, lines))
            previous = current
    finally:
        psql(["-d", "postgres", "-c", f"drop database if exists {DB}"], check=False)
    text = [
        "# Migration object inventory, regenerated by test/sql/inventory.py on a SCRATCH server. Do not edit by hand.",
        "# Base: test/sql/prod_shape.sql (production-shaped stand-in). Order: the migrations below, applied one after another.",
        "# Each section lists what that migration added (+), removed (-), or changed (~) by comparing catalog snapshots before and after it.",
        "# The snapshot covers tables, columns (name and type), indexes, policies, grants, sequences, triggers, functions (name and arguments)",
        "# and an md5 of each function's full definition, so a same-name, same-argument redefinition is reported as ~ and cannot be missed.",
        "# Out of scope: supabase/migrations/20261206_paypal_online_payments.sql (separate, not in this approval set; the live project records a",
        "# different version, 20261206001533; see LIVE_PREFLIGHT_2026-12-07.md).",
        "",
    ]
    for name, lines in blocks:
        text.append(f"## {name}")
        text.extend(lines if lines else ["(no catalog changes)"])
        text.append("")
    return "\n".join(text)


def main(argv):
    mode = argv[1] if len(argv) > 1 else ""
    fresh = generate()
    if mode == "--write":
        with open(COMMITTED, "w", encoding="utf-8") as f:
            f.write(fresh)
        print(f"wrote {os.path.relpath(COMMITTED, ROOT)} ({fresh.count(chr(10))} lines)")
        return 0
    if mode == "--check":
        with open(COMMITTED, encoding="utf-8") as f:
            committed = f.read()
        if committed == fresh:
            print("INVENTORY DRIFT CHECK: PASS (committed inventory matches a fresh run)")
            return 0
        diff = difflib.unified_diff(committed.splitlines(), fresh.splitlines(), "committed", "fresh", lineterm="")
        print("\n".join(list(diff)[:200]))
        print("INVENTORY DRIFT CHECK: FAIL (run: python3 test/sql/inventory.py --write, then review the diff)")
        return 1
    sys.stdout.write(fresh)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
