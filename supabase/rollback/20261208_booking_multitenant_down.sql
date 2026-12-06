-- ROLLBACK for supabase/migrations/20261208_booking_multitenant.sql
-- Removes ONLY the booking objects (bk_*). It never touches clients, invoices, payments, projects, CRM, PayPal tables,
-- settings, or any auth user. Uses NO "cascade": if anything outside the booking system ever depends on a bk_ object, this
-- script fails loudly and changes nothing (it runs in one transaction) instead of silently deleting more.
--
-- WARNING: this PERMANENTLY DELETES every booking-platform row: businesses, members, services, hours and ALL appointments
-- (customer names, emails, phones). Once real clients exist, export their bookings first (Supabase > Table editor > Export CSV).
-- Run only with the Founder's explicit approval. Safe to run twice (uses IF EXISTS).
begin;
drop table if exists public.bk_appointments, public.bk_services, public.bk_hours, public.bk_members, public.bk_businesses;
drop function if exists
  public.bk_is_member(uuid), public.bk_is_owner(uuid), public.bk_businesses_guard(), public.bk__slots(uuid,date,uuid,uuid),
  public.bk_public_catalog(text), public.bk_available_slots(text,date,text,uuid),
  public.bk_request_appointment(text,text,date,time,text,text,text,text),
  public.bk_admin_set_status(uuid,text,text), public.bk_admin_reschedule(uuid,date,time,text),
  public.bk_add_member(uuid,text,text), public.bk_remove_member(uuid,uuid), public.bk_list_members(uuid);
commit;
-- After running, confirm: select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%';  -- expect 0
