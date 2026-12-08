-- SiteSpring platform workspace: client accounts, one shared project system, and a project file library.
-- PREPARED, NOT APPLIED TO PRODUCTION. Applying it needs the Founder's explicit approval.
--
-- Additive only: new nullable or defaulted columns, new policies, one new table, one new private storage bucket.
-- No existing row, column or policy is removed or changed. The Founder (app_metadata.role = 'admin') keeps full access
-- through the existing admin policies. A signed-in client sees and changes only their own client record, projects and files.
-- Clients cannot change the Founder's fields (client, status, price, service); a trigger enforces that.

begin;

-- 1. Client accounts: one sign-in links to one client record, which is the account profile.
alter table public.clients add column if not exists user_id uuid references auth.users (id) on delete set null;
create unique index if not exists clients_user_id_key on public.clients (user_id) where user_id is not null;

-- 2. Projects: the owner, the service, and the workspace data each tool saves.
alter table public.projects
  add column if not exists owner_user_id uuid references auth.users (id) on delete set null,
  add column if not exists service_key text,
  add column if not exists tool_data jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

alter table public.projects drop constraint if exists projects_service_key_check;
alter table public.projects add constraint projects_service_key_check check (
  service_key is null or service_key in ('website-builder', 'logo-maker', 'website-design', 'brand-kit', 'seo-tools', 'social-media-design'));

alter table public.projects drop constraint if exists projects_tool_data_size_check;
alter table public.projects add constraint projects_tool_data_size_check check (pg_column_size(tool_data) <= 262144);

create index if not exists projects_owner_user_id_idx on public.projects (owner_user_id);

-- A client can only change their own projects, and cannot change the fields the Founder controls.
create or replace function public.guard_owner_project_update() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is null or ((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin' then
    return new;
  end if;
  if new.owner_user_id is distinct from old.owner_user_id
     or new.client_id is distinct from old.client_id
     or new.status is distinct from old.status
     or new.price is distinct from old.price
     or new.service_key is distinct from old.service_key
     or new.service_type is distinct from old.service_type then
    raise exception 'Only the Founder can change this project''s client, status, price or service.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke execute on function public.guard_owner_project_update() from public, anon, authenticated;

drop trigger if exists guard_owner_project_update on public.projects;
create trigger guard_owner_project_update before update on public.projects
  for each row execute function public.guard_owner_project_update();

-- 3. Row-level security for clients. Owners see and change only their own rows.
drop policy if exists platform_self_select_client on public.clients;
create policy platform_self_select_client on public.clients for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists platform_self_insert_client on public.clients;
create policy platform_self_insert_client on public.clients for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists platform_self_update_client on public.clients;
create policy platform_self_update_client on public.clients for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 4. Row-level security for projects. New projects start as 'pending' with no price, so a client cannot create a paid or approved project.
drop policy if exists platform_owner_select_projects on public.projects;
create policy platform_owner_select_projects on public.projects for select to authenticated
  using (owner_user_id = (select auth.uid()));
drop policy if exists platform_owner_insert_projects on public.projects;
create policy platform_owner_insert_projects on public.projects for insert to authenticated
  with check (owner_user_id = (select auth.uid()) and client_id is null and status = 'pending' and coalesce(price, 0) = 0);
drop policy if exists platform_owner_update_projects on public.projects;
create policy platform_owner_update_projects on public.projects for update to authenticated
  using (owner_user_id = (select auth.uid())) with check (owner_user_id = (select auth.uid()));
drop policy if exists platform_owner_delete_projects on public.projects;
create policy platform_owner_delete_projects on public.projects for delete to authenticated
  using (owner_user_id = (select auth.uid()));

-- 5. Project file library: metadata rows. The file bytes live in the private 'project-files' bucket (section 7).
create table if not exists public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 180),
  mime_type text not null check (char_length(mime_type) between 1 and 120),
  size_bytes integer not null check (size_bytes between 0 and 10485760),
  storage_path text not null unique check (position('/' in storage_path) > 0 and char_length(storage_path) <= 600),
  created_at timestamptz not null default now()
);
create index if not exists project_files_project_id_idx on public.project_files (project_id);
create index if not exists project_files_owner_user_id_idx on public.project_files (owner_user_id);
alter table public.project_files enable row level security;
revoke truncate, references, trigger on public.project_files from anon, authenticated;
revoke all on public.project_files from anon;
grant select, insert, delete on public.project_files to authenticated;

drop policy if exists platform_owner_select_files on public.project_files;
create policy platform_owner_select_files on public.project_files for select to authenticated
  using (owner_user_id = (select auth.uid()));
drop policy if exists platform_owner_insert_files on public.project_files;
create policy platform_owner_insert_files on public.project_files for insert to authenticated
  with check (owner_user_id = (select auth.uid())
    and exists (select 1 from public.projects p where p.id = project_id and p.owner_user_id = (select auth.uid())));
drop policy if exists platform_owner_delete_files on public.project_files;
create policy platform_owner_delete_files on public.project_files for delete to authenticated
  using (owner_user_id = (select auth.uid()));
drop policy if exists sitespring_admin_all_project_files on public.project_files;
create policy sitespring_admin_all_project_files on public.project_files for all to authenticated
  using (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
  with check (((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');

-- 6. The file bucket is private. Files are read through short-lived signed links, never by public URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-files', 'project-files', false, 10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf',
        'text/plain', 'text/csv', 'application/json', 'application/zip'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 7. Storage objects: each client can use only the folder named after their own user id.
drop policy if exists platform_owner_read_objects on storage.objects;
create policy platform_owner_read_objects on storage.objects for select to authenticated
  using (bucket_id = 'project-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists platform_owner_insert_objects on storage.objects;
create policy platform_owner_insert_objects on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists platform_owner_delete_objects on storage.objects;
create policy platform_owner_delete_objects on storage.objects for delete to authenticated
  using (bucket_id = 'project-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists sitespring_admin_all_project_objects on storage.objects;
create policy sitespring_admin_all_project_objects on storage.objects for all to authenticated
  using (bucket_id = 'project-files' and ((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin')
  with check (bucket_id = 'project-files' and ((auth.jwt() -> 'app_metadata') ->> 'role') = 'admin');

commit;
