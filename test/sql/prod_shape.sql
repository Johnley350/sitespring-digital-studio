-- PRODUCTION-SHAPED stand-in for the LIVE SiteSpring schema (scratch only, never run against production).
-- Rebuilt from read-only catalog reads of project jyzogizsoobgoipsuxkm on 2026-12-07: exact column definitions, the constraints and foreign keys
-- listed, RLS on, the live admin/public policies and the live grants. Supabase's own auth.jwt()/auth.uid() are reproduced as stand-ins.
-- Not reproduced: triggers/functions the live project might have beyond is_admin() and set_updated_at() (none were found in the catalog read),
-- primary-key/index names (not material to these tests), and Supabase's internal schemas. Use it for: apply, verify, isolation and rollback tests.
do $$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if not exists (select 1 from pg_roles where rolname=r) then execute format('create role %I nologin', r); end if; end loop; end $$;
create schema if not exists auth; create schema if not exists extensions;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique);
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true),''),'{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
create or replace function public.is_admin() returns boolean language sql stable set search_path to '' as $$ select coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin', false) $$;
create or replace function public.set_updated_at() returns trigger language plpgsql set search_path to '' as $$ begin new.updated_at = now(); return new; end $$;
grant execute on function public.is_admin() to anon, authenticated;
create sequence if not exists public.invoice_number_seq;
grant usage on sequence public.invoice_number_seq to authenticated;

create table public.clients (id uuid not null default gen_random_uuid() primary key, full_name text not null, email text not null, phone text, business_name text, created_at timestamptz default now(), updated_at timestamptz not null default now());
create table public.projects (id uuid not null default gen_random_uuid() primary key, client_id uuid references public.clients(id) on delete restrict, project_name text not null, service_type text not null, description text,
  status text not null default 'pending' constraint projects_status_chk check (status = any (array['pending','active','review','completed','on_hold','cancelled'])),
  price numeric(10,2) default 0 constraint projects_price_chk check (price is null or price >= 0), due_date date, created_at timestamptz default now(), updated_at timestamptz not null default now());
create table public.deliverables (id uuid not null default gen_random_uuid() primary key, project_id uuid references public.projects(id) on delete restrict, file_name text not null, file_url text not null, created_at timestamptz default now());
create table public.invoices (id uuid not null default gen_random_uuid() primary key,
  invoice_number text not null unique default ('INV-'::text || lpad((nextval('public.invoice_number_seq'::regclass))::text, 4, '0'::text)),
  client_id uuid not null references public.clients(id) on delete restrict, project_id uuid references public.projects(id) on delete set null, description text,
  amount numeric(12,2) not null constraint invoices_amount_check check (amount >= 0),
  status text not null default 'draft' constraint invoices_status_check check (status = any (array['draft','sent','paid','overdue','void'])),
  issue_date date not null default current_date, due_date date, paid_at timestamptz, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.payments (id uuid not null default gen_random_uuid() primary key, project_id uuid references public.projects(id) on delete restrict, amount numeric(10,2) not null constraint payments_amount_chk check (amount >= 0),
  currency text default 'USD', payment_status text default 'pending' constraint payments_status_chk check (payment_status = any (array['pending','paid','failed','refunded'])),
  external_payment_reference text, created_at timestamptz default now(), updated_at timestamptz not null default now(), invoice_id uuid references public.invoices(id) on delete restrict);
create table public.service_requests (id uuid not null default gen_random_uuid() primary key, full_name text not null, email text not null, business_name text, service_type text not null, message text,
  status text not null default 'new' constraint service_requests_status_chk check (status = any (array['new','reviewing','quoted','accepted','declined','converted','spam'])),
  created_at timestamptz default now(), client_id uuid references public.clients(id), project_id uuid references public.projects(id), updated_at timestamptz not null default now(),
  constraint service_requests_lengths_chk check (char_length(full_name) between 1 and 100 and char_length(email) between 5 and 150 and position('@' in email) > 1 and char_length(coalesce(business_name,'')) <= 120 and char_length(service_type) between 1 and 100 and char_length(coalesce(message,'')) <= 4000),
  constraint service_requests_not_blank_chk check (char_length(btrim(full_name)) >= 1 and char_length(btrim(service_type)) >= 1 and char_length(btrim(email)) >= 5));
create table public.services (id uuid not null default gen_random_uuid() primary key, name text not null constraint services_name_check check (char_length(name) between 1 and 120), category text not null default 'Website',
  description text, price_from numeric(10,2) constraint services_price_from_check check (price_from is null or price_from >= 0), price_note text, is_active boolean not null default true, sort_order integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.settings (key text primary key, value jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
create table public.tasks (id uuid not null default gen_random_uuid() primary key, project_id uuid not null references public.projects(id) on delete restrict, title text not null,
  status text not null default 'todo' constraint tasks_status_check check (status = any (array['todo','doing','done'])), due_date date, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.expenses (id uuid not null default gen_random_uuid() primary key, description text not null, category text not null default 'Other', amount numeric(12,2) not null constraint expenses_amount_check check (amount >= 0),
  expense_date date not null default current_date, vendor text, notes text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());

-- RLS and the live policies (admin = app_metadata.role 'admin'), plus the two intentional public paths
alter table public.clients enable row level security; alter table public.projects enable row level security; alter table public.deliverables enable row level security;
alter table public.invoices enable row level security; alter table public.payments enable row level security; alter table public.service_requests enable row level security;
alter table public.services enable row level security; alter table public.settings enable row level security; alter table public.tasks enable row level security; alter table public.expenses enable row level security;
create policy sitespring_admin_all_clients on public.clients for all to authenticated using (((auth.jwt() -> 'app_metadata')->>'role') = 'admin') with check (((auth.jwt() -> 'app_metadata')->>'role') = 'admin');
create policy sitespring_admin_all_projects on public.projects for all to authenticated using (((auth.jwt() -> 'app_metadata')->>'role') = 'admin') with check (((auth.jwt() -> 'app_metadata')->>'role') = 'admin');
create policy sitespring_admin_all_deliverables on public.deliverables for all to authenticated using (((auth.jwt() -> 'app_metadata')->>'role') = 'admin') with check (((auth.jwt() -> 'app_metadata')->>'role') = 'admin');
create policy sitespring_admin_all_payments on public.payments for all to authenticated using (((auth.jwt() -> 'app_metadata')->>'role') = 'admin') with check (((auth.jwt() -> 'app_metadata')->>'role') = 'admin');
create policy sitespring_admin_all_service_requests on public.service_requests for all to authenticated using (((auth.jwt() -> 'app_metadata')->>'role') = 'admin') with check (((auth.jwt() -> 'app_metadata')->>'role') = 'admin');
create policy sitespring_public_submit_new_request on public.service_requests for insert to anon, authenticated with check (status = 'new' and client_id is null and project_id is null);
create policy sitespring_admin_all_invoices on public.invoices for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sitespring_admin_all_expenses on public.expenses for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sitespring_admin_all_services on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sitespring_public_read_active_services on public.services for select to anon using (is_active);
create policy sitespring_admin_all_settings on public.settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sitespring_admin_all_tasks on public.tasks for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.clients, public.projects, public.deliverables, public.invoices, public.payments, public.service_requests, public.services, public.settings, public.tasks, public.expenses to authenticated;
grant insert on public.service_requests to anon; grant select on public.services to anon;
-- seed: the live services rows are reproduced as sample rows so isolation tests see realistic data (3 rows; live has 16, shape only)
insert into public.services (name, category, price_from, price_note, sort_order) values ('Website Design','Website',499,'sample',1),('Logo Design','Brand',99,'sample',11),('Social Media Management','Marketing',199,'sample',15);
-- seed one row each in the CRM/finance tables, as the stand-in does, so the isolation expectations (exactly one row, untouched) are meaningful
insert into public.clients (full_name, email) values ('secret client', 'secret@client.test');
insert into public.invoices (client_id, amount, description) select id, 100, 'secret invoice' from public.clients where full_name='secret client';
insert into public.payments (amount, currency) values (100, 'USD');
