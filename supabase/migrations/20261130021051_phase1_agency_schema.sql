-- Phase 1 (additive). Reuses the existing admin rule: app_metadata.role = 'admin'.
create or replace function public.is_admin() returns boolean
language sql stable set search_path = '' as
$$ select coalesce(((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin', false) $$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as
$$ begin new.updated_at = now(); return new; end $$;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- Fix security advisor warning: helper should not be callable through the API.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

-- New tables
create table public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  category text not null default 'Website',
  description text,
  price_from numeric(10,2) check (price_from is null or price_from >= 0),
  price_note text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create sequence public.invoice_number_seq;
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique default ('INV-' || lpad(nextval('public.invoice_number_seq')::text, 4, '0')),
  client_id uuid not null references public.clients(id) on delete restrict,
  project_id uuid references public.projects(id) on delete set null,
  description text,
  amount numeric(12,2) not null check (amount >= 0),
  status text not null default 'draft' check (status in ('draft','sent','paid','overdue','void')),
  issue_date date not null default current_date,
  due_date date,
  paid_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  description text not null,
  category text not null default 'Other',
  amount numeric(12,2) not null check (amount >= 0),
  expense_date date not null default current_date,
  vendor text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null,
  status text not null default 'todo' check (status in ('todo','doing','done')),
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Additive changes to existing tables (all currently empty)
alter table public.clients add column updated_at timestamptz not null default now();
alter table public.projects add column updated_at timestamptz not null default now();
alter table public.service_requests add column updated_at timestamptz not null default now();
alter table public.payments add column updated_at timestamptz not null default now();
alter table public.payments add column invoice_id uuid references public.invoices(id) on delete set null;

alter table public.service_requests
  add constraint service_requests_status_chk check (status in ('new','reviewing','quoted','accepted','declined','converted','spam')),
  add constraint service_requests_lengths_chk check (
    char_length(full_name) between 1 and 100 and char_length(email) between 5 and 150
    and position('@' in email) > 1 and char_length(coalesce(business_name,'')) <= 120
    and char_length(service_type) between 1 and 100 and char_length(coalesce(message,'')) <= 4000);
alter table public.projects
  add constraint projects_status_chk check (status in ('pending','active','review','completed','on_hold','cancelled')),
  add constraint projects_price_chk check (price is null or price >= 0);
alter table public.payments
  add constraint payments_status_chk check (payment_status in ('pending','paid','failed','refunded')),
  add constraint payments_amount_chk check (amount >= 0);

-- updated_at triggers
do $$ declare t text; begin
  foreach t in array array['clients','projects','service_requests','payments','services','invoices','expenses','tasks','settings'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
  end loop; end $$;

-- Indexes on foreign keys
create index on public.projects (client_id);
create index on public.payments (project_id);
create index on public.payments (invoice_id);
create index on public.deliverables (project_id);
create index on public.service_requests (client_id);
create index on public.service_requests (project_id);
create index on public.invoices (client_id);
create index on public.invoices (project_id);
create index on public.tasks (project_id);

-- Security: RLS on, anon locked out except reading active services
alter table public.services enable row level security;
alter table public.invoices enable row level security;
alter table public.expenses enable row level security;
alter table public.tasks enable row level security;
alter table public.settings enable row level security;
revoke all on public.services, public.invoices, public.expenses, public.tasks, public.settings from anon;
revoke all on sequence public.invoice_number_seq from anon;
grant select on public.services to anon;
grant usage on sequence public.invoice_number_seq to authenticated;

create policy sitespring_public_read_active_services on public.services for select to anon using (is_active);
do $$ declare t text; begin
  foreach t in array array['services','invoices','expenses','tasks','settings'] loop
    execute format('create policy sitespring_admin_all_%I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t, t);
  end loop; end $$;

-- Seed services from the current website (no invented prices)
insert into public.services (name, category, description, sort_order)
select * from (values
 ('Website Design','Website','Modern, responsive websites shaped around your services, customers, and goals.',1),
 ('Website Redesign','Website','Refresh an outdated site with clearer content, improved layout, and a better mobile experience.',2),
 ('Small Business Websites','Website','Professional online homepages for local businesses and independent professionals.',3),
 ('Logo Design','Brand','Custom logo concepts and agreed final files for a recognizable business identity.',4),
 ('Brand Identity','Brand','Coordinated colors, typography, and visual direction for a consistent brand look.',5),
 ('Marketing Graphics','Marketing','Social media designs, promotional graphics, flyers, and campaign visuals.',6),
 ('Landing Pages','Website','Focused pages that explain one offer clearly and guide visitors to one action.',7),
 ('Website Content Layout','Website','Organize business information into clear sections that visitors can scan and understand.',8),
 ('Mobile-Friendly Updates','Website','Improve navigation, spacing, readability, and layout across screen sizes.',9)
) v(name, category, description, sort_order)
where not exists (select 1 from public.services);