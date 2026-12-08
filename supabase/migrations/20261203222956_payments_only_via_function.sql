create or replace function public.guard_invoice_integrity()
returns trigger language plpgsql set search_path to '' as $f$
declare refunding boolean := coalesce(current_setting('sitespring.refunding', true), '') = 'on';
        recording boolean := coalesce(current_setting('sitespring.recording', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if new.status = 'paid' or new.paid_at is not null then
      raise exception 'An invoice can only become paid by recording a payment (record_invoice_payment).' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.status = 'paid' and old.status <> 'paid' then
    if not recording or new.paid_at is null or not exists (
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
end $f$;

create or replace function public.guard_payment_integrity()
returns trigger language plpgsql set search_path to '' as $f$
declare inv_amount numeric; inv_status text;
        refunding boolean := coalesce(current_setting('sitespring.refunding', true), '') = 'on';
        recording boolean := coalesce(current_setting('sitespring.recording', true), '') = 'on';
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
  if new.payment_status = 'paid' and (tg_op = 'INSERT' or old.payment_status is distinct from 'paid') then
    if not recording then
      raise exception 'A payment can only be marked paid through record_invoice_payment.' using errcode = '23514';
    end if;
  end if;
  if new.payment_status = 'paid' then
    if new.invoice_id is null then
      raise exception 'A paid payment must be linked to an invoice.' using errcode = '23514';
    end if;
    if new.amount <= 0 then
      raise exception 'A paid payment must be greater than zero.' using errcode = '23514';
    end if;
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
end $f$;

create or replace function public.record_invoice_payment(p_invoice_id uuid, p_reference text default null)
returns jsonb language plpgsql set search_path to '' as $f$
declare inv public.invoices%rowtype; pay public.payments%rowtype;
begin
  if not public.is_admin() then raise exception 'Admin only' using errcode = '42501'; end if;
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found' using errcode = 'P0002'; end if;
  if inv.status = 'paid' then raise exception 'Invoice % is already paid', inv.invoice_number; end if;
  if inv.status = 'void' then raise exception 'Invoice % is void and cannot be paid', inv.invoice_number; end if;
  if inv.amount <= 0 then raise exception 'Invoice % has no amount to pay', inv.invoice_number; end if;
  perform set_config('sitespring.recording', 'on', true);
  insert into public.payments (project_id, invoice_id, amount, payment_status, external_payment_reference)
  values (inv.project_id, inv.id, inv.amount, 'paid', nullif(left(trim(coalesce(p_reference, '')), 200), ''))
  returning * into pay;
  update public.invoices set status = 'paid', paid_at = now() where id = inv.id returning * into inv;
  perform set_config('sitespring.recording', 'off', true);
  return jsonb_build_object('invoice', to_jsonb(inv), 'payment', to_jsonb(pay));
end $f$;