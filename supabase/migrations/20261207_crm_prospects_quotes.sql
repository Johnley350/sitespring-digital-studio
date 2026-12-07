-- SiteSpring CRM: outbound prospects (with follow-ups) and quotes.
-- STATUS: NOT APPLIED to production. Independent of the PayPal migration; either can be applied alone.
-- Additive only: two new tables, one sequence. No existing table, column, policy or row is changed.

create sequence if not exists public.quote_number_seq;

create table if not exists public.prospects (
  id             uuid primary key default gen_random_uuid(),
  business_name  text not null check (length(btrim(business_name)) > 0),
  contact_name   text,
  email          text,
  phone          text,
  website        text,
  city           text,
  state          text check (state is null or length(state) = 2),
  industry       text not null default 'salon',
  source         text,
  stage          text not null default 'new'
                 check (stage in ('new','contacted','replied','meeting','proposal','won','lost','not_a_fit')),
  last_contacted date,
  next_follow_up date,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists prospects_follow_up_idx on public.prospects (next_follow_up) where stage not in ('won','lost','not_a_fit');

create table if not exists public.quotes (
  id              uuid primary key default gen_random_uuid(),
  quote_number    text not null unique default ('Q-' || lpad(nextval('public.quote_number_seq')::text, 4, '0')),
  client_id       uuid references public.clients(id) on delete restrict,
  prospect_id     uuid references public.prospects(id) on delete restrict,
  title           text not null check (length(btrim(title)) > 0),
  amount          numeric(12,2) not null check (amount >= 0),
  deposit_percent integer not null default 25 check (deposit_percent between 0 and 100),
  status          text not null default 'draft' check (status in ('draft','sent','accepted','declined','expired')),
  valid_until     date,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint quotes_has_party check (client_id is not null or prospect_id is not null)
);
create index if not exists quotes_status_idx on public.quotes (status);

drop trigger if exists set_updated_at on public.prospects;
create trigger set_updated_at before update on public.prospects for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.quotes;
create trigger set_updated_at before update on public.quotes for each row execute function public.set_updated_at();

alter table public.prospects enable row level security;
alter table public.quotes enable row level security;
drop policy if exists sitespring_admin_all_prospects on public.prospects;
create policy sitespring_admin_all_prospects on public.prospects for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists sitespring_admin_all_quotes on public.quotes;
create policy sitespring_admin_all_quotes on public.quotes for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.prospects, public.quotes from anon, authenticated;
grant select, insert, update, delete on public.prospects, public.quotes to authenticated;
grant usage on sequence public.quote_number_seq to authenticated;
