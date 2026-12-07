-- ROLLBACK for supabase/migrations/20261209_booking_phase2.sql ONLY (phase 1 stays installed).
-- Removes the audit log, throttle counters, email outbox, invitations, the phase-2 functions and the phase-2 columns.
-- Touches nothing else: no CRM, invoices, payments, PayPal, auth users, and no appointments/services/hours/businesses rows
-- (it only drops the extra COLUMNS on bk_businesses / bk_appointments / bk_members, e.g. consent records and notification settings).
-- No "cascade": if anything else depends on these objects the script fails and changes nothing (single transaction).
-- WARNING: permanently deletes the audit history, queued emails, invitations and the stored consent timestamps. Founder approval required.
-- AFTER running it, re-run supabase/migrations/20261208_booking_multitenant.sql once (it is safe to repeat): that puts back the
-- phase-1 versions of bk_request_appointment and bk_public_catalog that phase 2 replaced.
begin;
drop trigger if exists bk_audit on public.bk_businesses;
drop trigger if exists bk_audit on public.bk_services;
drop trigger if exists bk_audit on public.bk_hours;
drop trigger if exists bk_audit on public.bk_members;
drop trigger if exists bk_audit on public.bk_appointments;
drop trigger if exists bk_notify_ins on public.bk_appointments;
drop trigger if exists bk_notify_upd on public.bk_appointments;
drop index if exists public.bk_appt_biz_date_idx;
drop index if exists public.bk_appt_email_idx;
drop function if exists
  public.bk_request_appointment(text,text,date,time,text,text,text,text,boolean), public.bk_public_catalog(text),
  public.bk__diff(jsonb,jsonb), public.bk__audit_trg(), public.bk__hit(text,integer), public.bk__visitor_key(uuid), public.bk__clean1(text),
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
commit;
-- Then: run 20261208_booking_multitenant.sql again to restore the phase-1 functions.
