-- WITHDRAWN 2026-12-07: PayPal is removed from the SiteSpring scope (docs/ROADMAP.md, docs/PAYPAL_WITHDRAWAL.md). DO NOT APPLY. Kept for history only; no production object depends on it.
-- SiteSpring: PayPal online payments (SANDBOX FIRST).
-- STATUS: NOT APPLIED to production. Review, then apply only when you are ready to start sandbox testing.
-- Additive only: no existing column, row or policy is changed or removed.

-- 1. Invoices: payment kind (full / deposit / balance) and an unguessable pay-link token.
alter table public.invoices
  add column if not exists kind text not null default 'full',
  add column if not exists pay_token text not null
    default (replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''));
do $$ begin
  if not exists (select 1 from pg_constraint where conname='invoices_kind_chk') then
    alter table public.invoices add constraint invoices_kind_chk check (kind in ('full','deposit','balance'));
  end if;
  if not exists (select 1 from pg_constraint where conname='invoices_pay_token_key') then
    alter table public.invoices add constraint invoices_pay_token_key unique (pay_token);
  end if;
end $$;

-- 2. Payments: which provider recorded it, and the provider's transaction references.
alter table public.payments
  add column if not exists provider text not null default 'manual',
  add column if not exists provider_order_id text,
  add column if not exists provider_capture_id text,
  add column if not exists provider_event_id text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='payments_provider_chk') then
    alter table public.payments add constraint payments_provider_chk check (provider in ('manual','paypal'));
  end if;
end $$;
-- One PayPal capture can create at most one payment record (duplicate protection).
create unique index if not exists payments_one_per_provider_capture
  on public.payments (provider_capture_id) where provider_capture_id is not null;

-- 3. PayPal orders created by the server for an invoice.
create table if not exists public.paypal_orders (
  order_id   text primary key,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount     numeric(12,2) not null check (amount > 0),
  currency   text not null default 'USD' check (currency = 'USD'),
  status     text not null default 'created'
             check (status in ('created','approved','captured','completed','failed','needs_review')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists paypal_orders_invoice_idx on public.paypal_orders (invoice_id);

-- 4. Verified webhook events (ids and status only; no payer personal data is stored).
create table if not exists public.paypal_webhook_events (
  event_id     text primary key,            -- PayPal's event id: duplicate deliveries are ignored
  event_type   text not null,
  resource_id  text,
  order_id     text,
  invoice_id   uuid,
  status       text not null default 'received'
               check (status in ('received','processed','ignored','needs_review','failed')),
  note         text,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);

-- 5. Row-level security: admin can read; only the server (service role) writes.
alter table public.paypal_orders enable row level security;
alter table public.paypal_webhook_events enable row level security;
drop policy if exists sitespring_admin_read_paypal_orders on public.paypal_orders;
create policy sitespring_admin_read_paypal_orders on public.paypal_orders
  for select to authenticated using (public.is_admin());
drop policy if exists sitespring_admin_read_paypal_events on public.paypal_webhook_events;
create policy sitespring_admin_read_paypal_events on public.paypal_webhook_events
  for select to authenticated using (public.is_admin());
revoke all on public.paypal_orders, public.paypal_webhook_events from anon, authenticated;
grant select on public.paypal_orders, public.paypal_webhook_events to authenticated;
grant select, insert, update on public.paypal_orders, public.paypal_webhook_events to service_role;

-- 6. The ONLY way an online payment becomes a payment record and marks an invoice paid.
--    Callable only by the server (service role) after it has verified the PayPal webhook
--    signature and cross-checked the capture with PayPal. Atomic, row-locked and idempotent.
create or replace function public.record_online_payment(
  p_invoice_id uuid, p_order_id text, p_capture_id text,
  p_amount numeric, p_currency text, p_event_id text)
returns jsonb language plpgsql set search_path to '' as $f$
declare inv public.invoices%rowtype; pay public.payments%rowtype;
begin
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'INVOICE_NOT_FOUND' using errcode = 'P0002'; end if;

  -- Same capture already recorded (duplicate delivery): succeed without creating anything.
  select * into pay from public.payments where provider_capture_id = p_capture_id;
  if found then return jsonb_build_object('result','duplicate','payment_id',pay.id); end if;

  if inv.status = 'paid' then raise exception 'ALREADY_PAID' using errcode = 'P0001'; end if;
  if inv.status not in ('sent','overdue') then raise exception 'NOT_PAYABLE' using errcode = 'P0001'; end if;
  if p_currency is distinct from 'USD' then raise exception 'CURRENCY_MISMATCH' using errcode = 'P0001'; end if;
  if inv.amount <= 0 or p_amount is distinct from inv.amount then raise exception 'AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.paypal_orders o where o.order_id = p_order_id and o.invoice_id = inv.id) then
    raise exception 'UNKNOWN_ORDER' using errcode = 'P0001';
  end if;

  perform set_config('sitespring.recording', 'on', true);
  insert into public.payments (project_id, invoice_id, amount, currency, payment_status,
                               external_payment_reference, provider, provider_order_id,
                               provider_capture_id, provider_event_id)
  values (inv.project_id, inv.id, inv.amount, 'USD', 'paid',
          'PayPal capture ' || p_capture_id, 'paypal', p_order_id, p_capture_id, p_event_id)
  returning * into pay;
  update public.invoices set status = 'paid', paid_at = now() where id = inv.id returning * into inv;
  perform set_config('sitespring.recording', 'off', true);
  update public.paypal_orders set status = 'completed', updated_at = now() where order_id = p_order_id;
  return jsonb_build_object('result','recorded','payment_id',pay.id,'invoice_number',inv.invoice_number);
end $f$;
revoke all on function public.record_online_payment(uuid,text,text,numeric,text,text) from public, anon, authenticated;
grant execute on function public.record_online_payment(uuid,text,text,numeric,text,text) to service_role;
