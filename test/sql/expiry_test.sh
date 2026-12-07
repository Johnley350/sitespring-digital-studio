#!/bin/bash
# Proves, on a SCRATCH PostgreSQL only, the hold-expiry migration (20261211):
#  (1) it refuses to run without the payments migration;
#  (2) it applies without pg_cron and says that no schedule exists yet; re-applying is harmless; anon can run nothing; a signed-in member is refused;
#  (3) a run releases unpaid holds past their hold, keeps the rest, and logs it;
#  (4) a FAILED run changes nothing, is logged with its reason, and shows as overdue and stale in the health check; the next run retries and recovers;
#  (5) log rows older than 30 days are removed;
#  (6) with a STUB pg_cron (a fake cron schema in this scratch database only) the job is created once with the 5-minute schedule, re-running replaces it,
#      and the verification script passes;
#  (7) the rollback removes only the expiry objects; bookings and payments still work afterwards.
# Exit 1 on any failure. Nothing here touches production.
set -u; D="$(cd "$(dirname "$0")" && pwd)"; MG="$D/../../supabase/migrations"; V="$D/../../supabase/verify"; RB="$D/../../supabase/rollback/20261211_booking_hold_expiry_down.sql"
Q="psql -q -At -X -v ON_ERROR_STOP=1"; fail=0
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
db(){ $Q -d postgres -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; }
# JSON claims for a signed-in member and for the Founder (test values, scratch only)
MEMBER='{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated","app_metadata":{"provider":"email"}}'
FOUNDER='{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated","app_metadata":{"role":"admin"}}'
# run one query as a signed-in user; prints the query's own result as the last line
as(){ $Q -d "$1" -c "set role authenticated" -c "select set_config('request.jwt.claims', '$2', false)" -c "$3" 2>&1; }
# a business with deposits on and one service with a 20.00 deposit, open all week (set up as the database owner)
fixture(){ $Q -d "$1" -c "insert into public.bk_businesses(slug,name,privacy_url,require_consent,capacity,lead_minutes,horizon_days) values ('$2','Exp $2','https://x.test/p',false,5,0,60);
 insert into public.bk_hours(business_id,dow,open_time,close_time) select id,g,'09:00','17:00' from public.bk_businesses, generate_series(0,6) g where slug='$2';
 insert into public.bk_services(business_id,category,name,price_text,duration_min,deposit_cents) select id,'A','Cut','\$30',30,2000 from public.bk_businesses where slug='$2';
 insert into public.bk_pay_settings(business_id,deposits_enabled) select id,true from public.bk_businesses where slug='$2';" >/dev/null; }
# a customer books as anon, exactly as the public widget does; the booking functions fail closed without a client address, so this one sends one
book(){ $Q -d "$1" -c "set role anon; set request.headers = '{\"cf-connecting-ip\":\"203.0.113.60\"}'; select public.bk_request_appointment('$2','Cut',(now()+interval '3 days')::date,'$3','Exp Customer','$4','4075550111')" >/dev/null; }
# makes a booking look older than its hold (scratch only)
age(){ $Q -d "$1" -c "update public.bk_appointments set created_at = now() - interval '2 hours' where customer_email='$2'" >/dev/null; }
st(){ $Q -d "$1" -c "select status from public.bk_appointments where customer_email='$2'"; }

# --- (1) refuses to run without the payments migration
db bk_x1
$Q -d bk_x1 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" >/dev/null 2>&1
OUT=$($Q -d bk_x1 -f "$MG/20261211_booking_hold_expiry.sql" 2>&1); echo "$OUT" | grep -q "PREREQUISITE MISSING" && r=refused || r=applied
chk "hold-expiry migration refuses to run without the payments migration" "$r" refused
chk "...and left no run log behind" "$($Q -d bk_x1 -c "select to_regclass('public.bk_job_runs') is null")" t

# --- (2) apply on top of the payments migration with NO pg_cron (today's state)
db bk_x2
$Q -d bk_x2 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1
OUT=$($Q -d bk_x2 -f "$MG/20261211_booking_hold_expiry.sql" 2>&1); echo "$OUT" | grep -q "NO schedule yet" && r=applied_unscheduled || r=other
chk "applies without pg_cron and says that no schedule exists yet" "$r" applied_unscheduled
chk "applying it a second time is harmless" "$($Q -d bk_x2 -f "$MG/20261211_booking_hold_expiry.sql" >/dev/null 2>&1 && echo ok || echo fail)" ok
chk "the run log is locked: no app role can read or write it" "$($Q -d bk_x2 -c "select count(*) from information_schema.role_table_grants where table_name='bk_job_runs' and grantee in ('anon','authenticated','PUBLIC')")" 0
chk "anon can run none of the three expiry functions" "$($Q -d bk_x2 -c "select count(*) from pg_proc where proname like 'bk\_expire\_holds%' and has_function_privilege('anon', oid, 'execute')")" 0
chk "a signed-in member can reach only the health check (the Founder check is inside it)" "$($Q -d bk_x2 -c "select string_agg(proname, ',') from pg_proc where proname like 'bk\_expire\_holds%' and has_function_privilege('authenticated', oid, 'execute')")" bk_expire_holds_health
chk "a signed-in NON-admin is refused by the health check" "$(as bk_x2 "$MEMBER" "select public.bk_expire_holds_health()" | grep -c FORBIDDEN)" 1

# --- (3) a run releases unpaid holds past their hold, keeps the rest, and logs it
fixture bk_x2 spa
book bk_x2 spa 10:00 old1@x.test; book bk_x2 spa 11:00 new1@x.test; age bk_x2 old1@x.test
chk "a booking with a deposit starts unpaid and pending" "$(st bk_x2 new1@x.test)" pending
chk "the run reports ok" "$($Q -d bk_x2 -c "select (public.bk_expire_holds_run())->>'status'")" ok
chk "a run releases the unpaid request older than its hold" "$(st bk_x2 old1@x.test)" cancelled
chk "...and keeps the request still inside its hold" "$(st bk_x2 new1@x.test)" pending
chk "the run is logged ok, one released, finished" "$($Q -d bk_x2 -c "select status||':'||rows_affected||':'||(finished_at is not null) from public.bk_job_runs order by id desc limit 1")" ok:1:true

# --- (4) a FAILED run changes nothing, is logged with its reason, and the next run retries and recovers
book bk_x2 spa 12:00 old2@x.test; age bk_x2 old2@x.test
$Q -d bk_x2 -c "update public.bk_job_runs set finished_at = now() - interval '1 hour' where status = 'ok'" >/dev/null   # the last success is now an hour old
chk "a job whose last success is over 15 minutes old reports itself stale" "$(as bk_x2 "$FOUNDER" "select (public.bk_expire_holds_health())->>'stale'" | tail -1)" true
# the release step breaks (simulated outage in the function the job calls; scratch only)
$Q -d bk_x2 -c "create or replace function public.bk_pay_expire_unpaid() returns integer language plpgsql security definer set search_path to '' as \$f\$ begin raise exception 'SIMULATED OUTAGE'; end \$f\$" >/dev/null
chk "a failed run reports failed and does not raise an error to the scheduler" "$($Q -d bk_x2 -c "select (public.bk_expire_holds_run())->>'status'")" failed
chk "a failed run changes nothing: the old request is still pending" "$(st bk_x2 old2@x.test)" pending
chk "a failed run is logged with its reason" "$($Q -d bk_x2 -c "select status||':'||error from public.bk_job_runs order by id desc limit 1")" "failed:SIMULATED OUTAGE"
H=$(as bk_x2 "$FOUNDER" "select ((public.bk_expire_holds_health())->>'consecutive_failures')||' '||((public.bk_expire_holds_health())->>'overdue_unpaid_requests')||' '||((public.bk_expire_holds_health())->>'last_status')" | tail -1)
chk "the health check shows one failure, one overdue request, last status failed" "$H" "1 1 failed"
# the release step is restored (the payments migration is repeatable); the next run retries and succeeds
$Q -d bk_x2 -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1
chk "the next run retries and succeeds" "$($Q -d bk_x2 -c "select (public.bk_expire_holds_run())->>'status'")" ok
chk "...and releases the request the failed run missed" "$(st bk_x2 old2@x.test)" cancelled
H=$(as bk_x2 "$FOUNDER" "select ((public.bk_expire_holds_health())->>'consecutive_failures')||' '||((public.bk_expire_holds_health())->>'overdue_unpaid_requests')||' '||((public.bk_expire_holds_health())->>'stale')" | tail -1)
chk "after recovery: no consecutive failures, nothing overdue, not stale" "$H" "0 0 false"

# --- (5) log rows older than 30 days are removed by a run
$Q -d bk_x2 -c "insert into public.bk_job_runs(job, started_at, finished_at, status, rows_affected) values ('expire_unpaid_holds', now()-interval '40 days', now()-interval '40 days', 'ok', 0)" >/dev/null
$Q -d bk_x2 -c "select (public.bk_expire_holds_run())->>'status'" >/dev/null
chk "log rows older than 30 days are removed" "$($Q -d bk_x2 -c "select count(*) from public.bk_job_runs where started_at < now()-interval '30 days'")" 0

# --- verification script on the unscheduled database: every check passes except the schedule (row 6), which waits for pg_cron
VR=$($Q -F'|' -d bk_x2 -f "$V/post_apply_checks_expiry.sql")
chk "verification: only the schedule row (6) is still waiting for pg_cron" "$(echo "$VR" | awk -F'|' '$3!="t"{print $1}' | paste -sd, -)" 6

# --- (6) with a STUB pg_cron (a fake cron schema, this scratch database only): the job is created once, re-running replaces it
db bk_x3
$Q -d bk_x3 -f "$D/bootstrap.sql" -f "$MG/20261208_booking_multitenant.sql" -f "$MG/20261209_booking_phase2.sql" -f "$MG/20261210_booking_payments.sql" >/dev/null 2>&1
$Q -d bk_x3 -c "create schema cron; create table cron.job(jobid bigserial primary key, jobname text unique, schedule text, command text);
 create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language plpgsql as \$\$ declare j bigint; begin insert into cron.job(jobname,schedule,command) values (p_name,p_schedule,p_command) on conflict (jobname) do update set schedule=excluded.schedule, command=excluded.command returning jobid into j; return j; end \$\$;
 create function cron.unschedule(p_name text) returns boolean language plpgsql as \$\$ begin delete from cron.job where jobname = p_name; return found; end \$\$;" >/dev/null
OUT=$($Q -d bk_x3 -f "$MG/20261211_booking_hold_expiry.sql" 2>&1); echo "$OUT" | grep -q "NO schedule yet" && r=unscheduled || r=scheduled
chk "with pg_cron present, the migration creates the schedule (no 'not enabled' notice)" "$r" scheduled
chk "the job is created once, every 5 minutes, running the release" "$($Q -d bk_x3 -c "select count(*)||' '||max(schedule)||' '||max(command) from cron.job where jobname='bk-expire-unpaid-holds'")" "1 */5 * * * * select public.bk_expire_holds_run()"
$Q -d bk_x3 -c "select public.bk_expire_holds_schedule()" >/dev/null
chk "re-running the schedule replaces the job (still exactly one)" "$($Q -d bk_x3 -c "select count(*) from cron.job where jobname='bk-expire-unpaid-holds'")" 1
chk "the health check sees the schedule" "$(as bk_x3 "$FOUNDER" "select (public.bk_expire_holds_health())->>'scheduled'" | tail -1)" true
VR3=$($Q -F'|' -d bk_x3 -f "$V/post_apply_checks_expiry.sql"); echo "$VR3" | sed 's/^/  verify (schedule database): /'
chk "verification: all six checks pass with the schedule in place" "$(echo "$VR3" | awk -F'|' '$3!="t"' | wc -l)" 0

# --- (7) rollback removes only the expiry objects; bookings and payments keep working
fixture bk_x3 keep; book bk_x3 keep 10:00 keep@x.test
NB=$($Q -d bk_x3 -c "select count(*) from public.bk_appointments")
$Q -d bk_x3 -f "$RB" >/dev/null 2>&1 && r=ran || r=failed
chk "the rollback runs" "$r" ran
chk "the scheduled job is removed" "$($Q -d bk_x3 -c "select count(*) from cron.job where jobname='bk-expire-unpaid-holds'")" 0
chk "the expiry functions and run log are gone" "$($Q -d bk_x3 -c "select count(*) from pg_proc where proname like 'bk\_expire\_holds%'")/$($Q -d bk_x3 -c "select to_regclass('public.bk_job_runs') is null")" "0/t"
chk "payments and the release function are untouched" "$($Q -d bk_x3 -c "select to_regprocedure('public.bk_pay_expire_unpaid()') is not null and to_regclass('public.bk_payments') is not null")" t
chk "bookings are untouched by the rollback" "$($Q -d bk_x3 -c "select count(*) from public.bk_appointments")" "$NB"
chk "a new booking still works after the rollback" "$($Q -d bk_x3 -c "set role anon; set request.headers = '{\"cf-connecting-ip\":\"203.0.113.61\"}'; select (public.bk_request_appointment('keep','Cut',(now()+interval '4 days')::date,'11:00','Keep Two','keep2@x.test','4075550112'))->>'status'" | tail -1)" pending
chk "the expiry migration re-applies after a rollback" "$($Q -d bk_x3 -f "$MG/20261211_booking_hold_expiry.sql" >/dev/null 2>&1 && echo ok || echo fail)" ok
# the rollback also runs on a database that never had pg_cron
$Q -d bk_x2 -f "$RB" >/dev/null 2>&1 && r=ran || r=failed
chk "the rollback also runs on a database without pg_cron" "$r" ran

for d in bk_x1 bk_x2 bk_x3; do $Q -d postgres -c "drop database if exists $d" >/dev/null 2>&1; done
[ "$fail" = 0 ] && echo "HOLD EXPIRY: ALL PASS" || { echo "HOLD EXPIRY: FAILURES"; exit 1; }
