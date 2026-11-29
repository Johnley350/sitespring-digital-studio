-- SiteSpring Digital Studio: safe public inquiry submission
-- Run this in Supabase SQL Editor. Does not expose client, project, payment, or deliverable records.

create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text not null,
  business_name text,
  service_type text not null,
  message text not null,
  status text not null default 'new',
  client_id uuid null references public.clients(id) on delete set null,
  project_id uuid null references public.projects(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.service_requests enable row level security;

-- Recreate only this specifically named policy; leave all other policies untouched.
drop policy if exists "public_submit_new_site_requests" on public.service_requests;

create policy "public_submit_new_site_requests"
on public.service_requests
for insert
to anon, authenticated
with check (
  status = 'new'
  and client_id is null
  and project_id is null
);

grant insert on table public.service_requests to anon, authenticated;

-- Intentionally no public SELECT, UPDATE, or DELETE policy.
-- Keep clients, projects, payments, and deliverables private.
