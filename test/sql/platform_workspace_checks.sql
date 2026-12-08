-- Checks for supabase/migrations/20261214000000_platform_workspace.sql. SCRATCH ONLY (run by test/sql/platform_workspace_test.sh).
-- Needs the psql variable MIG (absolute path of the migration). Any failed check stops the script.
\set ON_ERROR_STOP on

-- Helpers: act as a signed-in client, a Founder (admin), an anonymous visitor, or the database owner (no JWT).
create or replace function pg_temp.as_user(uid uuid, is_admin boolean default false) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated',
    'app_metadata', json_build_object('role', case when is_admin then 'admin' else 'user' end))::text, false);
  execute 'set role authenticated';
end $$;

create or replace function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  execute 'set role anon';
end $$;

create or replace function pg_temp.as_owner() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{}', false);
  execute 'reset role';
end $$;

-- The statement must be refused (an error, or a row-level denial the caller can see as rejected).
create or replace function pg_temp.expect_denied(q text, label text) returns void language plpgsql as $$
declare refused boolean := false; n bigint; why text;
begin
  begin
    execute q;
    get diagnostics n = row_count;
    if n = 0 then refused := true; end if;
  exception when others then
    refused := true;
    why := sqlerrm;
  end;
  if not refused then raise exception 'FAIL: % was allowed but must be denied', label; end if;
  raise notice 'ok: % (denied: %)', label, coalesce(why, 'zero rows changed');
end $$;

-- The statement must succeed and change exactly want rows.
create or replace function pg_temp.expect_changed(q text, want bigint, label text) returns void language plpgsql as $$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  if n <> want then raise exception 'FAIL: % changed % rows, expected %', label, n, want; end if;
  raise notice 'ok: % (% rows)', label, n;
end $$;

-- A query must return exactly want rows.
create or replace function pg_temp.expect_count(q text, want bigint, label text) returns void language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || q || ') as x' into n;
  if n <> want then raise exception 'FAIL: % returned % rows, expected %', label, n, want; end if;
  raise notice 'ok: % (% rows)', label, n;
end $$;

-- Setup as the database owner: three accounts and one project each for a client.
-- Result rows of the helper calls are not printed; each check prints its own "ok" notice, and a failure stops the script.
\o /dev/null
select pg_temp.as_owner();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000f0f0', 'founder@example.invalid'),
  ('00000000-0000-0000-0000-0000000000a1', 'alice@example.invalid'),
  ('00000000-0000-0000-0000-0000000000b2', 'bob@example.invalid')
on conflict (id) do nothing;

-- A second bucket, so the "another bucket" check fails on the policy and not on a missing foreign key.
insert into storage.buckets (id, name, public) values ('other-bucket', 'other-bucket', false) on conflict do nothing;

-- The migration must apply, and apply again without error (run twice).
\i :MIG
\i :MIG

-- Two projects, one per client, created after the migration added owner_user_id.
insert into public.projects (id, project_name, service_type, status, owner_user_id, service_key) values
  ('a0000000-0000-0000-0000-000000000001', 'Alice logo', 'Logo Maker', 'pending', '00000000-0000-0000-0000-0000000000a1', 'logo-maker'),
  ('b0000000-0000-0000-0000-000000000001', 'Bob brand kit', 'Brand Kit', 'pending', '00000000-0000-0000-0000-0000000000b2', 'brand-kit');

select pg_temp.as_owner();
do $$ begin
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'project_files') <> 4 then
    raise exception 'FAIL: project_files should have 4 policies';
  end if;
  if (select file_size_limit from storage.buckets where id = 'project-files') <> 10485760 then
    raise exception 'FAIL: project-files bucket size limit';
  end if;
  if (select public from storage.buckets where id = 'project-files') then
    raise exception 'FAIL: project-files bucket must be private';
  end if;
  if exists (select 1 from storage.buckets b, unnest(b.allowed_mime_types) m where b.id = 'project-files' and m = 'text/html') then
    raise exception 'FAIL: html must not be an allowed upload type';
  end if;
  raise notice 'ok: migration applied twice; bucket private, 10 MB, no html';
end $$;

-- ===== Client Alice =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
select pg_temp.expect_count('select * from public.projects where id = ''a0000000-0000-0000-0000-000000000001''', 1, 'alice sees her project');
select pg_temp.expect_count('select * from public.projects where id = ''b0000000-0000-0000-0000-000000000001''', 0, 'alice cannot see bob''s project');
select pg_temp.expect_changed('update public.projects set project_name = ''Alice logo v2'', tool_data = ''{"x":1}'' where id = ''a0000000-0000-0000-0000-000000000001''', 1, 'alice saves her project');
select pg_temp.expect_denied('update public.projects set status = ''active'' where id = ''a0000000-0000-0000-0000-000000000001''', 'alice sets her own status');
select pg_temp.expect_denied('update public.projects set price = 500 where id = ''a0000000-0000-0000-0000-000000000001''', 'alice sets her own price');
select pg_temp.expect_denied('update public.projects set owner_user_id = ''00000000-0000-0000-0000-0000000000b2'' where id = ''a0000000-0000-0000-0000-000000000001''', 'alice gives her project away');
select pg_temp.expect_changed('update public.projects set description = ''x'' where id = ''b0000000-0000-0000-0000-000000000001''', 0, 'alice cannot edit bob''s project');
select pg_temp.expect_changed('delete from public.projects where id = ''b0000000-0000-0000-0000-000000000001''', 0, 'alice cannot delete bob''s project');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id, service_key) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000b2'', ''logo-maker'')', 'alice creates a project owned by bob');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id, status) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000a1'', ''active'')', 'alice creates an approved project');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id, price) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000a1'', 900)', 'alice creates a priced project');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id, service_key) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000a1'', ''not-a-service'')', 'alice uses an unknown service key');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id, tool_data) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000a1'', jsonb_build_object(''big'', (select string_agg(md5(i::text), chr(32)) from generate_series(1, 20000) i)))', 'alice saves data over 256 KB');
select pg_temp.expect_changed('insert into public.projects (project_name, service_type, owner_user_id, service_key, tool_data) values (''Alice site'', ''Website Builder'', ''00000000-0000-0000-0000-0000000000a1'', ''website-builder'', ''{"hero":"Hi"}'')', 1, 'alice creates a project');
select pg_temp.expect_changed('insert into public.clients (full_name, email, user_id) values (''Alice'', ''alice@example.invalid'', ''00000000-0000-0000-0000-0000000000a1'')', 1, 'alice creates her client profile');
select pg_temp.expect_denied('insert into public.clients (full_name, email, user_id) values (''Alice again'', ''a2@example.invalid'', ''00000000-0000-0000-0000-0000000000a1'')', 'alice creates a second profile');
select pg_temp.expect_denied('insert into public.clients (full_name, email, user_id) values (''Bob as Alice'', ''b@example.invalid'', ''00000000-0000-0000-0000-0000000000b2'')', 'alice creates a profile for bob');
select pg_temp.expect_changed('update public.clients set phone = ''555'' where user_id = ''00000000-0000-0000-0000-0000000000a1''', 1, 'alice updates her profile');
select pg_temp.expect_changed('insert into public.project_files (project_id, owner_user_id, name, mime_type, size_bytes, storage_path) values (''a0000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-0000000000a1'', ''logo.svg'', ''image/svg+xml'', 2048, ''00000000-0000-0000-0000-0000000000a1/a0000000-0000-0000-0000-000000000001/logo.svg'')', 1, 'alice records a file in her project');
select pg_temp.expect_denied('insert into public.project_files (project_id, owner_user_id, name, mime_type, size_bytes, storage_path) values (''b0000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-0000000000a1'', ''x.png'', ''image/png'', 1, ''00000000-0000-0000-0000-0000000000a1/b/x.png'')', 'alice records a file in bob''s project');
select pg_temp.expect_denied('insert into public.project_files (project_id, owner_user_id, name, mime_type, size_bytes, storage_path) values (''a0000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-0000000000b2'', ''x.png'', ''image/png'', 1, ''00000000-0000-0000-0000-0000000000b2/a/x.png'')', 'alice records a file owned by bob');
select pg_temp.expect_denied('insert into public.project_files (project_id, owner_user_id, name, mime_type, size_bytes, storage_path) values (''a0000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-0000000000a1'', ''x.png'', ''image/png'', 20971520, ''00000000-0000-0000-0000-0000000000a1/a/big.png'')', 'alice records a file over 10 MB');
select pg_temp.expect_count('select * from public.project_files', 1, 'alice sees her own file records');
select pg_temp.expect_changed('insert into storage.objects (bucket_id, name, owner) values (''project-files'', ''00000000-0000-0000-0000-0000000000a1/a0000000-0000-0000-0000-000000000001/logo.svg'', ''00000000-0000-0000-0000-0000000000a1'')', 1, 'alice uploads into her own folder');
select pg_temp.expect_denied('insert into storage.objects (bucket_id, name, owner) values (''project-files'', ''00000000-0000-0000-0000-0000000000b2/steal.png'', ''00000000-0000-0000-0000-0000000000a1'')', 'alice uploads into bob''s folder');
select pg_temp.expect_denied('insert into storage.objects (bucket_id, name, owner) values (''other-bucket'', ''00000000-0000-0000-0000-0000000000a1/x.png'', ''00000000-0000-0000-0000-0000000000a1'')', 'alice uploads into another bucket');
select pg_temp.expect_count('select * from storage.objects where bucket_id = ''project-files''', 1, 'alice sees only her own stored file');
select pg_temp.expect_changed('delete from public.project_files where storage_path = ''00000000-0000-0000-0000-0000000000a1/a0000000-0000-0000-0000-000000000001/logo.svg''', 1, 'alice deletes her file record');
select pg_temp.expect_changed('delete from storage.objects where name = ''00000000-0000-0000-0000-0000000000a1/a0000000-0000-0000-0000-000000000001/logo.svg''', 1, 'alice deletes her stored file');

-- ===== Client Bob =====
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect_count('select * from public.projects where owner_user_id = ''00000000-0000-0000-0000-0000000000a1''', 0, 'bob cannot list alice''s projects');
select pg_temp.expect_count('select * from public.clients where user_id = ''00000000-0000-0000-0000-0000000000a1''', 0, 'bob cannot read alice''s profile');
select pg_temp.expect_changed('update public.clients set phone = ''000'' where user_id = ''00000000-0000-0000-0000-0000000000a1''', 0, 'bob cannot edit alice''s profile');
select pg_temp.expect_count('select * from storage.objects where name like ''00000000-0000-0000-0000-0000000000a1/%''', 0, 'bob cannot read alice''s stored files');

-- ===== Anonymous visitor =====
select pg_temp.as_anon();
select pg_temp.expect_denied('select * from public.projects', 'anonymous visitor reads projects');
select pg_temp.expect_denied('insert into public.projects (project_name, service_type, owner_user_id) values (''x'', ''Logo Maker'', ''00000000-0000-0000-0000-0000000000a1'')', 'anonymous visitor creates a project');
select pg_temp.expect_denied('select * from public.project_files', 'anonymous visitor reads file records');
select pg_temp.expect_denied('select * from storage.objects', 'anonymous visitor lists stored files');

-- ===== Founder (admin) =====
select pg_temp.as_user('00000000-0000-0000-0000-00000000f0f0', true);
select pg_temp.expect_count('select * from public.projects where owner_user_id in (''00000000-0000-0000-0000-0000000000a1'', ''00000000-0000-0000-0000-0000000000b2'')', 3, 'founder sees every client project');
select pg_temp.expect_changed('update public.projects set status = ''active'', price = 450 where id = ''a0000000-0000-0000-0000-000000000001''', 1, 'founder sets status and price');
select pg_temp.expect_count('select * from public.project_files', 0, 'founder sees all file records');
select pg_temp.expect_changed('insert into storage.objects (bucket_id, name, owner) values (''project-files'', ''00000000-0000-0000-0000-0000000000b2/brand.pdf'', ''00000000-0000-0000-0000-0000000000b2'')', 1, 'founder uploads into any folder');

-- ===== Database owner (no JWT): the existing Founder SQL path is unchanged =====
select pg_temp.as_owner();
select pg_temp.expect_changed('update public.projects set status = ''active'' where id = ''b0000000-0000-0000-0000-000000000001''', 1, 'database owner changes status (no sign-in)');

\o
select 'PLATFORM WORKSPACE CHECKS: PASS' as result;
