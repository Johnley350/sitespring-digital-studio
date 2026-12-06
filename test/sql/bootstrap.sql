-- Local mock of the Supabase pieces the migration depends on (scratch DB only)
do $$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if; if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if; end $$;
create schema auth; create schema extensions;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
grant usage on schema public, auth to anon, authenticated;
create function public.is_admin() returns boolean language sql stable set search_path to '' as $$ select coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin', false) $$;
create function public.set_updated_at() returns trigger language plpgsql set search_path to '' as $$ begin new.updated_at = now(); return new; end $$;
grant execute on function public.is_admin() to anon, authenticated;
grant usage on schema public to service_role;
-- Existing SiteSpring tables (shape-only stand-ins with admin-only RLS, like production)
do $$ declare t text; begin
  foreach t in array array['clients','deliverables','expenses','invoices','payments','projects','service_requests','services','settings','tasks'] loop
    execute format('create table public.%I (id uuid primary key default gen_random_uuid(), data text)', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy sitespring_admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop; end $$;
insert into public.clients(data) values ('secret client'); insert into public.invoices(data) values ('secret invoice');
insert into public.payments(data) values ('secret payment');
