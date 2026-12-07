-- Read-only verification for supabase/migrations/20261207_crm_prospects_quotes.sql. Output: check | detail | ok(t/f). Run in the SQL editor.
select 'prospects table exists' as check, 'public.prospects' as detail, to_regclass('public.prospects') is not null as ok
union all select 'quotes table exists', 'public.quotes', to_regclass('public.quotes') is not null
union all select 'quote number sequence exists', 'public.quote_number_seq', to_regclass('public.quote_number_seq') is not null
union all select 'RLS enabled on prospects', 'relrowsecurity', coalesce((select relrowsecurity from pg_class where oid='public.prospects'::regclass), false)
union all select 'RLS enabled on quotes', 'relrowsecurity', coalesce((select relrowsecurity from pg_class where oid='public.quotes'::regclass), false)
union all select 'admin-only policy on prospects', 'sitespring_admin_all_prospects', exists (select 1 from pg_policies where schemaname='public' and tablename='prospects' and policyname='sitespring_admin_all_prospects')
union all select 'admin-only policy on quotes', 'sitespring_admin_all_quotes', exists (select 1 from pg_policies where schemaname='public' and tablename='quotes' and policyname='sitespring_admin_all_quotes')
union all select 'anon has no privileges on prospects/quotes', 'anon', not exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name in ('prospects','quotes') and grantee='anon')
union all select 'quotes need a client or prospect', 'quotes_has_party', exists (select 1 from pg_constraint where conname='quotes_has_party')
union all select 'quote numbers are unique', 'quotes.quote_number unique', exists (select 1 from pg_indexes where schemaname='public' and tablename='quotes' and indexdef ilike '%unique%quote_number%')
union all select 'quote deposit default is 25 percent', 'quotes.deposit_percent', exists (select 1 from information_schema.columns where table_schema='public' and table_name='quotes' and column_name='deposit_percent' and column_default='25')
union all select 'pre-existing CRM tables still have RLS', 'clients, invoices, payments', (select bool_and(relrowsecurity) from pg_class where oid in ('public.clients'::regclass,'public.invoices'::regclass,'public.payments'::regclass));
