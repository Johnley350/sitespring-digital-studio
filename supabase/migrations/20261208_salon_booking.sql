-- SiteSpring: Lumen & Lace salon DEMO booking system.
-- STATUS: NOT APPLIED to production. Additive only; independent of the PayPal and CRM migrations.
-- Design: the public (anon) role can NOT read or write the appointments table. It can only call two
-- narrow functions: salon_available_slots (returns times only, no personal data) and
-- salon_request_appointment (validates, then inserts a PENDING request). Admin actions go through
-- admin-checked functions. Times are salon-local (America/New_York).

create table if not exists public.salon_services (
  id uuid primary key default gen_random_uuid(),
  category text not null, name text not null unique, price_text text not null,
  duration_min integer not null check (duration_min between 15 and 480),
  sort_order integer not null default 0, is_active boolean not null default true
);
create table if not exists public.salon_hours (
  dow integer primary key check (dow between 0 and 6),            -- 0 = Sunday
  open_time time not null, close_time time not null, check (close_time > open_time)
);
create table if not exists public.salon_appointments (
  id uuid primary key default gen_random_uuid(),
  ref_code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  service_id uuid not null references public.salon_services(id) on delete restrict,
  service_name text not null, price_text text not null, duration_min integer not null,
  appt_date date not null, start_time time not null,
  customer_name text not null check (length(btrim(customer_name)) between 2 and 100),
  customer_email text not null check (length(customer_email) <= 200 and customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$'),
  customer_phone text not null check (length(btrim(customer_phone)) between 7 and 30),
  notes text check (notes is null or length(notes) <= 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected','rescheduled','cancelled','completed')),
  orig_date date, orig_time time, admin_note text check (admin_note is null or length(admin_note) <= 500),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  status_changed_at timestamptz not null default now()
);
create index if not exists salon_appt_slot_idx on public.salon_appointments (appt_date, start_time)
  where status in ('pending','approved','rescheduled');
create index if not exists salon_appt_email_idx on public.salon_appointments (lower(customer_email)) where status = 'pending';

drop trigger if exists set_updated_at on public.salon_appointments;
create trigger set_updated_at before update on public.salon_appointments for each row execute function public.set_updated_at();

-- Row-level security: nobody but the admin can touch appointments directly; anon can only read ACTIVE services.
alter table public.salon_services enable row level security;
alter table public.salon_hours enable row level security;
alter table public.salon_appointments enable row level security;
drop policy if exists salon_services_public_read on public.salon_services;
create policy salon_services_public_read on public.salon_services for select to anon, authenticated using (is_active);
drop policy if exists salon_services_admin on public.salon_services;
create policy salon_services_admin on public.salon_services for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists salon_hours_admin on public.salon_hours;
create policy salon_hours_admin on public.salon_hours for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists salon_appt_admin_read on public.salon_appointments;
create policy salon_appt_admin_read on public.salon_appointments for select to authenticated using (public.is_admin());
drop policy if exists salon_appt_admin_delete on public.salon_appointments;
create policy salon_appt_admin_delete on public.salon_appointments for delete to authenticated using (public.is_admin());
revoke all on public.salon_services, public.salon_hours, public.salon_appointments from anon, authenticated;
grant select on public.salon_services to anon, authenticated;
grant insert, update, delete on public.salon_services to authenticated;
grant select, insert, update, delete on public.salon_hours to authenticated;
grant select, delete on public.salon_appointments to authenticated;   -- no direct insert/update: only via the functions below

-- Seed: the same 20 services shown on the demo page (a test keeps the two lists identical). Sample hours: Tue-Fri 9-7, Sat 8-4.
insert into public.salon_services (category, name, price_text, duration_min, sort_order) values
  ('Hair', 'Women''s cut & style', '$65', 60, 1),
  ('Hair', 'Short & men''s cut', '$40', 30, 2),
  ('Hair', 'Signature blowout', '$45', 45, 3),
  ('Hair', 'Special-occasion updo', '$85+', 90, 4),
  ('Color', 'Root touch-up', '$85', 90, 5),
  ('Color', 'Full color', '$130+', 120, 6),
  ('Color', 'Balayage', '$220+', 180, 7),
  ('Color', 'Shine gloss', '$55', 45, 8),
  ('Treatments', 'Keratin smoothing', '$250+', 180, 9),
  ('Treatments', 'Deep conditioning', '$35', 30, 10),
  ('Treatments', 'Scalp renewal', '$45', 45, 11),
  ('Nails', 'Classic manicure', '$30', 30, 12),
  ('Nails', 'Gel manicure', '$45', 45, 13),
  ('Nails', 'Spa pedicure', '$60', 60, 14),
  ('Brows & Lashes', 'Brow shaping', '$25', 30, 15),
  ('Brows & Lashes', 'Brow tint', '$20', 30, 16),
  ('Brows & Lashes', 'Lash lift', '$85', 60, 17),
  ('Bridal', 'Bridal trial', '$120', 90, 18),
  ('Bridal', 'Wedding-day hair', '$200+', 120, 19),
  ('Bridal', 'Bridal party styling', '$90', 60, 20)
on conflict (name) do nothing;
insert into public.salon_hours (dow, open_time, close_time) values
  (2,'09:00','19:00'),(3,'09:00','19:00'),(4,'09:00','19:00'),(5,'09:00','19:00'),(6,'08:00','16:00')
on conflict (dow) do nothing;

-- Open start times (30-minute grid) for a service on a date. Returns times only: no personal data.
-- Capacity: 2 appointments at the same time (2 stylists). Lead time: 60 minutes. Horizon: 60 days.
-- p_exclude (ignore this appointment when checking) is honored ONLY for the admin.
create or replace function public.salon_available_slots(p_date date, p_service text, p_exclude uuid default null)
returns setof time language plpgsql stable security definer set search_path to '' as $f$
declare svc public.salon_services%rowtype; h public.salon_hours%rowtype; nowl timestamp; ex uuid;
begin
  select * into svc from public.salon_services where name = p_service and is_active;
  if not found or p_date is null then return; end if;
  nowl := now() at time zone 'America/New_York';
  if p_date < nowl::date or p_date > nowl::date + 60 then return; end if;
  select * into h from public.salon_hours where dow = extract(dow from p_date)::int;
  if not found then return; end if;
  ex := case when public.is_admin() then p_exclude else null end;
  return query
    select g.ts::time from generate_series(p_date::timestamp + h.open_time,
                                           p_date::timestamp + h.close_time - make_interval(mins => svc.duration_min),
                                           interval '30 minutes') as g(ts)
    where g.ts > nowl + interval '60 minutes'
      and (select count(*) from public.salon_appointments a
           where a.status in ('pending','approved','rescheduled') and (ex is null or a.id <> ex)
             and (a.appt_date + a.start_time) < g.ts + make_interval(mins => svc.duration_min)
             and (a.appt_date + a.start_time) + make_interval(mins => a.duration_min) > g.ts) < 2
    order by 1;
end $f$;

-- Customer request. Creates a PENDING request only after server-side validation. Never confirms an appointment.
create or replace function public.salon_request_appointment(
  p_service text, p_date date, p_time time, p_name text, p_email text, p_phone text, p_notes text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare svc public.salon_services%rowtype; r public.salon_appointments%rowtype; digits text; em text;
begin
  if length(btrim(coalesce(p_name,''))) < 2 or length(p_name) > 100 then raise exception 'INVALID_NAME' using errcode='P0001'; end if;
  em := lower(btrim(coalesce(p_email,'')));
  if em !~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 200 then raise exception 'INVALID_EMAIL' using errcode='P0001'; end if;
  digits := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
  if length(digits) < 7 or length(digits) > 15 or length(btrim(p_phone)) > 30 then raise exception 'INVALID_PHONE' using errcode='P0001'; end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  select * into svc from public.salon_services where name = p_service and is_active;
  if not found then raise exception 'INVALID_SERVICE' using errcode='P0001'; end if;
  if p_date is null or p_time is null then raise exception 'INVALID_SLOT' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('salon_booking'));            -- serialize: no double-booking race
  if not exists (select 1 from public.salon_available_slots(p_date, p_service) s where s = p_time) then
    raise exception 'SLOT_UNAVAILABLE' using errcode='P0001';
  end if;
  if (select count(*) from public.salon_appointments where status = 'pending') >= 100 then raise exception 'BOOKING_BUSY' using errcode='P0001'; end if;
  if (select count(*) from public.salon_appointments where status = 'pending' and lower(customer_email) = em) >= 3 then raise exception 'TOO_MANY_REQUESTS' using errcode='P0001'; end if;
  insert into public.salon_appointments (service_id, service_name, price_text, duration_min, appt_date, start_time,
                                         customer_name, customer_email, customer_phone, notes)
  values (svc.id, svc.name, svc.price_text, svc.duration_min, p_date, p_time, btrim(p_name), em, btrim(p_phone), nullif(btrim(coalesce(p_notes,'')),''))
  returning * into r;
  return jsonb_build_object('ref_code', r.ref_code, 'status', r.status, 'service', r.service_name, 'price', r.price_text,
                            'date', r.appt_date, 'time', r.start_time, 'duration_min', r.duration_min);
end $f$;

-- Admin: change status (allowed moves only).
create or replace function public.salon_admin_set_status(p_id uuid, p_status text, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare r public.salon_appointments%rowtype;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into r from public.salon_appointments where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  if not ((r.status = 'pending' and p_status in ('approved','rejected','cancelled'))
       or (r.status in ('approved','rescheduled') and p_status in ('approved','completed','cancelled'))) then
    raise exception 'INVALID_TRANSITION' using errcode='P0001';
  end if;
  update public.salon_appointments set status = p_status, status_changed_at = now(),
         admin_note = coalesce(nullif(btrim(coalesce(p_note,'')),''), admin_note) where id = p_id returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status);
end $f$;

-- Admin: move to a new open time (checks availability, ignoring the appointment itself).
create or replace function public.salon_admin_reschedule(p_id uuid, p_date date, p_time time, p_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare r public.salon_appointments%rowtype;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into r from public.salon_appointments where id = p_id for update;
  if not found then raise exception 'NOT_FOUND' using errcode='P0002'; end if;
  if r.status not in ('pending','approved','rescheduled') then raise exception 'INVALID_TRANSITION' using errcode='P0001'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('salon_booking'));
  if not exists (select 1 from public.salon_available_slots(p_date, r.service_name, p_id) s where s = p_time) then
    raise exception 'SLOT_UNAVAILABLE' using errcode='P0001';
  end if;
  update public.salon_appointments set orig_date = coalesce(orig_date, appt_date), orig_time = coalesce(orig_time, start_time),
         appt_date = p_date, start_time = p_time, status = 'rescheduled', status_changed_at = now(),
         admin_note = coalesce(nullif(btrim(coalesce(p_note,'')),''), admin_note) where id = p_id returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status, 'date', r.appt_date, 'time', r.start_time);
end $f$;

revoke all on function public.salon_available_slots(date,text,uuid), public.salon_request_appointment(text,date,time,text,text,text,text),
  public.salon_admin_set_status(uuid,text,text), public.salon_admin_reschedule(uuid,date,time,text) from public, anon, authenticated;
grant execute on function public.salon_available_slots(date,text,uuid), public.salon_request_appointment(text,date,time,text,text,text,text) to anon, authenticated;
grant execute on function public.salon_admin_set_status(uuid,text,text), public.salon_admin_reschedule(uuid,date,time,text) to authenticated;
