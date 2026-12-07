-- ROLLBACK for supabase/migrations/20261208_booking_multitenant.sql
-- Removes ONLY the booking objects (bk_*). It never touches clients, invoices, payments, projects, CRM, PayPal tables,
-- settings, or any auth user. Uses NO "cascade": if anything outside the booking system ever depends on a bk_ object, this
-- script fails loudly and changes nothing (it runs in one transaction) instead of silently deleting more.
--
-- This script also removes the phase-2 objects (20261209) if they exist.
-- WARNING: this PERMANENTLY DELETES every booking-platform row: businesses, members, services, hours and ALL appointments
-- (customer names, emails, phones). Once real clients exist, export their bookings first (Supabase > Table editor > Export CSV).
-- Run only with the Founder's explicit approval. Safe to run twice (uses IF EXISTS).
begin;
-- phase 2 objects first (present only if 20261209_booking_phase2.sql was applied; harmless otherwise)
drop trigger if exists bk_audit on public.bk_businesses;
drop trigger if exists bk_audit on public.bk_services;
drop trigger if exists bk_audit on public.bk_hours;
drop trigger if exists bk_audit on public.bk_members;
drop trigger if exists bk_audit on public.bk_appointments;
drop trigger if exists bk_notify_ins on public.bk_appointments;
drop trigger if exists bk_notify_upd on public.bk_appointments;
drop function if exists
  public.bk_request_appointment(text,text,date,time,text,text,text,text,boolean), public.bk__diff(jsonb,jsonb), public.bk__audit_trg(), public.bk__hit(text,integer), public.bk__visitor_key(uuid), public.bk__clean1(text),
  public.bk__notify_trg(), public.bk_outbox_claim(integer), public.bk_outbox_peek(integer), public.bk_outbox_mark(uuid,boolean,text), public.bk__make_invite(uuid,text,text,integer),
  public.bk_create_invite(uuid,text,text,integer), public.bk_claim_invite(text,text), public.bk_remove_staff(uuid,uuid),
  public.bk_admin_create_business(text,text,text,integer,jsonb,jsonb,text), public.bk_admin_overview(), public.bk__erase(uuid,text,text,integer),
  public.bk_erase_customer(uuid,text), public.bk_anonymize_old(uuid,integer), public.bk_housekeeping(integer);
drop table if exists public.bk_audit_log, public.bk_throttle, public.bk_outbox, public.bk_invites;
alter table if exists public.bk_businesses
  drop column if exists notify_email, drop column if exists notifications_enabled, drop column if exists privacy_url, drop column if exists terms_url,
  drop column if exists require_consent, drop column if exists notice_version, drop column if exists max_requests_per_hour, drop column if exists max_requests_per_ip_hour;
alter table if exists public.bk_appointments drop column if exists consent_at, drop column if exists consent_version;
alter table if exists public.bk_members drop column if exists label;
drop table if exists public.bk_appointments, public.bk_services, public.bk_hours, public.bk_members, public.bk_businesses;
drop function if exists
  public.bk_is_member(uuid), public.bk_is_owner(uuid), public.bk_businesses_guard(), public.bk__slots(uuid,date,uuid,uuid),
  public.bk_public_catalog(text), public.bk_available_slots(text,date,text,uuid),
  public.bk_request_appointment(text,text,date,time,text,text,text,text),
  public.bk_admin_set_status(uuid,text,text), public.bk_admin_reschedule(uuid,date,time,text),
  public.bk_add_member(uuid,text,text), public.bk_remove_member(uuid,uuid), public.bk_list_members(uuid);
commit;
-- After running, confirm: select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'bk\_%';  -- expect 0
