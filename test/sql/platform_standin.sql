-- SCRATCH ONLY. Stand-ins for the Supabase platform pieces the schema depends on. Never run this against production.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;

create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique);
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

-- Default privileges that production shows for objects created by role postgres in schema public (pg_default_acl).
-- New tables: anon, authenticated and service_role get TRUNCATE, REFERENCES and TRIGGER. Production also lists MAINTAIN, a
-- PostgreSQL 17 privilege this PostgreSQL 16 scratch server does not have. New functions: PUBLIC gets no EXECUTE.
alter default privileges for role postgres in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke execute on functions from public;
