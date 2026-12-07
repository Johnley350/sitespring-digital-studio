-- ROLLBACK for supabase/migrations/20261211_booking_hold_expiry.sql ONLY.
-- Removes the hold-expiry schedule, its three functions and its run log. Touches nothing else: no booking, payment, refund, CRM or invoice rows.
-- The payments migration (20261210) and its unpaid-hold release function stay installed and keep working; bookings go back to holds that are
-- released only when someone runs the release by hand. The run log is operational history only (no money), dropped with its table.
-- Safe with or without pg_cron. No "cascade": if anything else depends on these objects the script fails and changes nothing (single transaction).
-- Founder approval required.
begin;
do $$ begin
  if to_regclass('cron.job') is not null then
    execute $q$select cron.unschedule(jobname) from cron.job where jobname = 'bk-expire-unpaid-holds'$q$;
  end if;
end $$;
drop function if exists public.bk_expire_holds_health(), public.bk_expire_holds_schedule(), public.bk_expire_holds_run();
drop table if exists public.bk_job_runs;
commit;
