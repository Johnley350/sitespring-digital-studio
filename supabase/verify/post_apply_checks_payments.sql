-- SiteSpring booking deposits: READ-ONLY post-apply verification for 20261210_booking_payments.sql. Changes nothing (only SELECTs).
-- Run in the Supabase SQL editor AFTER applying 20261210. Every row must say ok = true. (The original post_apply_checks.sql is for the state BEFORE this migration.)
with f as (select p.oid, p.proname, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%'),
nt as (select unnest(array['bk_pay_settings','bk_payments','bk_refunds','bk_paypal_events','bk_pay_tokens']) as t),
svc as (select unnest(array['bk_pay_get','bk_pay_order_created','bk_pay_order','bk_pay_fail','bk_pay_record','bk_pay_can_refund','bk_pay_refund_reserve','bk_pay_refund_recorded','bk_pay_refund_release','bk_pay_expire_unpaid','bk__deposit_trg','bk__deposit_tok_trg']) as n)
select 1 as n, 'all 5 payment tables exist with row level security ON' as check,
  (select count(*) from nt join pg_class c on c.relname=nt.t and c.relnamespace='public'::regnamespace and c.relrowsecurity)=5 as ok, 'bk_pay_settings, bk_payments, bk_refunds, bk_paypal_events, bk_pay_tokens' as detail
union all select 2, 'anon (the public) has NO table privileges on the payment tables',
  not exists (select 1 from information_schema.role_table_grants g join nt on nt.t=g.table_name where g.table_schema='public' and g.grantee in ('anon','PUBLIC')), 'none'
union all select 3, 'nobody but service_role can read pay tokens, PayPal events (owners and staff have no privileges on them)',
  not exists (select 1 from information_schema.role_table_grants g where g.table_schema='public' and g.table_name in ('bk_pay_tokens','bk_paypal_events') and g.grantee in ('anon','authenticated','PUBLIC')), 'bk_pay_tokens, bk_paypal_events'
union all select 4, 'anon can run exactly 5 booking functions: the original three plus bk_deposit_info and bk_pay_token',
  (select string_agg(proname,',' order by proname) from f where has_function_privilege('anon', oid, 'execute')) = 'bk_available_slots,bk_deposit_info,bk_pay_token,bk_public_catalog,bk_request_appointment',
  (select string_agg(proname,',' order by proname) from f where has_function_privilege('anon', oid, 'execute'))
union all select 5, 'no app role (anon, authenticated) can run any server-side payment function',
  not exists (select 1 from f join svc on svc.n=f.proname where has_function_privilege('anon', f.oid,'execute') or has_function_privilege('authenticated', f.oid,'execute')), '10 service-role functions + 2 triggers'
union all select 6, 'service_role can run the payment functions the Edge Function calls',
  coalesce((select bool_and(has_function_privilege('service_role', f.oid,'execute')) from f where f.proname in ('bk_pay_get','bk_pay_order_created','bk_pay_order','bk_pay_fail','bk_pay_record','bk_pay_can_refund','bk_pay_refund_reserve','bk_pay_refund_recorded','bk_pay_refund_release','bk_pay_expire_unpaid')), false), 'service_role exists on Supabase'
union all select 7, 'every new SECURITY DEFINER function pins search_path',
  not exists (select 1 from f where prosecdef and (f.proname like 'bk\_pay\_%' or f.proname like 'bk\_\_deposit%' or f.proname='bk_deposit_info') and not coalesce(proconfig::text,'') like '%search_path%'), 'none missing'
union all select 8, 'duplicate-payment protection: only ONE paid payment per booking (unique index)',
  exists (select 1 from pg_indexes where schemaname='public' and indexname='bk_payments_one_paid'), 'bk_payments_one_paid'
union all select 9, 'deposits are OFF everywhere right after applying (nothing is charged until the Founder switches a business on)',
  not exists (select 1 from public.bk_pay_settings where deposits_enabled), (select count(*)::text from public.bk_pay_settings)||' settings rows'
union all select 10, 'only the Founder can change payment settings (no owner/staff write policy)',
  not exists (select 1 from pg_policies where schemaname='public' and tablename='bk_pay_settings' and cmd in ('INSERT','UPDATE','DELETE','ALL') and not (qual ilike '%is_admin%' or with_check ilike '%is_admin%')), 'bk_paysettings_write uses is_admin()'
union all select 11, 'the existing CRM / invoice / payment tables were not given any bk_ policy',
  not exists (select 1 from pg_policies where schemaname='public' and tablename not like 'bk\_%' and (qual ilike '%bk\_%' or with_check ilike '%bk\_%')), 'unchanged'
union all select 12, 'a paid booking cannot be deleted (payments reference bookings with RESTRICT)',
  exists (select 1 from pg_constraint c where c.conrelid='public.bk_payments'::regclass and c.contype='f' and c.confrelid='public.bk_appointments'::regclass and c.confdeltype='r'), 'foreign key is ON DELETE RESTRICT'
order by 1;
