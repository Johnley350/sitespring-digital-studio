-- WITHDRAWN 2026-12-07: PayPal is removed from the SiteSpring scope (docs/ROADMAP.md, docs/PAYPAL_WITHDRAWAL.md). DO NOT APPLY. Kept for history only; no production object depends on it.
-- SiteSpring booking platform: unpaid deposit holds are released automatically, on a schedule, with a run log and a health check.
-- STATUS: NOT APPLIED to production. Apply ONLY after 20261208, 20261209 and 20261210 are applied and verified, and only with the Founder's approval.
-- Additive. Creates one run-log table and four functions. Schedules one job every 5 minutes ONLY if pg_cron is enabled; otherwise it creates the
-- functions and says so (it never fails for that reason). It never changes a payment, refund, CRM, invoice or PayPal-invoice object, and it never
-- contacts PayPal. It only cancels pending booking requests whose deposit was not paid in time (the rule in bk_pay_expire_unpaid, unchanged here).
begin;
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'bk_pay_expire_unpaid') then
    raise exception 'PREREQUISITE MISSING: apply 20261210_booking_payments.sql first.';
  end if;
end $$;

-- ---------- run log: one row per scheduled run, kept 30 days ----------
create table if not exists public.bk_job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('expire_unpaid_holds')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','ok','failed')),
  rows_affected integer,
  error text check (error is null or length(error) <= 300)
);
create index if not exists bk_job_runs_job_idx on public.bk_job_runs (job, started_at desc);
alter table public.bk_job_runs enable row level security;     -- no policies: only the functions below read or write it
revoke all on public.bk_job_runs from public, anon, authenticated;

-- ---------- one scheduled run: release unpaid holds, record the outcome, never raise ----------
-- A failed attempt changes nothing (its own sub-transaction is rolled back) and is recorded. The next scheduled run tries again.
create or replace function public.bk_expire_holds_run() returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare rid bigint; n integer;
begin
  insert into public.bk_job_runs (job) values ('expire_unpaid_holds') returning id into rid;
  begin
    n := public.bk_pay_expire_unpaid();
  exception when others then
    update public.bk_job_runs set status = 'failed', error = left(sqlerrm, 300), finished_at = now() where id = rid;
    return jsonb_build_object('run_id', rid, 'status', 'failed');
  end;
  update public.bk_job_runs set status = 'ok', rows_affected = n, finished_at = now() where id = rid;
  delete from public.bk_job_runs where started_at < now() - interval '30 days';
  return jsonb_build_object('run_id', rid, 'status', 'ok', 'rows_affected', n);
end $f$;

-- ---------- health for the Founder: is the job running, and is anything stuck? Founder only. ----------
create or replace function public.bk_expire_holds_health() returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare last_ok timestamptz; last_run timestamptz; last_status text; fails integer; overdue integer; scheduled boolean := false; stale boolean;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select max(finished_at) filter (where status = 'ok'), max(started_at) into last_ok, last_run from public.bk_job_runs where job = 'expire_unpaid_holds';
  select status into last_status from public.bk_job_runs where job = 'expire_unpaid_holds' order by started_at desc limit 1;
  select count(*) into fails from public.bk_job_runs
   where job = 'expire_unpaid_holds'
     and started_at > coalesce((select max(started_at) from public.bk_job_runs where job = 'expire_unpaid_holds' and status = 'ok'), '-infinity'::timestamptz);
  -- requests still waiting for a deposit after their hold ran out: the job keeps this near zero
  select count(*) into overdue from public.bk_appointments a
   where a.status = 'pending' and a.payment_status = 'awaiting'
     and a.created_at < now() - make_interval(mins => coalesce((select ps.hold_minutes from public.bk_pay_settings ps where ps.business_id = a.business_id), 30));
  if to_regclass('cron.job') is not null then
    execute 'select exists (select 1 from cron.job where jobname = ''bk-expire-unpaid-holds'')' into scheduled;
  end if;
  stale := last_ok is null or last_ok < now() - interval '15 minutes';     -- the job runs every 5 minutes
  return jsonb_build_object(
    'scheduled', scheduled,
    'last_success_at', last_ok,
    'last_run_at', last_run,
    'last_status', last_status,
    'consecutive_failures', fails,
    'stale', stale,
    'overdue_unpaid_requests', overdue,
    'needs_attention', (not scheduled) or stale or fails >= 3);
end $f$;

-- ---------- schedule: every 5 minutes. A failed run is simply tried again on the next tick. Re-running replaces the job. ----------
create or replace function public.bk_expire_holds_schedule() returns text
language plpgsql security definer set search_path to '' as $f$
begin
  if to_regclass('cron.job') is null then raise exception 'PG_CRON_NOT_ENABLED' using errcode = 'P0001'; end if;
  execute $q$select cron.unschedule(jobname) from cron.job where jobname = 'bk-expire-unpaid-holds'$q$;
  execute $q$select cron.schedule('bk-expire-unpaid-holds', '*/5 * * * *', 'select public.bk_expire_holds_run()')$q$;
  return 'scheduled every 5 minutes';
end $f$;

-- ---------- privileges: nothing for anon or signed-in users except the health check ----------
revoke all on function public.bk_expire_holds_run(), public.bk_expire_holds_schedule(), public.bk_expire_holds_health() from public, anon, authenticated;
grant execute on function public.bk_expire_holds_health() to authenticated;   -- still checks is_admin() inside

-- ---------- enable the schedule when pg_cron is available; otherwise say so and continue ----------
do $$ begin
  if to_regclass('cron.job') is null then
    raise notice 'pg_cron is not enabled: functions created, NO schedule yet. Enable pg_cron in the Supabase dashboard, then run: select public.bk_expire_holds_schedule();';
  else
    perform public.bk_expire_holds_schedule();
  end if;
end $$;
commit;
