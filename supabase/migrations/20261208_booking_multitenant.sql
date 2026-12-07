-- SiteSpring: multi-client BOOKING platform (Lumen & Lace demo = business #1).
-- STATUS: NOT APPLIED to production. Additive only: creates bk_* objects; touches NO existing table, policy or function.
-- Replaces the earlier single-tenant draft (never applied).
--
-- ISOLATION MODEL
--  * Every row carries business_id. Row Level Security limits every authenticated user to the businesses
--    they belong to (bk_members). The SiteSpring Founder (existing public.is_admin()) can access all businesses.
--  * Business owners/staff are ordinary Supabase users who are NOT given the admin role, so the existing
--    CRM / invoices / payments / PayPal tables (which require is_admin()) stay closed to them.
--  * The public (anon) role has NO table access. It can call only: bk_public_catalog, bk_available_slots,
--    bk_request_appointment, each scoped by business slug.
--  * Admin RPCs derive the business from the appointment row and re-check membership, so an id from
--    another business is treated as NOT_FOUND.
--  * Staff: manage appointments. Owner: also services, hours, settings. Founder: everything, and ONLY the Founder manages members
--    (add/remove/list), so no business owner can probe which emails have accounts.
--  * Audit: every status change / reschedule records WHO did it (status_changed_by = the signed-in user, taken from the login, never from input).

-- ---------- tables ----------
-- SAFETY: this file creates the OLDER (phase 1) versions of several functions. Running it after phase 2 would silently
-- put back a request function without consent and spam limits. So it refuses to run once phase 2 is installed.
begin;   -- the whole file is ONE transaction: if anything fails, nothing is left behind
do $$ begin
  -- PRE-FLIGHT: this migration needs what the existing CRM schema already provides. Refuse with a clear message instead of half-installing.
  if to_regprocedure('public.is_admin()') is null then raise exception 'PREREQUISITE MISSING: public.is_admin() (the existing CRM/admin schema must be installed first).'; end if;
  if to_regprocedure('public.set_updated_at()') is null then raise exception 'PREREQUISITE MISSING: public.set_updated_at() (the existing CRM/admin schema must be installed first).'; end if;
  if to_regclass('auth.users') is null then raise exception 'PREREQUISITE MISSING: auth.users (this must run on a Supabase project).'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') or not exists (select 1 from pg_roles where rolname = 'authenticated') then raise exception 'PREREQUISITE MISSING: Supabase roles anon/authenticated.'; end if;
  if to_regclass('public.bk_audit_log') is not null then
    raise exception 'Phase 2 (20261209) is already installed. Do not re-run phase 1: it would replace newer functions. Use the phase-2 rollback first if you really need to start over.';
  end if;
end $$;

create table if not exists public.bk_businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null check (length(btrim(name)) between 2 and 120),
  timezone text not null default 'America/New_York',
  status text not null default 'active' check (status in ('active','paused')),      -- Founder-controlled kill switch
  booking_enabled boolean not null default true,                                    -- owner-controlled
  slot_minutes integer not null default 30 check (slot_minutes in (15,30,60)),
  capacity integer not null default 1 check (capacity between 1 and 50),            -- concurrent appointments
  lead_minutes integer not null default 60 check (lead_minutes between 0 and 10080),
  horizon_days integer not null default 60 check (horizon_days between 1 and 365),
  max_pending_per_email integer not null default 3 check (max_pending_per_email between 1 and 20),
  max_pending_total integer not null default 100 check (max_pending_total between 1 and 1000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.bk_members (
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','staff')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);
create index if not exists bk_members_user_idx on public.bk_members (user_id);
create table if not exists public.bk_services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  category text not null check (length(btrim(category)) between 1 and 60),
  name text not null check (length(btrim(name)) between 1 and 120),
  price_text text not null check (length(price_text) <= 40),
  duration_min integer not null check (duration_min between 15 and 480),
  sort_order integer not null default 0, is_active boolean not null default true,
  unique (business_id, name), unique (id, business_id)
);
create table if not exists public.bk_hours (
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  dow integer not null check (dow between 0 and 6),                                 -- 0 = Sunday
  open_time time not null, close_time time not null, check (close_time > open_time),
  primary key (business_id, dow)
);
create table if not exists public.bk_appointments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  ref_code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  service_id uuid not null,
  service_name text not null, price_text text not null, duration_min integer not null,
  appt_date date not null, start_time time not null,
  customer_name text not null check (length(btrim(customer_name)) between 2 and 100),
  customer_email text not null check (length(customer_email) <= 200 and customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'),
  customer_phone text not null check (length(btrim(customer_phone)) between 7 and 30),
  notes text check (notes is null or length(notes) <= 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected','rescheduled','cancelled','completed')),
  orig_date date, orig_time time, admin_note text check (admin_note is null or length(admin_note) <= 500),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now(),
  status_changed_by uuid references auth.users(id) on delete set null,                     -- who last changed the status (NULL = customer request, or account since deleted)
  foreign key (service_id, business_id) references public.bk_services(id, business_id) on delete restrict  -- service must belong to the SAME business
);
create index if not exists bk_appt_slot_idx on public.bk_appointments (business_id, appt_date, start_time) where status in ('pending','approved','rescheduled');
create index if not exists bk_appt_pending_idx on public.bk_appointments (business_id, lower(customer_email)) where status = 'pending';

drop trigger if exists set_updated_at on public.bk_appointments;
create trigger set_updated_at before update on public.bk_appointments for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.bk_businesses;
create trigger set_updated_at before update on public.bk_businesses for each row execute function public.set_updated_at();

-- ---------- access helpers (security definer so policies can read bk_members without recursion) ----------
create or replace function public.bk_is_member(p_business uuid) returns boolean
language sql stable security definer set search_path to '' as $f$
  select coalesce(public.is_admin(), false) or exists (
    select 1 from public.bk_members m where m.business_id = p_business and m.user_id = (select auth.uid())) $f$;
create or replace function public.bk_is_owner(p_business uuid) returns boolean
language sql stable security definer set search_path to '' as $f$
  select coalesce(public.is_admin(), false) or exists (
    select 1 from public.bk_members m where m.business_id = p_business and m.user_id = (select auth.uid()) and m.role = 'owner') $f$;

-- Owners may edit settings but never identity/kill-switch columns (Founder only: admin login, or the database owner/service role); timezone must be real.
create or replace function public.bk_businesses_guard() returns trigger
language plpgsql set search_path to '' as $f$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'INVALID_TIMEZONE' using errcode = 'P0001'; end if;
  if tg_op = 'UPDATE' and not coalesce(public.is_admin(), false) and current_user not in ('postgres','service_role','supabase_admin')
     and (new.id <> old.id or new.slug <> old.slug or new.status <> old.status) then
    raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return new;
end $f$;
drop trigger if exists bk_businesses_guard on public.bk_businesses;
create trigger bk_businesses_guard before insert or update on public.bk_businesses for each row execute function public.bk_businesses_guard();

-- ---------- row level security ----------
alter table public.bk_businesses enable row level security;
alter table public.bk_members enable row level security;
alter table public.bk_services enable row level security;
alter table public.bk_hours enable row level security;
alter table public.bk_appointments enable row level security;

drop policy if exists bk_biz_select on public.bk_businesses;
create policy bk_biz_select on public.bk_businesses for select to authenticated using (public.bk_is_member(id));
drop policy if exists bk_biz_insert on public.bk_businesses;
create policy bk_biz_insert on public.bk_businesses for insert to authenticated with check (coalesce(public.is_admin(), false));
drop policy if exists bk_biz_update on public.bk_businesses;
create policy bk_biz_update on public.bk_businesses for update to authenticated using (public.bk_is_owner(id)) with check (public.bk_is_owner(id));
drop policy if exists bk_biz_delete on public.bk_businesses;
create policy bk_biz_delete on public.bk_businesses for delete to authenticated using (coalesce(public.is_admin(), false));

drop policy if exists bk_mem_select on public.bk_members;
create policy bk_mem_select on public.bk_members for select to authenticated
  using (user_id = (select auth.uid()) or public.bk_is_owner(business_id));      -- writes only through bk_add_member / bk_remove_member

drop policy if exists bk_svc_select on public.bk_services;
create policy bk_svc_select on public.bk_services for select to authenticated using (public.bk_is_member(business_id));
drop policy if exists bk_svc_insert on public.bk_services;
create policy bk_svc_insert on public.bk_services for insert to authenticated with check (public.bk_is_owner(business_id));
drop policy if exists bk_svc_update on public.bk_services;
create policy bk_svc_update on public.bk_services for update to authenticated using (public.bk_is_owner(business_id)) with check (public.bk_is_owner(business_id));
drop policy if exists bk_svc_delete on public.bk_services;
create policy bk_svc_delete on public.bk_services for delete to authenticated using (public.bk_is_owner(business_id));

drop policy if exists bk_hrs_select on public.bk_hours;
create policy bk_hrs_select on public.bk_hours for select to authenticated using (public.bk_is_member(business_id));
drop policy if exists bk_hrs_insert on public.bk_hours;
create policy bk_hrs_insert on public.bk_hours for insert to authenticated with check (public.bk_is_owner(business_id));
drop policy if exists bk_hrs_update on public.bk_hours;
create policy bk_hrs_update on public.bk_hours for update to authenticated using (public.bk_is_owner(business_id)) with check (public.bk_is_owner(business_id));
drop policy if exists bk_hrs_delete on public.bk_hours;
create policy bk_hrs_delete on public.bk_hours for delete to authenticated using (public.bk_is_owner(business_id));

drop policy if exists bk_apt_select on public.bk_appointments;
create policy bk_apt_select on public.bk_appointments for select to authenticated using (public.bk_is_member(business_id));
drop policy if exists bk_apt_delete on public.bk_appointments;
create policy bk_apt_delete on public.bk_appointments for delete to authenticated using (public.bk_is_owner(business_id));  -- retention/privacy cleanup

revoke all on public.bk_businesses, public.bk_members, public.bk_services, public.bk_hours, public.bk_appointments from anon, authenticated, public;
grant select on public.bk_businesses, public.bk_members, public.bk_services, public.bk_hours, public.bk_appointments to authenticated;
grant insert, update, delete on public.bk_businesses to authenticated;                 -- RLS + guard trigger decide
grant insert, update, delete on public.bk_services, public.bk_hours to authenticated;  -- RLS: owner/Founder of that business only
grant delete on public.bk_appointments to authenticated;                               -- no direct insert/update: only via the functions below

-- ---------- internal slot engine (not callable by clients) ----------
create or replace function public.bk__slots(p_business uuid, p_date date, p_service uuid, p_exclude uuid)
returns setof time language plpgsql stable security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype; svc public.bk_services%rowtype; h public.bk_hours%rowtype; nowl timestamp;
begin
  select * into b from public.bk_businesses where id = p_business;
  if not found or p_date is null then return; end if;
  select * into svc from public.bk_services where id = p_service and business_id = b.id and is_active;
  if not found then return; end if;
  nowl := now() at time zone b.timezone;
  if p_date < nowl::date or p_date > nowl::date + b.horizon_days then return; end if;
  select * into h from public.bk_hours where business_id = b.id and dow = extract(dow from p_date)::int;
  if not found then return; end if;
  return query
    select g.ts::time from generate_series(p_date::timestamp + h.open_time,
                                           p_date::timestamp + h.close_time - make_interval(mins => svc.duration_min),
                                           make_interval(mins => b.slot_minutes)) as g(ts)
    where g.ts > nowl + make_interval(mins => b.lead_minutes)
      and (select count(*) from public.bk_appointments a
           where a.business_id = b.id and a.status in ('pending','approved','rescheduled') and (p_exclude is null or a.id <> p_exclude)
             and (a.appt_date + a.start_time) < g.ts + make_interval(mins => svc.duration_min)
             and (a.appt_date + a.start_time) + make_interval(mins => a.duration_min) > g.ts) < b.capacity
    order by 1;
end $f$;

-- ---------- public API (anon + authenticated), always scoped by business slug ----------
create or replace function public.bk_public_catalog(p_business text) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype;
begin
  select * into b from public.bk_businesses where slug = p_business;
  if not found or b.status <> 'active' then return null; end if;
  return jsonb_build_object(
    'business', jsonb_build_object('slug', b.slug, 'name', b.name, 'timezone', b.timezone, 'enabled', b.booking_enabled,
                                   'horizon_days', b.horizon_days, 'slot_minutes', b.slot_minutes),
    'services', case when not b.booking_enabled then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('category', s.category, 'name', s.name, 'price', s.price_text, 'duration_min', s.duration_min)
                         order by s.sort_order, s.name) from public.bk_services s where s.business_id = b.id and s.is_active), '[]'::jsonb) end,
    'hours', case when not b.booking_enabled then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('dow', h.dow, 'open', h.open_time, 'close', h.close_time) order by h.dow)
        from public.bk_hours h where h.business_id = b.id), '[]'::jsonb) end);
end $f$;

-- p_exclude (ignore this appointment while looking) is honored only for members of THAT business / Founder.
create or replace function public.bk_available_slots(p_business text, p_date date, p_service text, p_exclude uuid default null)
returns setof time language plpgsql stable security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype; sid uuid; ex uuid;
begin
  select * into b from public.bk_businesses where slug = p_business;
  if not found then return; end if;
  if not ((b.status = 'active' and b.booking_enabled) or public.bk_is_member(b.id)) then return; end if;
  select id into sid from public.bk_services where business_id = b.id and name = p_service and is_active;
  if sid is null then return; end if;
  ex := case when public.bk_is_member(b.id) then p_exclude else null end;
  return query select * from public.bk__slots(b.id, p_date, sid, ex);
end $f$;

create or replace function public.bk_request_appointment(
  p_business text, p_service text, p_date date, p_time time, p_name text, p_email text, p_phone text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype; svc public.bk_services%rowtype; r public.bk_appointments%rowtype; digits text; em text;
begin
  if length(btrim(coalesce(p_name,''))) < 2 or length(p_name) > 100 then raise exception 'INVALID_NAME' using errcode='P0001'; end if;
  em := lower(btrim(coalesce(p_email,'')));
  if em !~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 200 then raise exception 'INVALID_EMAIL' using errcode='P0001'; end if;
  digits := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
  if length(digits) < 7 or length(digits) > 15 or length(btrim(p_phone)) > 30 then raise exception 'INVALID_PHONE' using errcode='P0001'; end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  select * into b from public.bk_businesses where slug = p_business and status = 'active' and booking_enabled;
  if not found then raise exception 'BOOKING_CLOSED' using errcode='P0001'; end if;
  select * into svc from public.bk_services where business_id = b.id and name = p_service and is_active;
  if not found then raise exception 'INVALID_SERVICE' using errcode='P0001'; end if;
  if p_date is null or p_time is null then raise exception 'INVALID_SLOT' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('bk:' || b.id::text));                       -- per-business: no double-booking race
  if not exists (select 1 from public.bk__slots(b.id, p_date, svc.id, null) s where s = p_time) then
    raise exception 'SLOT_UNAVAILABLE' using errcode='P0001'; end if;
  if (select count(*) from public.bk_appointments where business_id = b.id and status = 'pending') >= b.max_pending_total then
    raise exception 'BOOKING_BUSY' using errcode='P0001'; end if;
  if (select count(*) from public.bk_appointments where business_id = b.id and status = 'pending' and lower(customer_email) = em) >= b.max_pending_per_email then
    raise exception 'TOO_MANY_REQUESTS' using errcode='P0001'; end if;
  insert into public.bk_appointments (business_id, service_id, service_name, price_text, duration_min, appt_date, start_time,
                                      customer_name, customer_email, customer_phone, notes)
  values (b.id, svc.id, svc.name, svc.price_text, svc.duration_min, p_date, p_time, btrim(p_name), em, btrim(p_phone), nullif(btrim(coalesce(p_notes,'')),''))
  returning * into r;
  return jsonb_build_object('ref_code', r.ref_code, 'status', r.status, 'business', b.name, 'service', r.service_name, 'price', r.price_text,
                            'date', r.appt_date, 'time', r.start_time, 'duration_min', r.duration_min);
end $f$;

-- ---------- member/owner/Founder API: business derived from the appointment row, membership re-checked ----------
create or replace function public.bk_admin_set_status(p_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare r public.bk_appointments%rowtype; biz uuid;
begin
  if (select auth.uid()) is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select business_id into biz from public.bk_appointments where id = p_id;
  if biz is null or not public.bk_is_member(biz) then raise exception 'NOT_FOUND' using errcode='P0002'; end if;   -- other business = not found
  select * into r from public.bk_appointments where id = p_id for update;
  if p_note is not null and length(p_note) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  if not ((r.status = 'pending' and p_status in ('approved','rejected','cancelled'))
       or (r.status in ('approved','rescheduled') and p_status in ('approved','completed','cancelled'))) then
    raise exception 'INVALID_TRANSITION' using errcode='P0001'; end if;
  update public.bk_appointments set status = p_status, status_changed_at = now(), status_changed_by = (select auth.uid()),
         admin_note = coalesce(nullif(btrim(coalesce(p_note,'')),''), admin_note) where id = p_id returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status);
end $f$;

create or replace function public.bk_admin_reschedule(p_id uuid, p_date date, p_time time, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare r public.bk_appointments%rowtype; biz uuid;
begin
  if (select auth.uid()) is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select business_id into biz from public.bk_appointments where id = p_id;
  if biz is null or not public.bk_is_member(biz) then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtext('bk:' || biz::text));
  select * into r from public.bk_appointments where id = p_id for update;
  if r.status not in ('pending','approved','rescheduled') then raise exception 'INVALID_TRANSITION' using errcode='P0001'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  if not exists (select 1 from public.bk__slots(r.business_id, p_date, r.service_id, p_id) s where s = p_time) then
    raise exception 'SLOT_UNAVAILABLE' using errcode='P0001'; end if;
  update public.bk_appointments set orig_date = coalesce(orig_date, appt_date), orig_time = coalesce(orig_time, start_time),
         appt_date = p_date, start_time = p_time, status = 'rescheduled', status_changed_at = now(), status_changed_by = (select auth.uid()),
         admin_note = coalesce(nullif(btrim(coalesce(p_note,'')),''), admin_note) where id = p_id returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status, 'date', r.appt_date, 'time', r.start_time);
end $f$;

-- Members: FOUNDER ONLY. The user must already exist in Supabase Auth (created by the Founder). No invitations/emails are sent from here.
-- Business owners get the same 'FORBIDDEN' answer for every email, so these functions cannot be used to discover who has an account.
create or replace function public.bk_add_member(p_business uuid, p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare uid uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_role not in ('owner','staff') then raise exception 'INVALID_ROLE' using errcode='P0001'; end if;
  if not exists (select 1 from public.bk_businesses where id = p_business) then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
  select id into uid from auth.users where lower(email) = lower(btrim(coalesce(p_email,''))) limit 1;
  if uid is null then raise exception 'USER_NOT_FOUND' using errcode='P0002'; end if;
  insert into public.bk_members (business_id, user_id, role) values (p_business, uid, p_role)
    on conflict (business_id, user_id) do update set role = excluded.role;
  return jsonb_build_object('business_id', p_business, 'user_id', uid, 'role', p_role);
end $f$;

create or replace function public.bk_remove_member(p_business uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path to '' as $f$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  delete from public.bk_members where business_id = p_business and user_id = p_user;
  return jsonb_build_object('removed', true);
end $f$;

create or replace function public.bk_list_members(p_business uuid) returns table (user_id uuid, email text, role text)
language plpgsql stable security definer set search_path to '' as $f$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  return query select m.user_id, u.email::text, m.role from public.bk_members m join auth.users u on u.id = m.user_id
               where m.business_id = p_business order by m.role, u.email;
end $f$;

-- ---------- function privileges ----------
revoke all on function public.bk_is_member(uuid), public.bk_is_owner(uuid), public.bk_businesses_guard(),
  public.bk__slots(uuid,date,uuid,uuid), public.bk_public_catalog(text), public.bk_available_slots(text,date,text,uuid),
  public.bk_request_appointment(text,text,date,time,text,text,text,text), public.bk_admin_set_status(uuid,text,text),
  public.bk_admin_reschedule(uuid,date,time,text), public.bk_add_member(uuid,text,text), public.bk_remove_member(uuid,uuid),
  public.bk_list_members(uuid) from public, anon, authenticated;
grant execute on function public.bk_is_member(uuid), public.bk_is_owner(uuid) to authenticated;     -- used by RLS policies
grant execute on function public.bk_public_catalog(text), public.bk_available_slots(text,date,text,uuid),
  public.bk_request_appointment(text,text,date,time,text,text,text,text) to anon, authenticated;
grant execute on function public.bk_admin_set_status(uuid,text,text), public.bk_admin_reschedule(uuid,date,time,text),
  public.bk_add_member(uuid,text,text), public.bk_remove_member(uuid,uuid), public.bk_list_members(uuid) to authenticated;

-- ---------- Business #1: Lumen & Lace (fictional demo client) ----------
-- CLOSED to public booking (Founder decision: internal demo). It is closed here as well as by the privacy-link rule in
-- 20261209, so applying this migration alone can never open the demo to the public.
insert into public.bk_businesses (slug, name, timezone, capacity, slot_minutes, lead_minutes, horizon_days, booking_enabled)
values ('lumen-lace', 'Lumen & Lace Salon (demo)', 'America/New_York', 2, 30, 60, 60, false) on conflict (slug) do nothing;
insert into public.bk_services (business_id, category, name, price_text, duration_min, sort_order)
select b.id, v.category, v.name, v.price_text, v.duration_min, v.sort_order from public.bk_businesses b, (values
  ('Hair', 'Women''s cut & style', '$65', 60, 1), ('Hair', 'Short & men''s cut', '$40', 30, 2),
  ('Hair', 'Signature blowout', '$45', 45, 3), ('Hair', 'Special-occasion updo', '$85+', 90, 4),
  ('Color', 'Root touch-up', '$85', 90, 5), ('Color', 'Full color', '$130+', 120, 6),
  ('Color', 'Balayage', '$220+', 180, 7), ('Color', 'Shine gloss', '$55', 45, 8),
  ('Treatments', 'Keratin smoothing', '$250+', 180, 9), ('Treatments', 'Deep conditioning', '$35', 30, 10),
  ('Treatments', 'Scalp renewal', '$45', 45, 11),
  ('Nails', 'Classic manicure', '$30', 30, 12), ('Nails', 'Gel manicure', '$45', 45, 13), ('Nails', 'Spa pedicure', '$60', 60, 14),
  ('Brows & Lashes', 'Brow shaping', '$25', 30, 15), ('Brows & Lashes', 'Brow tint', '$20', 30, 16), ('Brows & Lashes', 'Lash lift', '$85', 60, 17),
  ('Bridal', 'Bridal trial', '$120', 90, 18), ('Bridal', 'Wedding-day hair', '$200+', 120, 19), ('Bridal', 'Bridal party styling', '$90', 60, 20)
) as v(category, name, price_text, duration_min, sort_order) where b.slug = 'lumen-lace'
on conflict (business_id, name) do nothing;
insert into public.bk_hours (business_id, dow, open_time, close_time)
select b.id, v.dow, v.o::time, v.c::time from public.bk_businesses b, (values (2,'09:00','19:00'),(3,'09:00','19:00'),(4,'09:00','19:00'),(5,'09:00','19:00'),(6,'08:00','16:00')) as v(dow,o,c)
where b.slug = 'lumen-lace' on conflict (business_id, dow) do nothing;
commit;
