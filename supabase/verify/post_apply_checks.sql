-- SiteSpring booking platform: READ-ONLY post-apply verification. Changes nothing (only SELECTs).
-- Run in the Supabase SQL editor AFTER applying 20261208 and 20261209. Every row below must say ok = true.
-- Also run it on a scratch database first (test/sql/run_verify.sh does this).
with t as (select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
           where n.nspname='public' and c.relkind='r' and c.relname like 'bk\_%'),
f as (select p.oid, p.proname, p.prosecdef, p.proconfig, pg_get_function_identity_arguments(p.oid) as args from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'bk\_%')
select 1 as n, 'there are exactly 9 bk_ tables' as check, (select count(*) from t)=9 as ok, (select count(*)::text from t) as detail
union all select 2, 'row level security is ON for every bk_ table', not exists (select 1 from t where not rls), coalesce((select string_agg(relname,',') from t where not rls),'none missing')
union all select 3, 'anon (the public) has NO direct table privileges on any bk_ table',
  not exists (select 1 from information_schema.role_table_grants g where g.table_schema='public' and g.table_name like 'bk\_%' and g.grantee in ('anon','PUBLIC')),
  coalesce((select string_agg(distinct g.table_name,',') from information_schema.role_table_grants g where g.table_schema='public' and g.table_name like 'bk\_%' and g.grantee in ('anon','PUBLIC')),'none')
union all select 4, 'anon can run ONLY the three public booking functions',
  (select coalesce(string_agg(proname,',' order by proname),'') from f where has_function_privilege('anon', oid, 'execute')) = 'bk_available_slots,bk_public_catalog,bk_request_appointment',
  (select coalesce(string_agg(proname,',' order by proname),'') from f where has_function_privilege('anon', oid, 'execute'))
union all select 5, 'every SECURITY DEFINER bk_ function pins search_path (no hijacking)',
  not exists (select 1 from f where prosecdef and not coalesce(proconfig::text,'') like '%search_path%'),
  coalesce((select string_agg(proname,',') from f where prosecdef and not coalesce(proconfig::text,'') like '%search_path%'),'none missing')
union all select 6, 'only the server-side sender (service_role) can run the email queue functions',
  not exists (select 1 from f where proname in ('bk_outbox_claim','bk_outbox_peek','bk_outbox_mark') and (has_function_privilege('anon', oid,'execute') or has_function_privilege('authenticated', oid,'execute'))),
  'bk_outbox_claim / peek / mark'
union all select 7, 'the protected 9-argument request function is the only bk_request_appointment',
  (select count(*) from f where proname='bk_request_appointment')=1 and (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='bk_request_appointment' and p.pronargs=9)=1, 'phase 2 installed over phase 1'
union all select 8, 'the existing CRM / payment tables were not given any bk_ policy or anon access',
  not exists (select 1 from pg_policies where schemaname='public' and tablename not like 'bk\_%' and (qual ilike '%bk\_%' or with_check ilike '%bk\_%')), 'policies on clients, invoices, payments, ... unchanged'
union all select 9, 'bk_audit_log cannot be edited or deleted by the app (append-only: no update/delete privileges for authenticated)',
  not exists (select 1 from information_schema.role_table_grants g where g.table_schema='public' and g.table_name='bk_audit_log' and g.grantee in ('anon','authenticated','PUBLIC') and g.privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')), 'select only'
union all select 10, 'the demo salon (lumen-lace) is CLOSED to the public until a real privacy link is set (expected right after applying)',
  coalesce((public.bk_public_catalog('lumen-lace')->'business'->>'enabled')='false', true), 'enabled=false means it is waiting for a real privacy link'
order by 1;
