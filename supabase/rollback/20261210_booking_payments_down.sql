-- ROLLBACK for supabase/migrations/20261210_booking_payments.sql ONLY (phases 1 and 2 stay installed).
-- Removes booking deposits: the settings, payment/refund/event/token tables, the deposit functions and triggers, and the extra columns.
-- Touches nothing else: no CRM, invoices, payments, invoice-PayPal tables, auth users, and no businesses/services/hours/appointments rows
-- (it only drops the extra COLUMNS: bk_services.deposit_cents and bk_appointments.deposit_cents / payment_status / paid_at).
-- No "cascade": if anything else depends on these objects the script fails and changes nothing (single transaction).
-- WARNING: permanently deletes payment, refund and PayPal event RECORDS (accounting history). The script REFUSES to run when any real payment
-- exists, unless you first export them (see docs/booking/PAYPAL_BOOKING_PAYMENTS.md, "Backup before rollback") and then, in the same SQL editor
-- session, run:   select set_config('bk.i_have_exported_payments', 'yes', false);
-- It never refunds or contacts PayPal: money already taken stays taken. Founder approval required.
begin;
do $$ begin
  if to_regclass('public.bk_payments') is not null
     and exists (select 1 from public.bk_payments where status <> 'created' and status <> 'failed')
     and coalesce(current_setting('bk.i_have_exported_payments', true), '') <> 'yes' then
    raise exception 'REFUSED: real payments exist. Export public.bk_payments, public.bk_refunds and public.bk_paypal_events first, then run: select set_config(''bk.i_have_exported_payments'', ''yes'', false);';
  end if;
end $$;
drop trigger if exists bk_deposit_ins on public.bk_appointments;
drop trigger if exists bk_deposit_tok on public.bk_appointments;
drop function if exists
  public.bk__deposit_trg(), public.bk__deposit_tok_trg(), public.bk_deposit_info(text), public.bk_pay_token(text,text), public.bk_pay_get(text),
  public.bk_pay_order_created(text,text), public.bk_pay_order(text), public.bk_pay_fail(text,text), public.bk_pay_record(text,text,integer,text),
  public.bk_pay_can_refund(uuid,boolean,uuid), public.bk_pay_refund_reserve(uuid,integer), public.bk_pay_refund_recorded(text,text,integer),
  public.bk_pay_refund_release(uuid,integer), public.bk_pay_expire_unpaid();
drop table if exists public.bk_refunds, public.bk_paypal_events, public.bk_pay_tokens, public.bk_payments, public.bk_pay_settings;
alter table if exists public.bk_appointments drop column if exists deposit_cents, drop column if exists payment_status, drop column if exists paid_at;
alter table if exists public.bk_services drop column if exists deposit_cents;
commit;
