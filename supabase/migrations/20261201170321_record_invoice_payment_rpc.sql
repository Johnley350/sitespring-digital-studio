-- Atomic "mark invoice paid": inserts the payment and updates the invoice in ONE transaction.
-- SECURITY INVOKER: runs as the caller, so existing row-level security still applies.
-- Additive only: a new function; no table, policy, or data is changed.
create or replace function public.record_invoice_payment(p_invoice_id uuid, p_reference text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  inv public.invoices%rowtype;
  pay public.payments%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Admin only' using errcode = '42501';
  end if;

  -- Lock the invoice row so two simultaneous requests cannot both record a payment.
  select * into inv from public.invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if inv.status = 'paid' then
    raise exception 'Invoice % is already paid', inv.invoice_number;
  end if;
  if inv.status = 'void' then
    raise exception 'Invoice % is void and cannot be paid', inv.invoice_number;
  end if;

  insert into public.payments (project_id, invoice_id, amount, payment_status, external_payment_reference)
  values (inv.project_id, inv.id, inv.amount, 'paid', nullif(left(trim(coalesce(p_reference, '')), 200), ''))
  returning * into pay;

  update public.invoices set status = 'paid', paid_at = now()
  where id = inv.id
  returning * into inv;

  return jsonb_build_object('invoice', to_jsonb(inv), 'payment', to_jsonb(pay));
end;
$$;

revoke all on function public.record_invoice_payment(uuid, text) from public, anon;
grant execute on function public.record_invoice_payment(uuid, text) to authenticated;