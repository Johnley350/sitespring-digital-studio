-- PRE-HISTORY BASELINE (version 20261129000000, sorts before the first recorded migration 20261130021051).
--
-- The recorded migration history starts at 20261130021051. The objects below were created before that, and the recorded
-- migrations alter or extend them. This file recreates that starting state so a scratch database can be rebuilt from the repo.
-- Recovered from a read-only catalog read of production project jyzogizsoobgoipsuxkm on 2026-12-07.
--
-- Safe on production by design: every statement is guarded (if not exists, or create or replace with the identical text), so
-- applying this file there changes nothing that already exists. It must still NOT be applied to production without explicit
-- approval. The expected production action is to record this version as applied in migration history, not to run it.
--
-- Not reproduced: the Supabase platform event triggers (pgrst_ddl_watch, issue_pg_graphql_access and others) and the PostgreSQL 17
-- MAINTAIN privilege. The ON DELETE actions of projects_client_id_fkey, deliverables_project_id_fkey and payments_project_id_fkey
-- are placeholders (NO ACTION): migrations 20261203184810 and 20261206001533 replace them, and the catalog no longer shows the originals.

-- 1. Tables (columns in the order production has them, before the recorded migrations added updated_at and invoice_id)
create table if not exists public.clients (
  id uuid not null default gen_random_uuid() primary key,
  full_name text not null,
  email text not null,
  phone text,
  business_name text,
  created_at timestamptz default now()
);

create table if not exists public.projects (
  id uuid not null default gen_random_uuid() primary key,
  client_id uuid references public.clients (id),
  project_name text not null,
  service_type text not null,
  description text,
  status text not null default 'pending',
  price numeric(10,2) default 0,
  due_date date,
  created_at timestamptz default now()
);

create table if not exists public.deliverables (
  id uuid not null default gen_random_uuid() primary key,
  project_id uuid references public.projects (id),
  file_name text not null,
  file_url text not null,
  created_at timestamptz default now()
);

create table if not exists public.payments (
  id uuid not null default gen_random_uuid() primary key,
  project_id uuid references public.projects (id),
  amount numeric(10,2) not null,
  currency text default 'USD',
  payment_status text default 'pending',
  external_payment_reference text,
  created_at timestamptz default now()
);

create table if not exists public.service_requests (
  id uuid not null default gen_random_uuid() primary key,
  full_name text not null,
  email text not null,
  business_name text,
  service_type text not null,
  message text,
  status text not null default 'new',
  created_at timestamptz default now(),
  client_id uuid references public.clients (id),
  project_id uuid references public.projects (id)
);

-- 2. Row-level security (on in production for all five)
alter table public.clients enable row level security;
alter table public.projects enable row level security;
alter table public.deliverables enable row level security;
alter table public.payments enable row level security;
alter table public.service_requests enable row level security;

-- 3. Policies. Admin = app_metadata.role 'admin' in the signed-in user's JWT. No recorded migration changes these policies;
--    the RLS performance fix is a separate, unapplied migration.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'sitespring_admin_all_clients') then
    create policy sitespring_admin_all_clients on public.clients for all to authenticated
      using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
      with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'projects' and policyname = 'sitespring_admin_all_projects') then
    create policy sitespring_admin_all_projects on public.projects for all to authenticated
      using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
      with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'deliverables' and policyname = 'sitespring_admin_all_deliverables') then
    create policy sitespring_admin_all_deliverables on public.deliverables for all to authenticated
      using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
      with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'payments' and policyname = 'sitespring_admin_all_payments') then
    create policy sitespring_admin_all_payments on public.payments for all to authenticated
      using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
      with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'service_requests' and policyname = 'sitespring_admin_all_service_requests') then
    create policy sitespring_admin_all_service_requests on public.service_requests for all to authenticated
      using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
      with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'service_requests' and policyname = 'sitespring_public_submit_new_request') then
    create policy sitespring_public_submit_new_request on public.service_requests for insert to anon, authenticated
      with check (status = 'new' and client_id is null and project_id is null);
  end if;
end $$;

-- 4. Table privileges. The platform's default privileges would also give anon and authenticated TRUNCATE, REFERENCES and TRIGGER
--    on new tables. Production has none of those on these five tables, so they are removed here; service_role keeps the platform
--    defaults (production has them too).
revoke truncate, references, trigger on public.clients, public.projects, public.deliverables, public.payments, public.service_requests from anon, authenticated;
grant select, insert, update, delete on public.clients, public.projects, public.deliverables, public.payments, public.service_requests to authenticated;
grant insert on public.service_requests to anon;

-- 5. rls_auto_enable(): the platform's event-trigger function that turns row-level security on for new tables in public
create or replace function public.rls_auto_enable() returns event_trigger
language plpgsql security definer set search_path to 'pg_catalog'
as $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

do $$
begin
  if not exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    create event trigger ensure_rls on ddl_command_end execute function public.rls_auto_enable();
  end if;
end $$;
