\set ON_ERROR_STOP off
-- Every booking in this suite comes from one test client address (the platform gateway supplies one; the booking functions fail closed without it).
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.30"}', false);
create schema if not exists t;
drop table if exists t.results, t.ctx cascade;
create table t.results (n serial, name text, ok boolean, detail text);
create table t.ctx (k text primary key, v text);
grant usage on schema t to anon, authenticated; grant select on t.ctx to anon, authenticated;
create function t.rec(p_name text, p_ok boolean, p_detail text default '') returns void language sql security definer as $$ insert into t.results(name, ok, detail) values (p_name, coalesce(p_ok,false), p_detail) $$;
create function t.sv(q text) returns text language plpgsql security definer as $$ declare r text; begin execute q into r; return r; end $$;
create function t.err(q text) returns text language plpgsql as $$ begin execute q; return 'OK'; exception when others then return sqlerrm; end $$;
create function t.n(q text) returns int language plpgsql as $$ declare r int; begin execute 'select count(*) from ('||q||') x' into r; return r; exception when others then return -1; end $$;
create function t.rows(q text) returns int language plpgsql as $$ declare r int; begin execute q; get diagnostics r = row_count; return r; exception when others then return -1; end $$;
create function t.c(k text) returns text language sql stable as $$ select v from t.ctx where t.ctx.k = $1 $$;
create function t.as_user(uid text, adm boolean default false) returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', case when uid is null then '{}' else json_build_object('sub', uid, 'role','authenticated','app_metadata', case when adm then json_build_object('role','admin') else json_build_object('provider','email') end)::text end, true);
  execute 'set local role ' || case when uid is null then 'anon' else 'authenticated' end; end $$;
grant execute on function t.rec(text,boolean,text), t.sv(text), t.err(text), t.n(text), t.rows(text), t.c(text), t.as_user(text,boolean) to anon, authenticated;

-- ===== fixtures (superuser) =====
do $$
declare fid uuid; oa uuid; sa uuid; ob uuid; sb uuid; nn uuid; a uuid; b uuid; d date;
begin
  insert into auth.users(email) values ('founder@sitespring.test') returning id into fid;
  insert into auth.users(email) values ('owner.a@lumen.test') returning id into oa;
  insert into auth.users(email) values ('staff.a@lumen.test') returning id into sa;
  insert into auth.users(email) values ('owner.b@bella.test') returning id into ob;
  insert into auth.users(email) values ('staff.b@bella.test') returning id into sb;
  insert into auth.users(email) values ('nobody@x.test') returning id into nn;
  select id into a from public.bk_businesses where slug='lumen-lace';
  insert into public.bk_businesses(slug,name,timezone,capacity) values ('bella-barbers','Bella Barbers (test)','America/Chicago',1) returning id into b;
  insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order) values
    (b,'Cuts','Haircut','$30',60,1),(b,'Cuts','Beard trim','$15',30,2),(b,'Nails','Gel manicure','$99',45,3);
  insert into public.bk_hours(business_id,dow,open_time,close_time) select b, g, '10:00','18:00' from generate_series(0,6) g;
  insert into public.bk_members values (a,oa,'owner'),(a,sa,'staff'),(b,ob,'owner'),(b,sb,'staff');
  d := current_date + 3 + ((3 - extract(dow from current_date + 3)::int + 7) % 7);   -- a Wednesday, 3-9 days out
  update public.bk_businesses set require_consent = false, booking_enabled = true, max_requests_per_ip_hour = 100;   -- every booking here comes from one test address, so its per-address cap is raised (throttling is tested in phase2.sql). phase-1 era tests book without consent; consent is tested in phase2.sql. The demo is seeded closed, so the suite opens every business explicitly.
  insert into t.ctx values ('fid',fid::text),('oa',oa::text),('sa',sa::text),('ob',ob::text),('sb',sb::text),('nn',nn::text),('A',a::text),('B',b::text),('d',d::text);
end $$;

-- ===== 1. anon: no table access; only the three public RPCs =====
do $$ declare tb text; begin
  perform t.as_user(null);
  foreach tb in array array['bk_businesses','bk_members','bk_services','bk_hours','bk_appointments'] loop
    perform t.rec('anon cannot SELECT '||tb, t.n('select * from public.'||tb) = -1);
    perform t.rec('anon cannot INSERT into '||tb, t.err('insert into public.'||tb||' default values') like '%permission denied%');
  end loop;
  perform t.rec('anon cannot call admin set_status', t.err('select public.bk_admin_set_status(gen_random_uuid(),''approved'')') like '%permission denied%');
  perform t.rec('anon cannot call internal slot engine', t.err('select * from public.bk__slots(gen_random_uuid(),current_date,gen_random_uuid(),null)') like '%permission denied%');
  perform t.rec('anon cannot call add_member/list_members', t.err('select public.bk_add_member(gen_random_uuid(),''x@y.zz'',''owner'')') like '%permission denied%' and t.err('select * from public.bk_list_members(gen_random_uuid())') like '%permission denied%');
  perform t.rec('anon cannot read existing CRM/invoice/payment tables', t.n('select * from public.clients') = -1 and t.n('select * from public.invoices') = -1 and t.n('select * from public.payments') = -1);
  reset role;
end $$;

-- ===== 2. public catalog is per business =====
do $$ declare ca jsonb; cb jsonb; begin
  perform t.as_user(null);
  ca := public.bk_public_catalog('lumen-lace'); cb := public.bk_public_catalog('bella-barbers');
  perform t.rec('catalog A has 20 Lumen services', jsonb_array_length(ca->'services') = 20);
  perform t.rec('catalog B has only its 3 services', jsonb_array_length(cb->'services') = 3 and not (cb::text like '%Balayage%'));
  perform t.rec('catalog A does not leak B services', not (ca::text like '%Beard trim%' or ca::text like '%Haircut%'));
  perform t.rec('same service name, different price per business', (select s->>'price' from jsonb_array_elements(ca->'services') s where s->>'name'='Gel manicure') = '$45'
                                                              and (select s->>'price' from jsonb_array_elements(cb->'services') s where s->>'name'='Gel manicure') = '$99');
  perform t.rec('unknown business slug returns null', public.bk_public_catalog('nope-nope') is null);
  perform t.rec('catalog exposes no ids/emails', not (ca::text ~* 'business_id|email|"id"'));
  reset role;
end $$;

-- ===== 3. public booking: scoped to one business =====
do $$ declare d date := t.c('d')::date; r jsonb; e text; begin
  perform t.as_user(null);
  r := public.bk_request_appointment('lumen-lace','Gel manicure',d,'10:00','Ann Test','ann@x.test','407-555-0100','n');
  perform t.rec('A booking accepted as pending with ref', r->>'ref_code' is not null and r->>'status'='pending' and r->>'price'='$45', r::text);
  r := public.bk_request_appointment('bella-barbers','Gel manicure',d,'10:00','Bob Test','bob@x.test','312-555-0100');
  perform t.rec('B booking uses B price for same-named service', r->>'price'='$99' and r->>'status'='pending', r::text);
  perform t.rec('A service name not bookable at B', t.err('select public.bk_request_appointment(''bella-barbers'',''Balayage'','''||d||''',''11:00'',''Cy Test'',''c@x.test'',''3125550101'')') like '%INVALID_SERVICE%');
  perform t.rec('B service name not bookable at A', t.err('select public.bk_request_appointment(''lumen-lace'',''Haircut'','''||d||''',''11:00'',''Cy Test'',''c@x.test'',''3125550101'')') like '%INVALID_SERVICE%');
  perform t.rec('unknown business rejected', t.err('select public.bk_request_appointment(''ghost-biz'',''Haircut'','''||d||''',''11:00'',''Cy Test'',''c@x.test'',''3125550101'')') like '%BOOKING_CLOSED%');
  perform t.rec('slots for A service name via B slug = none', (select count(*) from public.bk_available_slots('bella-barbers', d, 'Balayage')) = 0);
  perform t.rec('anon p_exclude is ignored', (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure', gen_random_uuid())) = (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure')));
  reset role;
  insert into t.ctx select 'apptA', id::text from public.bk_appointments where customer_name='Ann Test';
  insert into t.ctx select 'apptB', id::text from public.bk_appointments where customer_name='Bob Test';
  perform t.rec('rows stored under the right business', t.sv('select business_id::text from public.bk_appointments where customer_name=''Ann Test''') = t.c('A')
                                                     and t.sv('select business_id::text from public.bk_appointments where customer_name=''Bob Test''') = t.c('B'));
  perform t.rec('DB rejects appointment pointing at another business''s service', t.err('insert into public.bk_appointments(business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone) select '''||t.c('A')||''', id, name, price_text, 30, current_date+5, ''10:00'', ''Zed Test'',''z@x.test'',''3125550102'' from public.bk_services where business_id='''||t.c('B')||''' limit 1') like '%violates foreign key%');
end $$;

-- ===== 4. Business A owner vs Business B data =====
do $$ declare d date := t.c('d')::date; bA text := t.c('A'); bB text := t.c('B'); idB text := t.c('apptB'); idA text := t.c('apptA'); svcB text; before_status text; r int; begin
  svcB := t.sv('select id::text from public.bk_services where business_id='''||bB||''' and name=''Haircut''');
  perform t.as_user(t.c('oa'));
  perform t.rec('ownerA READ: sees A rows, zero B rows (appointments)', t.n('select 1 from public.bk_appointments') = 1 and t.n('select 1 from public.bk_appointments where business_id='''||bB||'''') = 0);
  perform t.rec('ownerA READ: zero B business/services/hours/members', t.n('select 1 from public.bk_businesses where id='''||bB||'''')=0 and t.n('select 1 from public.bk_services where business_id='''||bB||'''')=0
        and t.n('select 1 from public.bk_hours where business_id='''||bB||'''')=0 and t.n('select 1 from public.bk_members where business_id='''||bB||'''')=0);
  perform t.rec('ownerA sees own members only', t.n('select 1 from public.bk_members') = 2);
  perform t.rec('ownerA CREATE: cannot insert service into B', t.err('insert into public.bk_services(business_id,category,name,price_text,duration_min) values ('''||bB||''',''x'',''Hack'',''$1'',30)') like '%row-level security%');
  perform t.rec('ownerA CREATE: cannot insert hours into B', t.err('insert into public.bk_hours values ('''||bB||''',1,''09:00'',''10:00'')') like '%row-level security%');
  perform t.rec('ownerA CREATE: cannot insert appointment directly', t.err('insert into public.bk_appointments(business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone) values ('''||bA||''','''||svcB||''',''x'',''$1'',30,current_date+5,''10:00'',''Zed Test'',''z@x.test'',''3125550102'')') like '%permission denied%');
  perform t.rec('ownerA CREATE: cannot create a business', t.err('insert into public.bk_businesses(slug,name) values (''evil-biz'',''Evil'')') like '%row-level security%');
  perform t.rec('ownerA CREATE: cannot add self to B via members table', t.err('insert into public.bk_members values ('''||bB||''','''||t.c('oa')||''',''owner'')') like '%permission denied%');
  perform t.rec('ownerA CREATE: cannot add member to B via RPC', t.err('select public.bk_add_member('''||bB||''',''owner.a@lumen.test'',''owner'')') like '%FORBIDDEN%');
  perform t.rec('ownerA READ: cannot list B members', t.err('select * from public.bk_list_members('''||bB||''')') like '%FORBIDDEN%');
  perform t.rec('ownerA: cannot remove B member', t.err('select public.bk_remove_member('''||bB||''','''||t.c('ob')||''')') like '%FORBIDDEN%');
  perform t.rec('ownerA MODIFY: direct UPDATE of B appointment denied', t.err('update public.bk_appointments set status=''cancelled'' where id='''||idB||'''') like '%permission denied%');
  perform t.rec('ownerA MODIFY: direct UPDATE of A appointment also denied (RPC only)', t.err('update public.bk_appointments set status=''approved'' where id='''||idA||'''') like '%permission denied%');
  perform t.rec('ownerA MODIFY: B service price untouched (0 rows)', t.rows('update public.bk_services set price_text=''$0'' where business_id='''||bB||'''') = 0);
  perform t.rec('ownerA MODIFY: cannot rename/modify B business (0 rows)', t.rows('update public.bk_businesses set name=''Pwned'' where id='''||bB||'''') = 0);
  perform t.rec('ownerA MODIFY: B hours untouched (0 rows)', t.rows('update public.bk_hours set open_time=''00:00'' where business_id='''||bB||'''') = 0);
  perform t.rec('ownerA MODIFY: cannot move A service into B', t.err('update public.bk_services set business_id='''||bB||''' where business_id='''||bA||''' and name=''Balayage''') like '%row-level security%');
  perform t.rec('ownerA DELETE: B appointment / service / hours (0 rows)', t.rows('delete from public.bk_appointments where id='''||idB||'''') = 0 and t.rows('delete from public.bk_services where business_id='''||bB||'''') = 0 and t.rows('delete from public.bk_hours where business_id='''||bB||'''') = 0);
  perform t.rec('ownerA CANCEL B appointment via RPC = NOT_FOUND', t.err('select public.bk_admin_set_status('''||idB||''',''cancelled'')') like '%NOT_FOUND%');
  perform t.rec('ownerA APPROVE B appointment via RPC = NOT_FOUND', t.err('select public.bk_admin_set_status('''||idB||''',''approved'')') like '%NOT_FOUND%');
  perform t.rec('ownerA RESCHEDULE B appointment via RPC = NOT_FOUND', t.err('select public.bk_admin_reschedule('''||idB||''','''||d||''',''15:00'')') like '%NOT_FOUND%');
  perform t.rec('ownerA p_exclude cannot unlock B slot', (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure', idB::uuid)) = (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure')));
  perform t.rec('ownerA cannot read existing CRM/finance tables (0 rows) nor write', t.n('select 1 from public.clients')=0 and t.n('select 1 from public.invoices')=0 and t.n('select 1 from public.payments')=0 and t.n('select 1 from public.settings')=0
                 and t.err((select case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='clients' and column_name='data') then 'insert into public.clients(data) values (''x'')' else 'insert into public.clients(full_name,email) values (''x'',''x@x.test'')' end)) like '%row-level security%');
  reset role;
  perform t.rec('B data completely unchanged after all attacks', t.sv('select status||price_text||service_name from public.bk_appointments where id='''||idB||'''') = 'pending$99Gel manicure'
       and t.sv('select count(*)::text from public.bk_services where business_id='''||bB||'''') = '3' and t.sv('select name from public.bk_businesses where id='''||bB||'''') = 'Bella Barbers (test)'
       and t.sv('select count(*)::text from public.bk_hours where business_id='''||bB||'''') = '7');
end $$;

-- ===== 5. owner settings allowed; identity/kill-switch Founder-only; owner A manages A =====
do $$ declare bA text := t.c('A'); idA text := t.c('apptA'); d date := t.c('d')::date; r jsonb; begin
  perform t.as_user(t.c('oa'));
  perform t.rec('ownerA can edit own settings', t.rows('update public.bk_businesses set capacity=2, lead_minutes=60 where id='''||bA||'''') = 1);
  perform t.rec('ownerA cannot change own slug', t.err('update public.bk_businesses set slug=''new-slug'' where id='''||bA||'''') like '%FORBIDDEN%');
  perform t.rec('ownerA cannot change own status (pause/unpause)', t.err('update public.bk_businesses set status=''paused'' where id='''||bA||'''') like '%FORBIDDEN%');
  perform t.rec('owner invalid timezone rejected', t.err('update public.bk_businesses set timezone=''Mars/Olympus'' where id='''||bA||'''') like '%INVALID_TIMEZONE%');
  perform t.rec('ownerA can edit own service price', t.rows('update public.bk_services set price_text=''$47'' where business_id='''||bA||''' and name=''Gel manicure''') = 1);
  perform t.rec('ownerA can add own service', t.rows('insert into public.bk_services(business_id,category,name,price_text,duration_min) values ('''||bA||''',''Nails'',''Nail art'',''$20'',30)') = 1);
  perform t.rec('ownerA sees own appointment with customer info', t.n('select 1 from public.bk_appointments where customer_email=''ann@x.test'' and customer_phone=''407-555-0100''') = 1);
  r := public.bk_admin_set_status(idA::uuid, 'approved', 'see you then');
  perform t.rec('ownerA approves own request', r->>'status'='approved');
  r := public.bk_admin_reschedule(idA::uuid, d, '14:00');
  perform t.rec('ownerA reschedules own request (history kept)', r->>'status'='rescheduled' and r->>'time'='14:00:00', r::text);
  perform t.rec('reschedule into unavailable time refused', t.err('select public.bk_admin_reschedule('''||idA||''','''||(d+5)||''',''03:00'')') like '%SLOT_UNAVAILABLE%');
  perform t.rec('invalid transition refused (rescheduled -> rejected)', t.err('select public.bk_admin_set_status('''||idA||''',''rejected'')') like '%INVALID_TRANSITION%');
  perform t.rec('member management is Founder-only: ownerA cannot list/add/remove even in OWN business',
     t.err('select * from public.bk_list_members('''||bA||''')') like '%FORBIDDEN%' and t.err('select public.bk_add_member('''||bA||''',''staff.b@bella.test'',''staff'')') like '%FORBIDDEN%'
     and t.err('select public.bk_remove_member('''||bA||''','''||t.c('sa')||''')') like '%FORBIDDEN%');
  perform t.rec('NO account enumeration: known and unknown emails give the IDENTICAL error to an owner',
     t.err('select public.bk_add_member('''||bA||''',''owner.b@bella.test'',''staff'')') = t.err('select public.bk_add_member('''||bA||''',''no-such-person@nowhere.test'',''staff'')')
     and t.err('select public.bk_add_member('''||bA||''',''no-such-person@nowhere.test'',''staff'')') like '%FORBIDDEN%');
  perform t.rec('owner membership table view unchanged (still own business only)', t.n('select 1 from public.bk_members') = 2);
  reset role;
  perform t.rec('orig date/time preserved after reschedule', t.sv('select orig_time::text from public.bk_appointments where id='''||idA||'''') = '10:00:00');
  perform t.rec('AUDIT: reschedule by ownerA recorded status_changed_by = ownerA', t.sv('select status_changed_by::text from public.bk_appointments where id='''||idA||'''') = t.c('oa'));
  perform t.rec('membership unchanged by the attempts', t.sv('select count(*)::text from public.bk_members where business_id='''||bA||'''') = '2');
end $$;

-- ===== 6. staff: appointments yes; services/settings/members/delete no; still no cross-business =====
do $$ declare bA text := t.c('A'); bB text := t.c('B'); idA text := t.c('apptA'); idB text := t.c('apptB'); begin
  perform t.as_user(t.c('sa'));
  perform t.rec('staffA reads A appointments only', t.n('select 1 from public.bk_appointments')=1);
  perform t.rec('staffA can complete A appointment', public.bk_admin_set_status(idA::uuid,'completed')->>'status'='completed');
  perform t.rec('staffA cannot touch B appointment', t.err('select public.bk_admin_set_status('''||idB||''',''cancelled'')') like '%NOT_FOUND%');
  perform t.rec('staffA cannot edit services/hours/settings', t.rows('update public.bk_services set price_text=''$1'' where business_id='''||bA||'''')=0
        and t.rows('update public.bk_hours set open_time=''00:00'' where business_id='''||bA||'''')=0 and t.rows('update public.bk_businesses set capacity=9 where id='''||bA||'''')=0);
  perform t.rec('staffA cannot delete appointments', t.rows('delete from public.bk_appointments where business_id='''||bA||'''')=0);
  perform t.rec('staffA cannot add/list members', t.err('select public.bk_add_member('''||bA||''',''staff.b@bella.test'',''staff'')') like '%FORBIDDEN%' and t.err('select * from public.bk_list_members('''||bA||''')') like '%FORBIDDEN%');
  perform t.rec('staffA sees only own membership row', t.n('select 1 from public.bk_members')=1);
  perform t.rec('staffA blocked from CRM/finance', t.n('select 1 from public.clients')=0 and t.n('select 1 from public.payments')=0);
  reset role;
end $$;

-- ===== 7. B owner/staff cannot touch A; no-membership user sees nothing =====
do $$ declare bA text := t.c('A'); bB text := t.c('B'); idA text := t.c('apptA'); d date := t.c('d')::date; begin
  perform t.as_user(t.c('ob'));
  perform t.rec('ownerB sees only B', t.n('select 1 from public.bk_appointments where business_id='''||bA||'''')=0 and t.n('select 1 from public.bk_appointments')=1 and t.n('select 1 from public.bk_businesses')=1);
  perform t.rec('ownerB cannot read A customer info', t.n('select 1 from public.bk_appointments where customer_email=''ann@x.test''')=0);
  perform t.rec('ownerB cannot cancel/approve/reschedule A', t.err('select public.bk_admin_set_status('''||idA||''',''cancelled'')') like '%NOT_FOUND%' and t.err('select public.bk_admin_reschedule('''||idA||''','''||d||''',''16:00'')') like '%NOT_FOUND%');
  perform t.rec('ownerB cannot change A service/settings', t.rows('update public.bk_services set price_text=''$0'' where business_id='''||bA||'''')=0 and t.rows('update public.bk_businesses set capacity=1 where id='''||bA||'''')=0);
  perform t.rec('ownerB cannot add self to A', t.err('select public.bk_add_member('''||bA||''',''owner.b@bella.test'',''owner'')') like '%FORBIDDEN%');
  perform t.rec('ownerB p_exclude works on own business only', (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure', t.c('apptB')::uuid)) > (select count(*) from public.bk_available_slots('bella-barbers', d, 'Gel manicure')));
  perform t.as_user(t.c('nn'));
  perform t.rec('no-membership user: sees nothing anywhere', t.n('select 1 from public.bk_appointments')=0 and t.n('select 1 from public.bk_businesses')=0 and t.n('select 1 from public.bk_services')=0 and t.n('select 1 from public.bk_members')=0);
  perform t.rec('no-membership user: admin RPCs NOT_FOUND / FORBIDDEN', t.err('select public.bk_admin_set_status('''||idA||''',''cancelled'')') like '%NOT_FOUND%' and t.err('select public.bk_add_member('''||bA||''',''nobody@x.test'',''owner'')') like '%FORBIDDEN%');
  perform t.rec('no-membership user: still can book publicly', public.bk_request_appointment('bella-barbers','Beard trim',d,'12:00','Dee Test','dee@x.test','3125550103')->>'status'='pending');
  reset role;
end $$;

-- ===== 8. forged admin claims =====
do $$ declare bA text := t.c('A'); begin
  perform set_config('request.jwt.claims', json_build_object('sub', t.c('nn'), 'user_metadata', json_build_object('role','admin'), 'app_metadata', json_build_object('provider','email'))::text, true);
  execute 'set local role authenticated';
  perform t.rec('user_metadata role=admin does NOT grant access', t.n('select 1 from public.bk_appointments')=0 and t.n('select 1 from public.clients')=0 and t.err('select public.bk_add_member('''||bA||''',''nobody@x.test'',''owner'')') like '%FORBIDDEN%');
  reset role;
end $$;

-- ===== 9. Founder: platform-wide =====
do $$ declare bA text := t.c('A'); bB text := t.c('B'); idB text := t.c('apptB'); d date := t.c('d')::date; r jsonb; begin
  perform t.as_user(t.c('fid'), true);
  perform t.rec('Founder sees both businesses + all appointments', t.n('select 1 from public.bk_businesses')=2 and t.n('select 1 from public.bk_appointments where business_id='''||bA||'''')>=1 and t.n('select 1 from public.bk_appointments where business_id='''||bB||'''')>=1);
  perform t.rec('Founder approves B appointment', public.bk_admin_set_status(idB::uuid,'approved')->>'status'='approved');
  perform t.rec('Founder reschedules B appointment', public.bk_admin_reschedule(idB::uuid, d, '13:00')->>'status'='rescheduled');
  perform t.rec('Founder creates a new business', t.rows('insert into public.bk_businesses(slug,name) values (''new-client-co'',''New Client Co'')')=1);
  perform t.rec('Founder pauses a business', t.rows('update public.bk_businesses set status=''paused'' where slug=''new-client-co''')=1);
  perform t.rec('Founder adds owner to new business', public.bk_add_member((select id from public.bk_businesses where slug='new-client-co'), 'owner.b@bella.test', 'owner')->>'role'='owner');
  perform t.rec('Founder can still read CRM/finance', t.n('select 1 from public.clients')=1 and t.n('select 1 from public.invoices')=1 and t.n('select 1 from public.payments')=1);
  perform t.rec('Founder: add_member for unknown user = USER_NOT_FOUND (Founder may know)', t.err('select public.bk_add_member('''||bA||''',''ghost@nowhere.test'',''staff'')') like '%USER_NOT_FOUND%');
  perform t.rec('Founder lists members of any business with emails', (select count(*) from public.bk_list_members(bA::uuid) where email like '%@lumen.test') = 2);
  perform t.rec('Founder removes a member', public.bk_remove_member(bA::uuid, t.c('sa')::uuid)->>'removed' = 'true' and t.sv('select count(*)::text from public.bk_members where business_id='''||bA||'''') = '1');
  perform t.rec('Founder re-adds the member', public.bk_add_member(bA::uuid, 'staff.a@lumen.test', 'staff')->>'role' = 'staff');
  perform t.rec('AUDIT: Founder reschedule recorded status_changed_by = Founder', t.sv('select status_changed_by::text from public.bk_appointments where id='''||idB||'''') = t.c('fid'));
  reset role;
end $$;

-- ===== 10. per-business limits, capacity, pause switches =====
do $$ declare d date := t.c('d')::date + 1; bA text := t.c('A'); bB text := t.c('B'); begin
  perform t.as_user(null);
  -- capacity: A (2) takes two at same time, third refused; B (1) takes one, second refused
  perform public.bk_request_appointment('lumen-lace','Brow tint',d,'09:00','P1 Test','p1@x.test','4075550111');
  perform public.bk_request_appointment('lumen-lace','Brow tint',d,'09:00','P2 Test','p2@x.test','4075550112');
  perform t.rec('A capacity 2: third at same time refused', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:00'',''P3 Test'',''p3@x.test'',''4075550113'')') like '%SLOT_UNAVAILABLE%');
  perform public.bk_request_appointment('bella-barbers','Beard trim',d,'10:00','Q1 Test','q1@x.test','3125550111');
  perform t.rec('B capacity 1: second at same time refused', t.err('select public.bk_request_appointment(''bella-barbers'',''Beard trim'','''||d||''',''10:00'',''Q2 Test'',''q2@x.test'',''3125550112'')') like '%SLOT_UNAVAILABLE%');
  perform t.rec('B full at 10:00 does not block A at 10:00', public.bk_request_appointment('lumen-lace','Brow tint',d,'10:00','P4 Test','p4@x.test','4075550114')->>'status'='pending');
  -- per-email cap is per business
  perform public.bk_request_appointment('lumen-lace','Classic manicure',d,'11:00','Rep Test','rep@x.test','4075550115');
  perform public.bk_request_appointment('lumen-lace','Classic manicure',d,'12:00','Rep Test','rep@x.test','4075550115');
  perform public.bk_request_appointment('lumen-lace','Classic manicure',d,'13:00','Rep Test','rep@x.test','4075550115');
  perform t.rec('A: 4th pending for same email refused', t.err('select public.bk_request_appointment(''lumen-lace'',''Classic manicure'','''||d||''',''15:00'',''Rep Test'',''rep@x.test'',''4075550115'')') like '%TOO_MANY_REQUESTS%');
  perform t.rec('same email still accepted at B (cap is per business)', public.bk_request_appointment('bella-barbers','Beard trim',d,'14:00','Rep Test','rep@x.test','3125550115')->>'status'='pending');
  reset role;
  -- global pending ceiling is per business
  update public.bk_businesses set max_pending_total = (select count(*) from public.bk_appointments where business_id = bB::uuid and status='pending') where id = bB::uuid;
  perform t.as_user(null);
  perform t.rec('B at its pending ceiling => BOOKING_BUSY', t.err('select public.bk_request_appointment(''bella-barbers'',''Beard trim'','''||d||''',''16:00'',''Z Test'',''z9@x.test'',''3125550119'')') like '%BOOKING_BUSY%');
  perform t.rec('A unaffected by B ceiling', public.bk_request_appointment('lumen-lace','Brow tint',d,'15:00','Y Test','y9@x.test','4075550119')->>'status'='pending');
  reset role;
  -- switches
  update public.bk_businesses set booking_enabled=false where id=bB::uuid;
  perform t.as_user(null);
  perform t.rec('B booking_enabled=false: no booking, catalog empty, A still works', t.err('select public.bk_request_appointment(''bella-barbers'',''Beard trim'','''||d||''',''17:00'',''Z Test'',''z8@x.test'',''3125550118'')') like '%BOOKING_CLOSED%'
        and jsonb_array_length(public.bk_public_catalog('bella-barbers')->'services')=0 and (public.bk_public_catalog('bella-barbers')->'business'->>'enabled')='false' and (public.bk_public_catalog('lumen-lace')->'business'->>'enabled')='true');
  reset role;
  update public.bk_businesses set status='paused' where id=bB::uuid;
  perform t.as_user(null);
  perform t.rec('B status=paused: catalog null, booking closed', public.bk_public_catalog('bella-barbers') is null and t.err('select public.bk_request_appointment(''bella-barbers'',''Beard trim'','''||d||''',''17:00'',''Z Test'',''z8@x.test'',''3125550118'')') like '%BOOKING_CLOSED%');
  perform t.as_user(t.c('ob'));
  perform t.rec('paused B: its owner can still see own bookings', t.n('select 1 from public.bk_appointments')>=1);
  reset role;
end $$;

-- ===== 11. validation =====
do $$ declare d date := t.c('d')::date + 2; begin
  perform t.as_user(null);
  perform t.rec('invalid name', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:00'',''A'',''a@x.test'',''4075550100'')') like '%INVALID_NAME%');
  perform t.rec('invalid email', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:00'',''Al Test'',''nope'',''4075550100'')') like '%INVALID_EMAIL%');
  perform t.rec('invalid phone', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:00'',''Al Test'',''a@x.test'',''12'')') like '%INVALID_PHONE%');
  perform t.rec('notes too long', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:00'',''Al Test'',''a@x.test'',''4075550100'','''||repeat('x',501)||''')') like '%INVALID_NOTES%');
  perform t.rec('past date refused', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||(current_date-1)||''',''09:00'',''Al Test'',''a@x.test'',''4075550100'')') like '%SLOT_UNAVAILABLE%');
  perform t.rec('beyond horizon refused', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||(current_date+90)||''',''09:00'',''Al Test'',''a@x.test'',''4075550100'')') like '%SLOT_UNAVAILABLE%');
  perform t.rec('off-grid time refused', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||d||''',''09:10'',''Al Test'',''a@x.test'',''4075550100'')') like '%SLOT_UNAVAILABLE%');
  perform t.rec('closed day (Monday) refused for A, open for B', t.err('select public.bk_request_appointment(''lumen-lace'',''Brow tint'','''||(d + ((1 - extract(dow from d)::int + 7) % 7))||''',''10:00'',''Al Test'',''a@x.test'',''4075550100'')') like '%SLOT_UNAVAILABLE%');
  reset role;
end $$;

-- ===== 12. schema-level guarantees =====
do $$ begin
  perform t.rec('every bk_ table has RLS enabled', (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%' and rowsecurity) = (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%') and (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%') >= 5);
  perform t.rec('anon holds no table privileges on bk_ tables', (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name like 'bk\_%' and grantee in ('anon','PUBLIC')) = 0);
  perform t.rec('no bk_ table lacks business_id (except businesses itself)', (select count(*) from information_schema.columns c where table_schema='public' and table_name like 'bk\_%' and table_name<>'bk_businesses' and column_name='business_id') = (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%') - 1 - (select count(*) from pg_tables where schemaname='public' and tablename='bk_throttle'));
  perform t.rec('all bk_ SECURITY DEFINER functions pin search_path', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')) = 0);
  perform t.rec('anon can execute exactly the 3 public RPCs', (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%' and has_function_privilege('anon', p.oid, 'execute')) = 'bk_available_slots,bk_public_catalog,bk_request_appointment');
  perform t.rec('existing tables: policies and grants byte-identical to before migration', (select md5(string_agg(x, '|' order by x)) from (select tablename||policyname||coalesce(qual,'')||coalesce(with_check,'') x from pg_policies where schemaname='public' and tablename not like 'bk\_%' union all select table_name||grantee||privilege_type from information_schema.role_table_grants where table_schema='public' and table_name not like 'bk\_%') s) = '__BEFORE__');
end $$;

-- ===== 13. audit trail: who changed a status =====
do $$ declare idA text := t.c('apptA'); idB text := t.c('apptB'); newid uuid; begin
  perform t.rec('AUDIT: staffA completing A appointment recorded as staffA', t.sv('select status_changed_by::text from public.bk_appointments where id='''||idA||'''') = t.c('sa'),
                t.sv('select status_changed_by::text from public.bk_appointments where id='''||idA||''''));
  perform t.rec('AUDIT: Founder approval of B recorded as Founder', t.sv('select status_changed_by::text from public.bk_appointments where id='''||idB||'''') = t.c('fid'));
  perform t.rec('AUDIT: brand-new customer request has NULL status_changed_by', (select count(*) from public.bk_appointments where status='pending' and status_changed_by is not null) = 0);
  -- cannot be forged: no direct update right, and RPC takes no actor argument
  perform t.as_user(t.c('ob'));
  perform t.rec('AUDIT: owner cannot write status_changed_by directly', t.err('update public.bk_appointments set status_changed_by = '''||t.c('oa')||''' where id='''||idB||'''') like '%permission denied%');
  perform t.rec('AUDIT: bk_admin_set_status has no actor parameter (cannot impersonate)', (select pronargs from pg_proc where proname='bk_admin_set_status') = 3);
  reset role;
  -- an ownerB action is attributed to ownerB
  update public.bk_appointments set status='pending' where id = idB::uuid;   -- test setup only (superuser)
  perform t.as_user(t.c('ob'));
  perform public.bk_admin_set_status(idB::uuid, 'rejected', 'audit test');
  reset role;
  perform t.rec('AUDIT: ownerB rejection recorded as ownerB', t.sv('select status_changed_by::text from public.bk_appointments where id='''||idB||'''') = t.c('ob'));
  -- deleting the account keeps the booking and clears the pointer
  delete from auth.users where id = t.c('ob')::uuid;
  perform t.rec('AUDIT: deleting the user keeps the appointment, pointer becomes NULL', t.sv('select (status_changed_by is null)::text from public.bk_appointments where id='''||idB||'''') = 'true');
  perform t.rec('AUDIT: status_changed_at moves with status_changed_by', (select count(*) from public.bk_appointments where status<>'pending' and status_changed_by is not null and status_changed_at is null) = 0);
end $$;
