-- SiteSpring hold expiry: READ-ONLY post-apply verification for 20261211_booking_hold_expiry.sql. Changes nothing (only SELECTs).
-- Run in the Supabase SQL editor AFTER applying 20261211. Every row must say ok = true. Row 6 (the 5-minute schedule) stays false until pg_cron is
-- enabled in the dashboard and public.bk_expire_holds_schedule() has been run once: that is the last step before go-live.
with f as (select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'bk\_expire\_holds%')
select 1 as n, 'the three expiry functions exist, and each is SECURITY DEFINER with a pinned search_path' as check,
  (select count(*) from f where prosecdef and coalesce(proconfig::text, '') like '%search_path%') = 3 as ok,
  'bk_expire_holds_run, bk_expire_holds_health, bk_expire_holds_schedule' as detail
union all select 2, 'the run log exists with row level security ON',
  coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.bk_job_runs')), false), 'bk_job_runs'
union all select 3, 'no app role (anon, authenticated, PUBLIC) has any privilege on the run log',
  not exists (select 1 from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = 'bk_job_runs'
              and g.grantee in ('anon', 'authenticated', 'PUBLIC')), 'none'
union all select 4, 'anon can run none of the expiry functions',
  not exists (select 1 from f where has_function_privilege('anon', f.oid, 'execute')), 'none'
union all select 5, 'signed-in users can run only the health check, which itself refuses anyone who is not the Founder',
  coalesce((select string_agg(f.proname, ',') from f where has_function_privilege('authenticated', f.oid, 'execute')), '') = 'bk_expire_holds_health',
  'bk_expire_holds_health'
union all select 6, 'the 5-minute schedule exists (pg_cron on, job bk-expire-unpaid-holds, */5 * * * *, runs the release)',
  case when to_regclass('cron.job') is null then false
       else (xpath('/table/row/n/text()', query_to_xml('select count(*) as n from cron.job where jobname = ''bk-expire-unpaid-holds'' and schedule = ''*/5 * * * *'' and command = ''select public.bk_expire_holds_run()''', true, false, '')))[1]::text = '1'
  end,
  'false until pg_cron is enabled and public.bk_expire_holds_schedule() has run';
