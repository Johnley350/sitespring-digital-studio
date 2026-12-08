-- 1) Invoice guard: same rules as before, plus one allowed exception: during a refund performed by
--    refund_invoice_payment, a paid invoice may become void (amount, client and paid date unchanged).
create or replace function public.guard_invoice_integrity()
returns trigger language plpgsql set search_path to '' as $function$
declare refunding boolean := coalesce(current_setting('sitespring.refunding', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if new.status = 'paid' or new.paid_at is not null then
      raise exception 'An invoice can only become paid by recording a payment (record_invoice_payment).' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.status = 'paid' and old.status <> 'paid' then
    if new.paid_at is null or not exists (
      select 1 from public.payments p where p.invoice_id = new.id and p.payment_status = 'paid') then
      raise exception 'An invoice can only be marked paid by recording a payment (record_invoice_payment).' using errcode = '23514';
    end if;
  end if;
  if old.status = 'paid' and (
       new.status is distinct from old.status or new.amount is distinct from old.amount
    or new.client_id is distinct from old.client_id or new.paid_at is distinct from old.paid_at) then
    if refunding and new.status = 'void' and new.amount is not distinct from old.amount
       and new.client_id is not distinct from old.client_id and new.paid_at is not distinct from old.paid_at then
      return new;
    end if;
    raise exception 'A paid invoice cannot be changed. Its status, amount, client and paid date are locked.' using errcode = '23514';
  end if;
  return new;
end $function$;

-- 2) Payment guard: same rules as before, plus: refunded payments can never be deleted, and a paid
--    payment may become refunded only during refund_invoice_payment (amount and invoice unchanged).
create or replace function public.guard_payment_integrity()
returns trigger language plpgsql set search_path to '' as $function$
declare inv_amount numeric; inv_status text;
        refunding boolean := coalesce(current_setting('sitespring.refunding', true), '') = 'on';
begin
  if tg_op = 'DELETE' then
    if old.invoice_id is not null and old.payment_status = 'refunded' then
      raise exception 'A refunded payment is kept as a permanent record and cannot be deleted.' using errcode = '23514';
    end if;
    if old.invoice_id is not null and old.payment_status = 'paid'
       and exists (select 1 from public.invoices i where i.id = old.invoice_id and i.status = 'paid') then
      raise exception 'A recorded payment on a paid invoice cannot be deleted.' using errcode = '23514';
    end if;
    return old;
  end if;
  if new.invoice_id is not null and new.payment_status = 'paid' then
    select amount, status into inv_amount, inv_status from public.invoices where id = new.invoice_id;
    if new.amount <> inv_amount then
      raise exception 'Payment amount must equal the invoice amount.' using errcode = '23514';
    end if;
    if inv_status = 'void' then
      raise exception 'Cannot record a payment on a void invoice.' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.invoice_id is not null and old.payment_status = 'paid'
     and (new.invoice_id is distinct from old.invoice_id or new.amount <> old.amount or new.payment_status <> old.payment_status)
     and exists (select 1 from public.invoices i where i.id = old.invoice_id and i.status = 'paid') then
    if refunding and new.payment_status = 'refunded' and new.amount = old.amount and new.invoice_id is not distinct from old.invoice_id then
      return new;
    end if;
    raise exception 'A recorded payment on a paid invoice cannot be changed.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and old.payment_status = 'refunded' and new.payment_status is distinct from old.payment_status then
    raise exception 'A refunded payment cannot be changed.' using errcode = '23514';
  end if;
  return new;
end $function$;

-- 3) Admin-only atomic refund: payment becomes refunded and invoice becomes void in one transaction.
create or replace function public.refund_invoice_payment(p_invoice_id uuid, p_reason text)
returns jsonb language plpgsql set search_path to '' as $function$
declare inv public.invoices%rowtype; pay public.payments%rowtype; r text;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  r := nullif(left(trim(coalesce(p_reason, '')), 300), '');
  if r is null then
    raise exception 'A reason is required for a refund' using errcode = '22023';
  end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if inv.status <> 'paid' then
    raise exception 'Invoice % is not paid, so there is nothing to refund', inv.invoice_number;
  end if;
  select * into pay from public.payments where invoice_id = inv.id and payment_status = 'paid' for update;
  if not found then
    raise exception 'No recorded payment found for invoice %', inv.invoice_number;
  end if;
  perform set_config('sitespring.refunding', 'on', true);
  update public.payments set payment_status = 'refunded' where id = pay.id returning * into pay;
  update public.invoices
     set status = 'void',
         notes = coalesce(notes || E'\n', '') || 'Refunded ' || current_date::text || ': ' || r
   where id = inv.id returning * into inv;
  perform set_config('sitespring.refunding', 'off', true);
  return jsonb_build_object('invoice', to_jsonb(inv), 'payment', to_jsonb(pay));
end $function$;

revoke all on function public.refund_invoice_payment(uuid, text) from public, anon;
grant execute on function public.refund_invoice_payment(uuid, text) to authenticated;