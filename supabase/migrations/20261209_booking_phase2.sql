-- SiteSpring booking platform, PHASE 2 (sellable product): audit log, spam/abuse protection, consent + privacy tooling,
-- email outbox, staff invitations, Founder one-call onboarding.
-- STATUS: NOT APPLIED to production. Apply ONLY AFTER 20261208_booking_multitenant.sql, and only with the Founder's approval.
-- Additive: creates bk_* objects and adds columns to bk_* tables. Touches NO CRM / invoice / payment / PayPal object.
-- It REPLACES two functions from phase 1 (bk_request_appointment gets two extra optional parameters; bk_public_catalog returns more fields).
--
-- WHAT THIS ADDS
--  * bk_audit_log     append-only history of who changed what (services, prices, hours, settings, staff, appointment status). No PII.
--  * bk_throttle      hashed, hour-bucketed counters for per-visitor and per-business request limits. Raw IP addresses are never stored.
--  * bk_outbox        queued emails. NOTHING is sent from the database. A separate sender (Edge Function, see docs) reads this queue,
--                     and only after the Founder configures an email provider. Off by default per business (notifications_enabled=false).
--  * bk_invites       one-time staff/owner invitation codes (stored hashed). No account enumeration: codes, not emails.
--  * Consent          appointments record that the customer accepted the business's privacy notice (time + version).
--  * Privacy tools    bk_erase_customer / bk_anonymize_old (owner or Founder) erase personal data from finished appointments.
--  * Onboarding       bk_admin_create_business (Founder): business + hours + services + owner invitation in one call.

-- ---------- new columns on phase-1 tables ----------
begin;   -- the whole file is ONE transaction: if anything fails, nothing is left behind
do $$ begin
  if to_regclass('public.bk_businesses') is null or to_regclass('public.bk_appointments') is null or to_regprocedure('public.bk_is_owner(uuid)') is null then
    raise exception 'PREREQUISITE MISSING: apply 20261208_booking_multitenant.sql first.';
  end if;
end $$;
alter table public.bk_businesses
  add column if not exists notify_email text check (notify_email is null or (length(notify_email) <= 200 and notify_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$')),
  add column if not exists notifications_enabled boolean not null default false,
  add column if not exists privacy_url text check (privacy_url is null or (privacy_url ~ '^https://[^\s]{4,200}$' and length(privacy_url) <= 300)),
  add column if not exists terms_url text check (terms_url is null or (terms_url ~ '^https://[^\s]{4,200}$' and length(terms_url) <= 300)),
  add column if not exists require_consent boolean not null default true,
  add column if not exists notice_version text not null default '1' check (length(notice_version) between 1 and 20),
  add column if not exists max_requests_per_hour integer not null default 60 check (max_requests_per_hour between 1 and 1000),
  add column if not exists max_requests_per_ip_hour integer not null default 6 check (max_requests_per_ip_hour between 1 and 100);
alter table public.bk_appointments
  add column if not exists consent_at timestamptz,
  add column if not exists consent_version text;
alter table public.bk_members add column if not exists label text check (label is null or length(btrim(label)) between 1 and 60);

-- ---------- audit log ----------
create table if not exists public.bk_audit_log (
  id bigint generated always as identity primary key,
  business_id uuid not null,                                   -- deliberately NO foreign key: history survives a deleted business (Founder-visible only)
  actor uuid,                                                  -- auth user who did it; NULL = customer, system, or SQL editor
  action text not null, entity text not null, entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists bk_audit_biz_idx on public.bk_audit_log (business_id, created_at desc);
alter table public.bk_audit_log enable row level security;
drop policy if exists bk_audit_select on public.bk_audit_log;
create policy bk_audit_select on public.bk_audit_log for select to authenticated using (public.bk_is_owner(business_id));

create or replace function public.bk__diff(o jsonb, n jsonb) returns jsonb
language sql immutable set search_path to '' as $f$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('from', o -> k, 'to', n -> k)), '{}'::jsonb)
  from (select key as k from jsonb_object_keys(n) as key) ks where k not in ('updated_at','created_at') and (o -> k) is distinct from (n -> k) $f$;

create or replace function public.bk__audit_trg() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end; n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
        r jsonb := coalesce(n, o); biz uuid; act text; eid text; d jsonb; verb text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
begin
  if tg_table_name = 'bk_businesses' then
    biz := (r ->> 'id')::uuid; eid := r ->> 'id'; act := 'business.' || verb;
    d := case tg_op when 'UPDATE' then public.bk__diff(o, n) else jsonb_build_object('slug', r ->> 'slug', 'name', r ->> 'name') end;
    if tg_op = 'UPDATE' and d = '{}'::jsonb then return null; end if;
  elsif tg_table_name = 'bk_services' then
    biz := (r ->> 'business_id')::uuid; eid := r ->> 'id'; act := 'service.' || verb;
    d := case tg_op when 'UPDATE' then public.bk__diff(o, n) else jsonb_build_object('name', r ->> 'name', 'price', r ->> 'price_text', 'duration_min', r -> 'duration_min') end;
    if tg_op = 'UPDATE' and d = '{}'::jsonb then return null; end if;
  elsif tg_table_name = 'bk_hours' then
    biz := (r ->> 'business_id')::uuid; eid := r ->> 'dow'; act := 'hours.' || verb;
    d := jsonb_build_object('dow', r -> 'dow', 'open', r ->> 'open_time', 'close', r ->> 'close_time');
    if tg_op = 'UPDATE' then d := public.bk__diff(o, n); if d = '{}'::jsonb then return null; end if; d := d || jsonb_build_object('dow', r -> 'dow'); end if;
  elsif tg_table_name = 'bk_members' then
    biz := (r ->> 'business_id')::uuid; eid := r ->> 'user_id'; act := 'member.' || case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'removed' end;
    d := jsonb_build_object('user_id', r -> 'user_id', 'role', r -> 'role', 'label', r -> 'label');
  elsif tg_table_name = 'bk_appointments' then            -- never log customer name, email, phone or notes
    biz := (r ->> 'business_id')::uuid; eid := r ->> 'ref_code';
    if tg_op = 'INSERT' then act := 'appointment.requested'; d := jsonb_build_object('ref', eid, 'service', r ->> 'service_name');
    elsif tg_op = 'DELETE' then act := 'appointment.deleted'; d := jsonb_build_object('ref', eid);
    else
      if (o ->> 'status') is not distinct from (n ->> 'status') and (o ->> 'appt_date') is not distinct from (n ->> 'appt_date')
         and (o ->> 'start_time') is not distinct from (n ->> 'start_time') then return null; end if;
      act := 'appointment.' || (n ->> 'status');
      d := jsonb_build_object('ref', eid, 'from_status', o ->> 'status', 'date', n ->> 'appt_date', 'time', n ->> 'start_time');
    end if;
  else return null; end if;
  insert into public.bk_audit_log (business_id, actor, action, entity, entity_id, detail)
  values (biz, (select auth.uid()), act, replace(tg_table_name, 'bk_', ''), eid, coalesce(d, '{}'::jsonb));
  return null;
end $f$;
do $$ declare t text; begin
  foreach t in array array['bk_businesses','bk_services','bk_hours','bk_members','bk_appointments'] loop
    execute format('drop trigger if exists bk_audit on public.%I', t);
    execute format('create trigger bk_audit after insert or update or delete on public.%I for each row execute function public.bk__audit_trg()', t);
  end loop; end $$;

-- ---------- abuse throttle (hashed buckets, hourly windows) ----------
create table if not exists public.bk_throttle (
  bucket text not null, window_start timestamptz not null, n integer not null default 0,
  primary key (bucket, window_start));
alter table public.bk_throttle enable row level security;           -- no policies: nobody but the functions below

-- true = allowed. The counter is saved only if the caller's transaction commits.
create or replace function public.bk__hit(p_bucket text, p_limit integer) returns boolean
language plpgsql security definer set search_path to '' as $f$
declare c integer;
begin
  insert into public.bk_throttle as t (bucket, window_start, n) values (p_bucket, date_trunc('hour', now()), 1)
  on conflict (bucket, window_start) do update set n = t.n + 1 returning n into c;
  return c <= p_limit;
end $f$;

-- Best-effort visitor key. Raw IPs are never stored: a business-scoped SHA-256 of the address is used for one hour-bucket.
-- Returns null when the platform sends no address header (direct database use, SQL editor). Callers must FAIL CLOSED on null:
-- a request with no client address is refused, never allowed through without the per-visitor limit.
create or replace function public.bk__visitor_key(p_business uuid) returns text
language plpgsql stable security definer set search_path to '' as $f$
declare h json; ip text;
begin
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  if h is null then return null; end if;
  ip := coalesce(nullif(btrim(h ->> 'cf-connecting-ip'), ''), nullif(btrim(h ->> 'x-real-ip'), ''), nullif(btrim(split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1)), ''));
  if ip is null then return null; end if;
  return 'ip:' || p_business::text || ':' || encode(sha256(convert_to(p_business::text || '|' || ip, 'utf8')), 'hex');
end $f$;

-- ---------- email outbox (queue only; the database never sends email) ----------
create table if not exists public.bk_outbox (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  appointment_id uuid references public.bk_appointments(id) on delete set null,
  kind text not null, to_email text not null, subject text not null, body text not null,
  created_at timestamptz not null default now(),
  attempts integer not null default 0, locked_until timestamptz, sent_at timestamptz, last_error text);
create index if not exists bk_outbox_pending_idx on public.bk_outbox (created_at) where sent_at is null;
alter table public.bk_outbox enable row level security;
drop policy if exists bk_outbox_select on public.bk_outbox;
create policy bk_outbox_select on public.bk_outbox for select to authenticated using (public.bk_is_owner(business_id));

create or replace function public.bk__clean1(t text) returns text language sql immutable set search_path to '' as $f$
  select btrim(regexp_replace(coalesce(t, ''), '[\r\n\t]+', ' ', 'g')) $f$;

create or replace function public.bk__notify_trg() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype; whenx text; head text; foot text; kind text; subj text; msg text;
begin
  select * into b from public.bk_businesses where id = new.business_id;
  if not found or not b.notifications_enabled then return null; end if;
  whenx := to_char(new.appt_date, 'FMDay, FMMonth FMDD, YYYY') || ' at ' || to_char(new.start_time, 'FMHH12:MI AM') || ' (' || b.timezone || ')';
  head := 'Hello ' || public.bk__clean1(new.customer_name) || E',\n\n';
  foot := E'\n\nReference: ' || new.ref_code || E'\nService: ' || public.bk__clean1(new.service_name) || E'\nWhen: ' || whenx
          || E'\n\nIf you did not make this request, you can ignore this email.\n' || public.bk__clean1(b.name);
  if tg_op = 'INSERT' then
    insert into public.bk_outbox (business_id, appointment_id, kind, to_email, subject, body) values
      (b.id, new.id, 'customer_received', new.customer_email, public.bk__clean1(b.name) || ': we received your appointment request',
       head || 'We received your appointment request. It is NOT confirmed yet: ' || public.bk__clean1(b.name) || ' reviews each request and you will get another email when they respond.' || foot);
    if b.notify_email is not null then
      insert into public.bk_outbox (business_id, appointment_id, kind, to_email, subject, body) values
        (b.id, new.id, 'owner_new_request', b.notify_email, 'New appointment request ' || new.ref_code,
         E'A customer requested an appointment.\n\nCustomer: ' || public.bk__clean1(new.customer_name) || E'\nPhone: ' || public.bk__clean1(new.customer_phone)
         || E'\nEmail: ' || new.customer_email || E'\nService: ' || public.bk__clean1(new.service_name) || E'\nWhen: ' || whenx
         || E'\nReference: ' || new.ref_code || E'\n\nSign in to your SiteSpring business portal to approve, reject or reschedule it.');
    end if;
  elsif new.status is distinct from old.status and new.status in ('approved','rejected','cancelled','rescheduled') then
    kind := 'customer_' || new.status;
    subj := public.bk__clean1(b.name) || ': ' || case new.status when 'approved' then 'your appointment is confirmed' when 'rejected' then 'we could not accept your request'
                                                    when 'cancelled' then 'your appointment was cancelled' else 'your appointment was rescheduled' end;
    msg := case new.status
      when 'approved' then 'Good news: your appointment is confirmed.'
      when 'rejected' then 'Unfortunately we could not accept this request. Please contact us or choose another time.'
      when 'cancelled' then 'Your appointment has been cancelled. Please contact us if you would like to rebook.'
      else 'Your appointment was moved to a new time (shown below).' end;
    insert into public.bk_outbox (business_id, appointment_id, kind, to_email, subject, body) values (b.id, new.id, kind, new.customer_email, subj, head || msg || foot);
  end if;
  return null;
end $f$;
drop trigger if exists bk_notify_ins on public.bk_appointments;
create trigger bk_notify_ins after insert on public.bk_appointments for each row execute function public.bk__notify_trg();
drop trigger if exists bk_notify_upd on public.bk_appointments;
create trigger bk_notify_upd after update of status on public.bk_appointments for each row execute function public.bk__notify_trg();

-- Sender interface: service role only. Claims rows safely so two sender runs never double-send.
create or replace function public.bk_outbox_claim(p_limit integer default 20) returns setof public.bk_outbox
language sql security definer set search_path to '' as $f$
  update public.bk_outbox o set attempts = o.attempts + 1, locked_until = now() + interval '5 minutes'
  where o.id in (select id from public.bk_outbox where sent_at is null and attempts < 5 and (locked_until is null or locked_until < now())
                 order by created_at limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked)
  returning o.* $f$;
-- Dry-run support: look at the queue WITHOUT consuming attempts or locking (claim would burn one attempt per look,
-- so five dry runs would have made every queued message permanently unsendable).
create or replace function public.bk_outbox_peek(p_limit integer default 20) returns setof public.bk_outbox
language sql stable security definer set search_path to '' as $f$
  select o.* from public.bk_outbox o where o.sent_at is null and o.attempts < 5 and (o.locked_until is null or o.locked_until < now())
  order by o.created_at limit greatest(1, least(coalesce(p_limit, 20), 100)) $f$;
create or replace function public.bk_outbox_mark(p_id uuid, p_ok boolean, p_error text default null) returns void
language sql security definer set search_path to '' as $f$
  update public.bk_outbox set sent_at = case when p_ok then now() end, locked_until = null, last_error = case when p_ok then null else left(coalesce(p_error, 'error'), 300) end where id = p_id $f$;

-- ---------- invitations (staff / owner) ----------
create table if not exists public.bk_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.bk_businesses(id) on delete cascade,
  role text not null check (role in ('owner','staff')),
  code_hash text not null unique, label text check (label is null or length(btrim(label)) between 1 and 60),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(), expires_at timestamptz not null,
  used_at timestamptz, used_by uuid references auth.users(id) on delete set null);
alter table public.bk_invites enable row level security;
drop policy if exists bk_inv_select on public.bk_invites;
create policy bk_inv_select on public.bk_invites for select to authenticated using (public.bk_is_owner(business_id));
drop policy if exists bk_inv_delete on public.bk_invites;
create policy bk_inv_delete on public.bk_invites for delete to authenticated using (public.bk_is_owner(business_id) and used_at is null);

create or replace function public.bk__make_invite(p_business uuid, p_role text, p_label text, p_days integer) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare raw text; exp timestamptz := now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 30)));
begin
  raw := upper(substr(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 1, 20));
  insert into public.bk_invites (business_id, role, code_hash, label, created_by, expires_at)
  values (p_business, p_role, encode(sha256(convert_to(raw, 'utf8')), 'hex'), nullif(btrim(coalesce(p_label, '')), ''), (select auth.uid()), exp);
  return jsonb_build_object('code', substr(raw,1,5) || '-' || substr(raw,6,5) || '-' || substr(raw,11,5) || '-' || substr(raw,16,5), 'role', p_role, 'expires_at', exp);
end $f$;

-- Owners may invite STAFF to their own business; the Founder may invite owners or staff anywhere.
create or replace function public.bk_create_invite(p_business uuid, p_role text default 'staff', p_label text default null, p_days integer default 7) returns jsonb
language plpgsql security definer set search_path to '' as $f$
begin
  if (select auth.uid()) is null or not public.bk_is_owner(p_business) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_role not in ('owner','staff') then raise exception 'INVALID_ROLE' using errcode = 'P0001'; end if;
  if p_role = 'owner' and not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_label is not null and length(btrim(p_label)) > 60 then raise exception 'INVALID_LABEL' using errcode = 'P0001'; end if;
  if (select count(*) from public.bk_invites where business_id = p_business and used_at is null and expires_at > now()) >= 20 then
    raise exception 'TOO_MANY_INVITES' using errcode = 'P0001'; end if;
  return public.bk__make_invite(p_business, p_role, p_label, p_days);
end $f$;

-- Any signed-in user can redeem a code. Failures return {ok:false} (not an exception) so failed guesses are counted: 10 tries per hour per account.
create or replace function public.bk_claim_invite(p_code text, p_label text default null) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare uid uuid := (select auth.uid()); c text; inv public.bk_invites%rowtype; lab text;
begin
  if uid is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not public.bk__hit('claim:' || uid::text, 10) then return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED'); end if;
  c := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Fa-f]', '', 'g'));
  if length(c) <> 20 then return jsonb_build_object('ok', false, 'error', 'INVALID_INVITE'); end if;
  select * into inv from public.bk_invites where code_hash = encode(sha256(convert_to(c, 'utf8')), 'hex') and used_at is null and expires_at > now() for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'INVALID_INVITE'); end if;
  lab := coalesce(nullif(left(btrim(coalesce(p_label, '')), 60), ''), inv.label);
  insert into public.bk_members (business_id, user_id, role, label) values (inv.business_id, uid, inv.role, lab)
  on conflict (business_id, user_id) do update set role = case when excluded.role = 'owner' or public.bk_members.role = 'owner' then 'owner' else 'staff' end,
                                                   label = coalesce(excluded.label, public.bk_members.label);
  update public.bk_invites set used_at = now(), used_by = uid where id = inv.id;
  return jsonb_build_object('ok', true, 'business', (select name from public.bk_businesses where id = inv.business_id), 'role', inv.role);
end $f$;

-- Owners remove STAFF of their own business. Removing an owner stays Founder-only (bk_remove_member).
create or replace function public.bk_remove_staff(p_business uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare n integer;
begin
  if (select auth.uid()) is null or not public.bk_is_owner(p_business) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  delete from public.bk_members where business_id = p_business and user_id = p_user and role = 'staff';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  return jsonb_build_object('removed', true);
end $f$;

-- ---------- Founder onboarding: one call creates a complete, bookable business ----------
-- p_services: [{"category":"Cuts","name":"Haircut","price":"$30","duration_min":30}, ...]   p_hours: [{"dow":1,"open":"09:00","close":"17:00"}, ...] (0 = Sunday)
-- Returns a one-time OWNER invitation code to hand to the client. No email is sent.
create or replace function public.bk_admin_create_business(p_slug text, p_name text, p_timezone text default 'America/New_York', p_capacity integer default 1,
  p_services jsonb default '[]'::jsonb, p_hours jsonb default null, p_notify_email text default null) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare biz uuid; el jsonb; i integer := 0; inv jsonb;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_services, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_services, '[]'::jsonb)) > 100 then raise exception 'INVALID_SERVICES' using errcode = 'P0001'; end if;
  if p_hours is not null and (jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 7) then raise exception 'INVALID_HOURS' using errcode = 'P0001'; end if;
  begin
    insert into public.bk_businesses (slug, name, timezone, capacity, notify_email) values (lower(btrim(p_slug)), btrim(p_name), coalesce(p_timezone, 'America/New_York'), coalesce(p_capacity, 1), nullif(btrim(coalesce(p_notify_email, '')), ''))
    returning id into biz;
  exception when unique_violation then raise exception 'SLUG_TAKEN' using errcode = 'P0001';
            when check_violation then raise exception 'INVALID_BUSINESS' using errcode = 'P0001'; end;
  begin
    for el in select value from jsonb_array_elements(coalesce(p_services, '[]'::jsonb)) loop
      i := i + 1;
      insert into public.bk_services (business_id, category, name, price_text, duration_min, sort_order)
      values (biz, btrim(el ->> 'category'), btrim(el ->> 'name'), btrim(el ->> 'price'), (el ->> 'duration_min')::integer, i);
    end loop;
  exception when others then raise exception 'INVALID_SERVICES' using errcode = 'P0001'; end;
  begin
    if p_hours is null then
      insert into public.bk_hours (business_id, dow, open_time, close_time) select biz, d, '09:00', '17:00' from generate_series(1, 5) d;
    else
      for el in select value from jsonb_array_elements(p_hours) loop
        insert into public.bk_hours (business_id, dow, open_time, close_time) values (biz, (el ->> 'dow')::integer, (el ->> 'open')::time, (el ->> 'close')::time);
      end loop;
    end if;
  exception when others then raise exception 'INVALID_HOURS' using errcode = 'P0001'; end;
  inv := public.bk__make_invite(biz, 'owner', 'Owner', 14);
  return jsonb_build_object('business_id', biz, 'slug', lower(btrim(p_slug)), 'owner_invite', inv ->> 'code', 'invite_expires_at', inv -> 'expires_at');
end $f$;

-- ---------- privacy tools (owner of that business, or Founder). Never run automatically. ----------
create or replace function public.bk__erase(p_business uuid, p_where text, p_arg text, p_days integer) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare ids uuid[]; n integer; skipped integer;
begin
  select coalesce(array_agg(id), '{}') into ids from public.bk_appointments
   where business_id = p_business and status in ('completed','cancelled','rejected') and customer_email <> 'erased@erased.invalid'
     and ((p_where = 'email' and lower(customer_email) = lower(btrim(p_arg))) or (p_where = 'age' and appt_date < current_date - p_days));
  select count(*) into skipped from public.bk_appointments where business_id = p_business and status in ('pending','approved','rescheduled') and p_where = 'email' and lower(customer_email) = lower(btrim(p_arg));
  update public.bk_appointments set customer_name = 'Erased customer', customer_email = 'erased@erased.invalid', customer_phone = '0000000', notes = null, admin_note = null where id = any (ids);
  get diagnostics n = row_count;
  update public.bk_outbox set to_email = 'erased@erased.invalid', subject = '[erased]', body = '[erased]' where appointment_id = any (ids);
  insert into public.bk_audit_log (business_id, actor, action, entity, entity_id, detail)
  values (p_business, (select auth.uid()), case p_where when 'email' then 'privacy.erase_customer' else 'privacy.anonymize_old' end, 'appointments', null, jsonb_build_object('erased', n, 'skipped_open', skipped));
  return jsonb_build_object('erased', n, 'skipped_open', skipped);
end $f$;
create or replace function public.bk_erase_customer(p_business uuid, p_email text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
begin
  if (select auth.uid()) is null or not public.bk_is_owner(p_business) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_email, ''))) < 5 then raise exception 'INVALID_EMAIL' using errcode = 'P0001'; end if;
  return public.bk__erase(p_business, 'email', p_email, null);
end $f$;
create or replace function public.bk_anonymize_old(p_business uuid, p_days integer default 365) returns jsonb
language plpgsql security definer set search_path to '' as $f$
begin
  if (select auth.uid()) is null or not public.bk_is_owner(p_business) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_days is null or p_days < 30 then raise exception 'INVALID_DAYS' using errcode = 'P0001'; end if;
  return public.bk__erase(p_business, 'age', null, p_days);
end $f$;

-- Housekeeping (service role / SQL editor only; run it from a schedule once the Founder approves one).
create or replace function public.bk_housekeeping(p_outbox_days integer default 30) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare a integer; b integer; c integer;
begin
  delete from public.bk_outbox where sent_at is not null and sent_at < now() - make_interval(days => greatest(7, coalesce(p_outbox_days, 30))); get diagnostics a = row_count;
  delete from public.bk_throttle where window_start < now() - interval '2 days'; get diagnostics b = row_count;
  delete from public.bk_invites where expires_at < now() - interval '30 days'; get diagnostics c = row_count;
  return jsonb_build_object('outbox_deleted', a, 'throttle_deleted', b, 'invites_deleted', c);
end $f$;

-- ---------- public API (replaces the phase-1 versions) ----------
drop function if exists public.bk_request_appointment(text,text,date,time,text,text,text,text);
create or replace function public.bk_request_appointment(
  p_business text, p_service text, p_date date, p_time time, p_name text, p_email text, p_phone text, p_notes text default null, p_consent boolean default false)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype; svc public.bk_services%rowtype; r public.bk_appointments%rowtype; digits text; em text; vk text;
begin
  if length(btrim(coalesce(p_name,''))) < 2 or length(p_name) > 100 then raise exception 'INVALID_NAME' using errcode='P0001'; end if;
  em := lower(btrim(coalesce(p_email,'')));
  if em !~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or length(em) > 200 then raise exception 'INVALID_EMAIL' using errcode='P0001'; end if;
  digits := regexp_replace(coalesce(p_phone,''), '[^0-9]', '', 'g');
  if length(digits) < 7 or length(digits) > 15 or length(btrim(p_phone)) > 30 then raise exception 'INVALID_PHONE' using errcode='P0001'; end if;
  if p_notes is not null and length(p_notes) > 500 then raise exception 'INVALID_NOTES' using errcode='P0001'; end if;
  /* A business that asks for consent but has no privacy notice link set is NOT open to the public yet (set up the notice first). */
  select * into b from public.bk_businesses where slug = p_business and status = 'active' and booking_enabled and (not require_consent or privacy_url is not null);
  if not found then raise exception 'BOOKING_CLOSED' using errcode='P0001'; end if;
  if b.require_consent and not coalesce(p_consent, false) then raise exception 'CONSENT_REQUIRED' using errcode='P0001'; end if;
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
  if exists (select 1 from public.bk_appointments where business_id = b.id and lower(customer_email) = em and appt_date = p_date and start_time = p_time
             and status in ('pending','approved','rescheduled')) then raise exception 'DUPLICATE_REQUEST' using errcode='P0001'; end if;
  -- Fail closed, as in bk_pay_token (20261210): no client address means no booking. A null key is refused,
  -- never skipped. One address is capped at b.max_requests_per_ip_hour requests per hour.
  vk := public.bk__visitor_key(b.id);
  if vk is null or not public.bk__hit(vk, b.max_requests_per_ip_hour) then raise exception 'RATE_LIMITED' using errcode='P0001'; end if;
  if not public.bk__hit('biz:' || b.id::text, b.max_requests_per_hour) then raise exception 'BOOKING_BUSY' using errcode='P0001'; end if;
  -- The reference code is 8 random hex characters (about 4 billion values). Two bookings can, very rarely, draw the same one;
  -- the unique constraint then refuses the second. Retry with a fresh code instead of showing the customer an error.
  for attempt in 1..5 loop
    begin
      insert into public.bk_appointments (business_id, service_id, service_name, price_text, duration_min, appt_date, start_time,
                                          customer_name, customer_email, customer_phone, notes, consent_at, consent_version)
      values (b.id, svc.id, svc.name, svc.price_text, svc.duration_min, p_date, p_time, btrim(p_name), em, btrim(p_phone), nullif(btrim(coalesce(p_notes,'')),''),
              case when coalesce(p_consent, false) then now() end, case when coalesce(p_consent, false) then b.notice_version end)
      returning * into r;
      exit;
    exception when unique_violation then
      if attempt = 5 then raise; end if;
    end;
  end loop;
  return jsonb_build_object('ref_code', r.ref_code, 'status', r.status, 'business', b.name, 'service', r.service_name, 'price', r.price_text,
                            'date', r.appt_date, 'time', r.start_time, 'duration_min', r.duration_min);
end $f$;

create or replace function public.bk_public_catalog(p_business text) returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
declare b public.bk_businesses%rowtype;
begin
  select * into b from public.bk_businesses where slug = p_business;
  if not found or b.status <> 'active' then return null; end if;
  return jsonb_build_object(
    'business', jsonb_build_object('slug', b.slug, 'name', b.name, 'timezone', b.timezone, 'enabled', (b.booking_enabled and (not b.require_consent or b.privacy_url is not null)),
                                   'horizon_days', b.horizon_days, 'slot_minutes', b.slot_minutes,
                                   'privacy_url', b.privacy_url, 'terms_url', b.terms_url, 'require_consent', b.require_consent),
    'services', case when not (b.booking_enabled and (not b.require_consent or b.privacy_url is not null)) then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('category', s.category, 'name', s.name, 'price', s.price_text, 'duration_min', s.duration_min)
                         order by s.sort_order, s.name) from public.bk_services s where s.business_id = b.id and s.is_active), '[]'::jsonb) end,
    'hours', case when not (b.booking_enabled and (not b.require_consent or b.privacy_url is not null)) then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('dow', h.dow, 'open', h.open_time, 'close', h.close_time) order by h.dow)
        from public.bk_hours h where h.business_id = b.id), '[]'::jsonb) end);
end $f$;

-- ---------- privileges (default Supabase grants are removed, then only what is needed is granted) ----------
-- ---------- Founder overview: one row per business, computed in the database (no appointment data is pulled into the browser) ----------
create or replace function public.bk_admin_overview() returns jsonb
language plpgsql stable security definer set search_path to '' as $f$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', b.id, 'slug', b.slug, 'name', b.name, 'status', b.status, 'booking_enabled', b.booking_enabled,
      'notifications_enabled', b.notifications_enabled, 'has_privacy_url', b.privacy_url is not null,
      'owners', (select count(*) from public.bk_members m where m.business_id = b.id and m.role = 'owner'),
      'staff', (select count(*) from public.bk_members m where m.business_id = b.id and m.role <> 'owner'),
      'services', (select count(*) from public.bk_services s where s.business_id = b.id and s.is_active),
      'open_days', (select count(*) from public.bk_hours h where h.business_id = b.id),
      'pending', (select count(*) from public.bk_appointments a where a.business_id = b.id and a.status = 'pending'),
      'upcoming', (select count(*) from public.bk_appointments a where a.business_id = b.id and a.status in ('approved','rescheduled') and a.appt_date >= (now() at time zone b.timezone)::date),
      'last_request_at', (select max(a.created_at) from public.bk_appointments a where a.business_id = b.id),
      'created_at', b.created_at,
      'setup_gaps', to_jsonb(array_remove(array[
         case when not exists (select 1 from public.bk_members m where m.business_id = b.id and m.role = 'owner') then 'no owner yet' end,
         case when not exists (select 1 from public.bk_services s where s.business_id = b.id and s.is_active) then 'no services' end,
         case when not exists (select 1 from public.bk_hours h where h.business_id = b.id) then 'no opening hours' end,
         case when b.privacy_url is null and b.require_consent then 'no privacy notice link' end], null))
    ) order by b.name) from public.bk_businesses b), '[]'::jsonb);
end $f$;

-- ---------- scale: indexes and a date-bounded slot query ----------
-- Phase 1 compared (appt_date + start_time) with a computed value, which cannot use an index, so every slot check read
-- ALL of a business's active bookings. The extra date bounds below let the index on (business_id, appt_date, start_time) work.
-- Appointments never span midnight (they must fit inside one day's opening hours), so +-1 day is a safe margin.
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
             and a.appt_date between p_date - 1 and p_date + 1
             and (a.appt_date + a.start_time) < g.ts + make_interval(mins => svc.duration_min)
             and (a.appt_date + a.start_time) + make_interval(mins => a.duration_min) > g.ts) < b.capacity
    order by 1;
end $f$;
create index if not exists bk_appt_biz_date_idx on public.bk_appointments (business_id, appt_date desc, start_time);
create index if not exists bk_appt_email_idx on public.bk_appointments (business_id, lower(customer_email));

revoke all on public.bk_audit_log, public.bk_throttle, public.bk_outbox, public.bk_invites from anon, authenticated, public;
grant select on public.bk_audit_log, public.bk_outbox to authenticated;
grant select (id, business_id, role, label, created_at, expires_at, used_at) on public.bk_invites to authenticated;     -- never the code hash
grant delete on public.bk_invites to authenticated;
revoke all on function public.bk__diff(jsonb,jsonb), public.bk__audit_trg(), public.bk__hit(text,integer), public.bk__visitor_key(uuid), public.bk__clean1(text),
  public.bk__notify_trg(), public.bk_outbox_claim(integer), public.bk_outbox_peek(integer), public.bk_outbox_mark(uuid,boolean,text), public.bk__make_invite(uuid,text,text,integer),
  public.bk_create_invite(uuid,text,text,integer), public.bk_claim_invite(text,text), public.bk_remove_staff(uuid,uuid),
  public.bk_admin_create_business(text,text,text,integer,jsonb,jsonb,text), public.bk_admin_overview(), public.bk__erase(uuid,text,text,integer),
  public.bk_erase_customer(uuid,text), public.bk_anonymize_old(uuid,integer), public.bk_housekeeping(integer),
  public.bk_request_appointment(text,text,date,time,text,text,text,text,boolean), public.bk_public_catalog(text) from public, anon, authenticated;
grant execute on function public.bk_request_appointment(text,text,date,time,text,text,text,text,boolean), public.bk_public_catalog(text) to anon, authenticated;
grant execute on function public.bk_admin_overview() to authenticated;
grant execute on function public.bk_create_invite(uuid,text,text,integer), public.bk_claim_invite(text,text), public.bk_remove_staff(uuid,uuid),
  public.bk_admin_create_business(text,text,text,integer,jsonb,jsonb,text), public.bk_erase_customer(uuid,text), public.bk_anonymize_old(uuid,integer) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bk_outbox_claim(integer), public.bk_outbox_peek(integer), public.bk_outbox_mark(uuid,boolean,text), public.bk_housekeeping(integer) to service_role;
  end if; end $$;
commit;
