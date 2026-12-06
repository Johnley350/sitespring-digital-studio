-- TEMPLATE (not a migration; never run automatically). Onboard ONE new client business.
-- Run in the Supabase SQL editor as the Founder, only after the booking migration is applied and you have approved it.
-- 1) Create the owner's login first: Supabase dashboard > Authentication > Users > Add user (email + temporary password).
--    Do NOT give that user the admin role (that would expose CRM, invoices and payments).
-- 2) Replace the values below, then run.
begin;
with b as (
  insert into public.bk_businesses (slug, name, timezone, capacity, slot_minutes, lead_minutes, horizon_days)
  values ('client-slug', 'Client Business Name', 'America/New_York', 1, 30, 60, 60)      -- slug: 3-40 chars, a-z 0-9 hyphen
  returning id)
insert into public.bk_hours (business_id, dow, open_time, close_time)
select b.id, v.dow, v.o::time, v.c::time from b, (values (1,'09:00','17:00'),(2,'09:00','17:00'),(3,'09:00','17:00'),(4,'09:00','17:00'),(5,'09:00','17:00')) as v(dow,o,c);   -- dow 0 = Sunday
insert into public.bk_services (business_id, category, name, price_text, duration_min, sort_order)
select id, 'General', 'Example service', '$50', 60, 1 from public.bk_businesses where slug = 'client-slug';              -- repeat per service
insert into public.bk_members (business_id, user_id, role)                                                                  -- SQL editor has no login token, so add the member directly
select b.id, u.id, 'owner' from public.bk_businesses b join auth.users u on lower(u.email) = lower('owner@client.example') where b.slug = 'client-slug';
commit;
-- Then: put <form data-bk-business="client-slug"> on the client's site (docs/booking/widget-example.html) and have the owner sign in at portal.html.
