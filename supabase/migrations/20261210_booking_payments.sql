-- WITHDRAWN 2026-12-07: PayPal is removed from the SiteSpring scope (docs/ROADMAP.md, docs/PAYPAL_WITHDRAWAL.md). DO NOT APPLY. Kept for history only; no production object depends on it.
-- SiteSpring booking platform: OPTIONAL booking deposits paid with PayPal.
-- STATUS: NOT APPLIED to production. Apply ONLY AFTER 20261208 and 20261209 are applied AND verified, and only with the Founder's approval.
-- Additive. Deposits are OFF for every business until the Founder switches them on (bk_pay_settings.deposits_enabled) AND a service has a deposit amount.
-- Touches NO CRM / invoice / payments / PayPal-invoice object. It does not replace any phase 1 or phase 2 function.
--
-- MODEL
--   * Money is handled ONLY by the Edge Function bk-payments (service role). The browser and the public database role never create, mark or refund a payment.
--   * The amount to charge always comes from the database (service deposit), never from the browser.
--   * A payment is recorded by bk_pay_record(): row-locked, idempotent per PayPal capture id, one 'completed' payment per appointment (unique index).
--     A second payment, a wrong amount, or a payment for a cancelled booking is stored as 'needs_review' (the money WAS taken) and is never lost.
--   * Refunds reserve the amount first (row-locked) so two clicks cannot refund more than was paid; PayPal refund ids are recorded once.
--   * Customers are identified by a private random pay token (never by email in a web address).
begin;
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'bk_housekeeping') then
    raise exception 'PREREQUISITE MISSING: apply 20261208_booking_multitenant.sql and 20261209_booking_phase2.sql first.';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'bk_payments') then
    raise notice 'bk_payments already exists: this migration looks already applied; continuing is safe (all statements are repeatable).';
  end if;
end $$;

-- ---------- settings and columns ----------
create table if not exists public.bk_pay_settings (
  business_id uuid primary key references public.bk_businesses(id) on delete cascade,
  deposits_enabled boolean not null default false,
  pay_account text not null default 'default' check (pay_account ~ '^[a-z0-9]{1,24}$'),     -- which PayPal credential set (Edge Function secrets) receives the money
  hold_minutes integer not null default 30 check (hold_minutes between 10 and 1440),         -- unpaid pending requests are released after this long
  updated_at timestamptz not null default now()
);
alter table public.bk_pay_settings enable row level security;
alter table public.bk_services add column if not exists deposit_cents integer check (deposit_cents is null or deposit_cents between 100 and 100000);   -- $1.00 to $1,000.00 (USD)
alter table public.bk_appointments
  add column if not exists deposit_cents integer,
  add column if not exists payment_status text not null default 'none' check (payment_status in ('none','awaiting','paid','partially_refunded','refunded','needs_review')),
  add column if not exists paid_at timestamptz;

-- The private pay token lives in its own table that NO app role can read (not owners, not staff): only the functions below.
create table if not exists public.bk_pay_tokens (
  token text primary key check (token ~ '^[0-9a-f]{64}$'),
  appointment_id uuid not null unique references public.bk_appointments(id) on delete cascade,
  created_at timestamptz not null default now());
alter table public.bk_pay_tokens enable row level security;     -- no policies, no grants

create table if not exists public.bk_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.bk_businesses(id) on delete restrict,
  appointment_id uuid not null references public.bk_appointments(id) on delete restrict,     -- a paid booking cannot be deleted (accounting record)
  order_id text not null unique check (order_id ~ '^[A-Za-z0-9_-]{5,64}$'),
  capture_id text unique check (capture_id is null or capture_id ~ '^[A-Za-z0-9_-]{5,64}$'),
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  status text not null default 'created' check (status in ('created','completed','failed','needs_review','partially_refunded','refunded')),
  note text check (note is null or length(note) <= 200),
  refunded_cents integer not null default 0 check (refunded_cents >= 0 and refunded_cents <= amount_cents),
  refund_reserved_cents integer not null default 0 check (refund_reserved_cents >= 0),
  created_at timestamptz not null default now(), completed_at timestamptz
);
-- Duplicate-payment protection at the database level: only one successful payment per booking.
create unique index if not exists bk_payments_one_paid on public.bk_payments (appointment_id) where status in ('completed','partially_refunded','refunded');
create index if not exists bk_payments_biz_idx on public.bk_payments (business_id, created_at desc);
create table if not exists public.bk_refunds (
  refund_id text primary key check (refund_id ~ '^[A-Za-z0-9_-]{5,64}$'),
  payment_id uuid not null references public.bk_payments(id) on delete restrict,
  amount_cents integer not null check (amount_cents > 0),
  created_at timestamptz not null default now());
create table if not exists public.bk_paypal_events (
  event_id text primary key, event_type text not null, resource_id text,
  status text not null default 'received' check (status in ('received','processed','ignored','needs_review','failed')),
  note text check (note is null or length(note) <= 200), received_at timestamptz not null default now(), processed_at timestamptz);
alter table public.bk_payments enable row level security;
alter table public.bk_refunds enable row level security;
alter table public.bk_paypal_events enable row level security;       -- no policies: service role only

drop policy if exists bk_paysettings_select on public.bk_pay_settings;
create policy bk_paysettings_select on public.bk_pay_settings for select to authenticated using (public.bk_is_owner(business_id));
drop policy if exists bk_paysettings_write on public.bk_pay_settings;
create policy bk_paysettings_write on public.bk_pay_settings for all to authenticated
  using (coalesce(public.is_admin(), false)) with check (coalesce(public.is_admin(), false));          -- Founder only: owners cannot redirect the money
drop policy if exists bk_payments_select on public.bk_payments;
create policy bk_payments_select on public.bk_payments for select to authenticated using (public.bk_is_owner(business_id));
drop policy if exists bk_refunds_select on public.bk_refunds;
create policy bk_refunds_select on public.bk_refunds for select to authenticated
  using (exists (select 1 from public.bk_payments p where p.id = payment_id and public.bk_is_owner(p.business_id)));

-- ---------- a new request for a deposit service becomes 'awaiting' payment (set by the database, never by the browser) ----------
create or replace function public.bk__deposit_trg() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare dep integer;
begin
  select s.deposit_cents into dep from public.bk_services s
   where s.id = new.service_id and s.business_id = new.business_id
     and exists (select 1 from public.bk_pay_settings ps where ps.business_id = new.business_id and ps.deposits_enabled);
  if dep is not null then
    new.deposit_cents := dep; new.payment_status := 'awaiting';
  else
    new.deposit_cents := null; new.payment_status := 'none';
  end if;
  return new;
end $f$;
drop trigger if exists bk_deposit_ins on public.bk_appointments;
create trigger bk_deposit_ins before insert on public.bk_appointments for each row execute function public.bk__deposit_trg();
create or replace function public.bk__deposit_tok_trg() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
  if new.payment_status = 'awaiting' then
    insert into public.bk_pay_tokens (token, appointment_id) values (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), new.id);
  end if;
  return null;
end $f$;
drop trigger if exists bk_deposit_tok on public.bk_appointments;
create trigger bk_deposit_tok after insert on public.bk_appointments for each row execute function public.bk__deposit_tok_trg();

-- ---------- public (anon) functions ----------
-- Which services of this business take a deposit (so the widget can say so before the customer books). Names and amounts only.
create or replace function public.bk_deposit_info(p_business text) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select coalesce((select jsonb_object_agg(s.name, s.deposit_cents)
    from public.bk_businesses b join public.bk_pay_settings ps on ps.business_id = b.id and ps.deposits_enabled
    join public.bk_services s on s.business_id = b.id and s.is_active and s.deposit_cents is not null
    where b.slug = p_business and b.status = 'active' and b.booking_enabled), '{}'::jsonb) $f$;

-- The customer who just booked trades reference + email for the private pay token. Anything else returns NULL (no hint which part was wrong).
create or replace function public.bk_pay_token(p_ref text, p_email text) returns text
language plpgsql security definer set search_path to '' as $f$
declare vk text; tok text;
begin
  -- FAIL CLOSED: a lookup with no client address (vk is null) returns nothing. It is never an unthrottled lookup.
  vk := public.bk__visitor_key('00000000-0000-0000-0000-000000000000'::uuid);
  if vk is null or not public.bk__hit('pt:' || vk, 30) then return null; end if;
  select k.token into tok from public.bk_appointments a join public.bk_pay_tokens k on k.appointment_id = a.id
   where a.ref_code = upper(btrim(coalesce(p_ref, ''))) and lower(a.customer_email) = lower(btrim(coalesce(p_email, '')))
     and a.payment_status = 'awaiting' and a.status in ('pending','approved','rescheduled');
  return tok;
end $f$;

-- ---------- service-role functions (called only by the bk-payments Edge Function) ----------
create or replace function public.bk_pay_get(p_token text) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select jsonb_build_object('appointment_id', a.id, 'business_id', a.business_id, 'business', b.name, 'service', a.service_name, 'date', a.appt_date, 'time', a.start_time,
         'status', a.status, 'payment_status', a.payment_status, 'deposit_cents', a.deposit_cents, 'pay_account', coalesce(ps.pay_account, 'default'),
         'enabled', coalesce(ps.deposits_enabled, false))
  from public.bk_pay_tokens k join public.bk_appointments a on a.id = k.appointment_id join public.bk_businesses b on b.id = a.business_id
       left join public.bk_pay_settings ps on ps.business_id = a.business_id
  where p_token ~ '^[0-9a-f]{64}$' and k.token = p_token $f$;

-- Remember an order PayPal created for this booking. Re-checks that the booking can still be paid; limits open orders (abuse).
create or replace function public.bk_pay_order_created(p_token text, p_order_id text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare a public.bk_appointments%rowtype; pid uuid;
begin
  select x.* into a from public.bk_appointments x join public.bk_pay_tokens k on k.appointment_id = x.id where p_token ~ '^[0-9a-f]{64}$' and k.token = p_token for update of x;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if a.payment_status <> 'awaiting' or a.status not in ('pending','approved','rescheduled') or a.deposit_cents is null then raise exception 'NOT_PAYABLE' using errcode = 'P0001'; end if;
  if (select count(*) from public.bk_payments where appointment_id = a.id and status = 'created') >= 5 then raise exception 'TOO_MANY_ORDERS' using errcode = 'P0001'; end if;
  insert into public.bk_payments (business_id, appointment_id, order_id, amount_cents) values (a.business_id, a.id, p_order_id, a.deposit_cents) returning id into pid;
  return jsonb_build_object('payment_id', pid, 'amount_cents', a.deposit_cents);
end $f$;

create or replace function public.bk_pay_order(p_order_id text) returns jsonb
language sql stable security definer set search_path to '' as $f$
  select jsonb_build_object('payment_id', p.id, 'order_id', p.order_id, 'appointment_id', p.appointment_id, 'business_id', p.business_id, 'amount_cents', p.amount_cents, 'status', p.status,
         'capture_id', p.capture_id, 'pay_token', k.token, 'pay_account', coalesce(ps.pay_account, 'default'))
  from public.bk_payments p join public.bk_appointments a on a.id = p.appointment_id left join public.bk_pay_tokens k on k.appointment_id = a.id left join public.bk_pay_settings ps on ps.business_id = p.business_id
  where p.order_id = p_order_id $f$;

create or replace function public.bk_pay_fail(p_order_id text, p_note text default null) returns void
language sql security definer set search_path to '' as $f$
  update public.bk_payments set status = 'failed', note = left(p_note, 200) where order_id = p_order_id and status = 'created' $f$;

-- Record a verified PayPal capture. Idempotent on capture id. Never raises for business-rule problems: the money was taken, so it is stored for review.
create or replace function public.bk_pay_record(p_order_id text, p_capture_id text, p_amount_cents integer, p_currency text) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare p public.bk_payments%rowtype; a public.bk_appointments%rowtype; other public.bk_payments%rowtype; why text;
begin
  select * into p from public.bk_payments where order_id = p_order_id for update;
  if not found then raise exception 'UNKNOWN_ORDER' using errcode = 'P0002'; end if;
  if p_capture_id !~ '^[A-Za-z0-9_-]{5,64}$' then raise exception 'INVALID_CAPTURE' using errcode = 'P0001'; end if;
  if p.capture_id is not null then
    if p.capture_id = p_capture_id then return jsonb_build_object('result', 'already_recorded', 'payment_id', p.id, 'status', p.status); end if;
    raise exception 'ORDER_HAS_OTHER_CAPTURE' using errcode = 'P0001';
  end if;
  select * into other from public.bk_payments where capture_id = p_capture_id;
  if found then return jsonb_build_object('result', 'already_recorded', 'payment_id', other.id, 'status', other.status); end if;
  select * into a from public.bk_appointments where id = p.appointment_id for update;
  why := case
    when coalesce(p_currency, '') <> 'USD' then 'CURRENCY_MISMATCH'
    when p_amount_cents is distinct from p.amount_cents or p_amount_cents is distinct from a.deposit_cents then 'AMOUNT_MISMATCH'
    when a.payment_status in ('paid','partially_refunded','refunded') then 'ALREADY_PAID'
    when a.status in ('cancelled','rejected') then 'BOOKING_CLOSED'
    when a.payment_status <> 'awaiting' then 'NOT_PAYABLE' end;
  if why is null then
    update public.bk_payments set status = 'completed', capture_id = p_capture_id, completed_at = now() where id = p.id;
    update public.bk_appointments set payment_status = 'paid', paid_at = now() where id = a.id;
    return jsonb_build_object('result', 'recorded', 'payment_id', p.id, 'status', 'completed');
  end if;
  update public.bk_payments set status = 'needs_review', capture_id = p_capture_id, completed_at = now(), note = why where id = p.id;
  if a.payment_status = 'awaiting' or a.payment_status = 'none' then update public.bk_appointments set payment_status = 'needs_review' where id = a.id; end if;
  return jsonb_build_object('result', 'needs_review', 'reason', why, 'payment_id', p.id, 'status', 'needs_review');
end $f$;

-- ---------- refunds ----------
create or replace function public.bk_pay_can_refund(p_user uuid, p_is_admin boolean, p_payment uuid) returns boolean
language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.bk_payments p where p.id = p_payment and (
    coalesce(p_is_admin, false) or exists (select 1 from public.bk_members m where m.business_id = p.business_id and m.user_id = p_user and m.role = 'owner'))) $f$;

create or replace function public.bk_pay_refund_reserve(p_payment uuid, p_amount_cents integer default null) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare p public.bk_payments%rowtype; left_c integer; amt integer;
begin
  select * into p from public.bk_payments where id = p_payment for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if p.capture_id is null or p.status not in ('completed','partially_refunded','needs_review') then raise exception 'NOT_REFUNDABLE' using errcode = 'P0001'; end if;
  left_c := p.amount_cents - p.refunded_cents - p.refund_reserved_cents;
  amt := coalesce(p_amount_cents, left_c);
  if amt <= 0 or amt > left_c then raise exception 'REFUND_EXCEEDS' using errcode = 'P0001'; end if;
  update public.bk_payments set refund_reserved_cents = refund_reserved_cents + amt where id = p.id;
  return jsonb_build_object('capture_id', p.capture_id, 'amount_cents', amt, 'payment_id', p.id, 'refunded_cents', p.refunded_cents,
    'pay_account', coalesce((select ps.pay_account from public.bk_pay_settings ps where ps.business_id = p.business_id), 'default'));
end $f$;

-- Count one PayPal refund exactly once (our own refund AND a refund made in the PayPal dashboard both arrive here).
create or replace function public.bk_pay_refund_recorded(p_capture_id text, p_refund_id text, p_amount_cents integer) returns jsonb
language plpgsql security definer set search_path to '' as $f$
declare p public.bk_payments%rowtype; tot integer; st text;
begin
  select * into p from public.bk_payments where capture_id = p_capture_id for update;
  if not found then raise exception 'UNKNOWN_CAPTURE' using errcode = 'P0002'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'INVALID_AMOUNT' using errcode = 'P0001'; end if;
  insert into public.bk_refunds (refund_id, payment_id, amount_cents) values (p_refund_id, p.id, least(p_amount_cents, p.amount_cents)) on conflict (refund_id) do nothing;
  select coalesce(sum(amount_cents), 0) into tot from public.bk_refunds where payment_id = p.id;
  tot := least(tot, p.amount_cents);
  st := case when tot >= p.amount_cents then 'refunded' when tot > 0 then 'partially_refunded' else p.status end;
  if p.status = 'needs_review' then st := 'needs_review'; end if;      -- a payment kept for review stays flagged until the Founder has looked at it
  update public.bk_payments set refunded_cents = tot, status = st where id = p.id;
  update public.bk_appointments set payment_status = case when tot >= p.amount_cents then 'refunded' else 'partially_refunded' end
   where id = p.appointment_id and payment_status in ('paid','partially_refunded','refunded') and p.status <> 'needs_review';   -- refunding a stray/duplicate payment leaves the booking's own payment status alone
  return jsonb_build_object('refunded_cents', tot, 'status', st);
end $f$;

create or replace function public.bk_pay_refund_release(p_payment uuid, p_amount_cents integer) returns void
language sql security definer set search_path to '' as $f$
  update public.bk_payments set refund_reserved_cents = greatest(0, refund_reserved_cents - coalesce(p_amount_cents, 0)) where id = p_payment $f$;

-- ---------- release unpaid holds (call on a schedule once approved; changes only pending, still-unpaid requests) ----------
create or replace function public.bk_pay_expire_unpaid() returns integer
language plpgsql security definer set search_path to '' as $f$
declare n integer;
begin
  update public.bk_appointments a set status = 'cancelled', status_changed_at = now(), payment_status = 'none', admin_note = 'Deposit not paid in time'
   where a.status = 'pending' and a.payment_status = 'awaiting'
     and a.created_at < now() - make_interval(mins => coalesce((select ps.hold_minutes from public.bk_pay_settings ps where ps.business_id = a.business_id), 30))
     and not exists (select 1 from public.bk_payments p where p.appointment_id = a.id and p.status in ('completed','needs_review'));
  get diagnostics n = row_count;
  return n;
end $f$;

-- ---------- privileges ----------
revoke all on public.bk_pay_settings, public.bk_payments, public.bk_refunds, public.bk_paypal_events, public.bk_pay_tokens from anon, authenticated, public;
grant select on public.bk_pay_settings, public.bk_payments, public.bk_refunds to authenticated;
grant insert, update, delete on public.bk_pay_settings to authenticated;          -- policy limits writes to the Founder
revoke all on function public.bk__deposit_trg(), public.bk__deposit_tok_trg(), public.bk_deposit_info(text), public.bk_pay_token(text,text), public.bk_pay_get(text), public.bk_pay_order_created(text,text),
  public.bk_pay_order(text), public.bk_pay_fail(text,text), public.bk_pay_record(text,text,integer,text), public.bk_pay_can_refund(uuid,boolean,uuid),
  public.bk_pay_refund_reserve(uuid,integer), public.bk_pay_refund_recorded(text,text,integer), public.bk_pay_refund_release(uuid,integer), public.bk_pay_expire_unpaid()
  from public, anon, authenticated;
grant execute on function public.bk_deposit_info(text), public.bk_pay_token(text,text) to anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.bk_pay_get(text), public.bk_pay_order_created(text,text), public.bk_pay_order(text), public.bk_pay_fail(text,text),
      public.bk_pay_record(text,text,integer,text), public.bk_pay_can_refund(uuid,boolean,uuid), public.bk_pay_refund_reserve(uuid,integer),
      public.bk_pay_refund_recorded(text,text,integer), public.bk_pay_refund_release(uuid,integer), public.bk_pay_expire_unpaid() to service_role;
    grant select, insert, update on public.bk_payments, public.bk_refunds, public.bk_paypal_events to service_role;   -- the pay token table is reachable only through the functions
  end if; end $$;
commit;
