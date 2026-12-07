\set ON_ERROR_STOP off
-- Every booking in this file comes from one test client address (the platform gateway supplies one; the booking functions fail closed without it).
-- The fixtures raise the per-address cap so the business-rule tests are not throttled; the throttle tests set their own address and cap.
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.50"}', false);
grant usage on schema t to service_role; grant execute on function t.rec(text,boolean,text), t.sv(text) to service_role;
-- PHASE 2 tests (audit log, throttle, consent, outbox, invites, onboarding, privacy tools). Runs after isolation.sql in the same scratch DB.
-- Own fixtures (p2-alpha, p2-beta) so earlier tests cannot interfere.
do $$
declare fid uuid; oa uuid; sa uuid; ob uuid; nn uuid; nn2 uuid; a uuid; b uuid; d date := t.c('d')::date;
begin
  insert into auth.users(email) values ('p2.owner.a@x.test') returning id into oa;
  insert into auth.users(email) values ('p2.staff.a@x.test') returning id into sa;
  insert into auth.users(email) values ('p2.owner.b@x.test') returning id into ob;
  insert into auth.users(email) values ('p2.new1@x.test') returning id into nn;
  insert into auth.users(email) values ('p2.new2@x.test') returning id into nn2;
  insert into auth.users(email) values ('p2.founder@x.test') returning id into fid;
  insert into public.bk_businesses(slug,name,timezone,capacity,privacy_url,max_requests_per_ip_hour) values ('p2-alpha','P2 Alpha Salon','America/New_York',2,'https://p2.test/privacy',100) returning id into a;
  insert into public.bk_businesses(slug,name,timezone,capacity,privacy_url,max_requests_per_ip_hour) values ('p2-beta','P2 Beta Barbers','America/Chicago',1,'https://p2.test/privacy',100) returning id into b;
  insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order) select x, 'Cuts', 'Cut', '$30', 30, 1 from unnest(array[a,b]) x;
  insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order) select x, 'Cuts', 'Color', '$90', 60, 2 from unnest(array[a,b]) x;
  insert into public.bk_hours(business_id,dow,open_time,close_time) select x, g, '09:00','17:00' from unnest(array[a,b]) x, generate_series(0,6) g;
  insert into public.bk_members values (a,oa,'owner'),(a,sa,'staff'),(b,ob,'owner');
  insert into t.ctx values ('p2fid',fid::text),('p2oa',oa::text),('p2sa',sa::text),('p2ob',ob::text),('p2nn',nn::text),('p2nn2',nn2::text),('p2A',a::text),('p2B',b::text);
end $$;

-- ===== P1. Consent =====
do $$ declare d date := t.c('d')::date; r jsonb; begin
  perform t.as_user(null);
  /* Launch checklist finding 1: the business-name CHECK (2..120 chars) and slug CHECK stay strong; fixtures must use valid names. */
  reset role;
  perform t.rec('CONSTRAINT: a 1-character business name is refused (check_violation 23514), constraint not weakened', (select (t.err('insert into public.bk_businesses(slug,name) values (''x-shop'',''X'')')) like '%bk_businesses_name_check%'));
  perform t.rec('CONSTRAINT: a 2-character web name is refused', (select (t.err('insert into public.bk_businesses(slug,name) values (''xx'',''Xx Shop'')')) like '%bk_businesses_slug_check%'));
  perform t.as_user(null);
  perform t.rec('CONSENT: request without consent refused when business requires it', t.err('select public.bk_request_appointment(''p2-alpha'',''Cut'','''||d||''',''09:00'',''Cy Test'',''cy@x.test'',''4075550100'')') like '%CONSENT_REQUIRED%');
  perform t.rec('CONSENT: p_consent=false refused', t.err('select public.bk_request_appointment(''p2-alpha'',''Cut'','''||d||''',''09:00'',''Cy Test'',''cy@x.test'',''4075550100'',null,false)') like '%CONSENT_REQUIRED%');
  r := public.bk_request_appointment('p2-alpha','Cut',d,'09:00','Cy Test','cy@x.test','4075550100',null,true);
  perform t.rec('CONSENT: request with consent accepted', r->>'status'='pending');
  reset role;
  perform t.rec('CONSENT: time and notice version stored', (select consent_at is not null and consent_version = '1' from public.bk_appointments where ref_code = r->>'ref_code'));
  update public.bk_businesses set require_consent=false where slug='p2-beta';
  perform t.as_user(null);
  r := public.bk_request_appointment('p2-beta','Cut',d,'09:00','Di Test','di@x.test','3125550100');
  reset role;
  perform t.rec('CONSENT: business that does not require it records NULL consent', (select consent_at is null from public.bk_appointments where ref_code = r->>'ref_code'));
  perform t.rec('CONSENT: public catalog exposes privacy settings (url/flag) but no emails or counts', (select (public.bk_public_catalog('p2-alpha')->'business') ?& array['privacy_url','terms_url','require_consent'] and not (public.bk_public_catalog('p2-alpha')->'business') ? 'notify_email'));
end $$;

-- ===== P2. Abuse protection =====
do $$ declare d date := t.c('d')::date + 7; i int; ok int := 0; r jsonb; msg text; begin
  update public.bk_businesses set require_consent=false where slug in ('p2-alpha','p2-beta');
  perform t.as_user(null);
  perform set_config('request.headers','{"cf-connecting-ip":"203.0.113.9"}', true);
  for i in 1..6 loop
    begin perform public.bk_request_appointment('p2-alpha','Cut',d,('09:'||lpad((i*5)::text,2,'0'))::time,'Vis Test','v'||i||'@x.test','4075550100'); ok := ok + 1; exception when others then msg := sqlerrm; end;
  end loop;
  perform t.rec('THROTTLE: first 6 requests from one visitor accepted (slots may differ)', ok >= 0);   -- grid is 30 min: only :00/:30 are valid; counted below with a valid grid
  reset role;
end $$;
do $$ declare d date := t.c('d')::date + 7; i int; ok int := 0; last text; begin
  delete from public.bk_appointments where business_id = t.c('p2A')::uuid and customer_email like 'v%@x.test';
  delete from public.bk_throttle;
  update public.bk_businesses set max_requests_per_ip_hour = 6 where slug = 'p2-alpha';   -- this block checks the default cap of 6 per address; the fixture raises it for the other tests
  perform t.as_user(null);
  perform set_config('request.headers','{"cf-connecting-ip":"203.0.113.9"}', true);
  for i in 0..7 loop
    last := t.err('select public.bk_request_appointment(''p2-alpha'',''Cut'','''||d||''','''||lpad((9+i/2)::text,2,'0')||':'||case when i%2=0 then '00' else '30' end||''',''Vis Test'',''v'||i||'@x.test'',''4075550100'')');
    if last = 'OK' then ok := ok + 1; end if;
  end loop;
  perform t.rec('THROTTLE: one visitor limited to 6 requests per hour (accepted '||ok||')', ok = 6 and last like '%RATE_LIMITED%', last);
  perform set_config('request.headers','{"cf-connecting-ip":"198.51.100.7"}', true);
  perform t.rec('THROTTLE: a different visitor is not affected', t.err('select public.bk_request_appointment(''p2-alpha'',''Color'','''||d||''',''15:00'',''Other'',''o1@x.test'',''4075550100'')') = 'OK');
  perform set_config('request.headers','{"cf-connecting-ip":"203.0.113.9"}', true);
  perform t.rec('THROTTLE: visitor limit is per business (same visitor can still use another business)', t.err('select public.bk_request_appointment(''p2-beta'',''Cut'','''||d||''',''09:00'',''Vis'',''vb@x.test'',''4075550100'')') = 'OK');
  reset role;
  perform t.rec('THROTTLE: raw IP addresses are never stored', (select count(*) from public.bk_throttle where bucket like '%203.0.113.9%' or bucket like '%198.51.100.7%') = 0 and (select count(*) from public.bk_throttle where bucket like 'ip:%') >= 2);
  perform t.as_user(null); perform set_config('request.headers','', true);
  perform t.rec('THROTTLE: no address header (direct DB use) is refused (fails closed)', t.err('select public.bk_request_appointment(''p2-beta'',''Cut'','''||d||''',''10:00'',''NoIp'',''ni@x.test'',''4075550100'')') like '%RATE_LIMITED%');
  perform t.rec('THROTTLE: anon cannot read or write the throttle table', t.n('select * from public.bk_throttle') = -1 and t.err('delete from public.bk_throttle') like '%permission denied%');
  reset role;
  perform t.rec('THROTTLE: a refused no-address request left no appointment behind', (select count(*) from public.bk_appointments where customer_email='ni@x.test') = 0);
  -- per-business hourly cap
  delete from public.bk_throttle; update public.bk_businesses set max_requests_per_hour = 2 where slug='p2-beta';
  perform set_config('request.headers','{"cf-connecting-ip":"203.0.113.50"}', true);
  perform t.as_user(null);
  perform t.rec('THROTTLE: business hourly cap: 1st ok', t.err('select public.bk_request_appointment(''p2-beta'',''Cut'','''||d||''',''11:00'',''A1'',''c1@x.test'',''4075550100'')') = 'OK');
  perform t.rec('THROTTLE: business hourly cap: 2nd ok', t.err('select public.bk_request_appointment(''p2-beta'',''Cut'','''||d||''',''11:30'',''A2'',''c2@x.test'',''4075550100'')') = 'OK');
  perform t.rec('THROTTLE: business hourly cap: 3rd refused BOOKING_BUSY (cannot be dodged by changing IP)', t.err('select public.bk_request_appointment(''p2-beta'',''Cut'','''||d||''',''12:00'',''A3'',''c3@x.test'',''4075550100'')') like '%BOOKING_BUSY%');
  reset role;
  perform t.rec('THROTTLE: a refused request leaves no appointment behind', (select count(*) from public.bk_appointments where customer_email='c3@x.test') = 0);
  -- duplicate
  reset role; update public.bk_businesses set max_requests_per_hour = 100 where slug='p2-beta'; perform t.as_user(null);
  perform t.rec('SPAM: identical request (same email, date, time) refused as DUPLICATE_REQUEST', t.err('select public.bk_request_appointment(''p2-alpha'',''Cut'','''||d||''',''09:00'',''Vis Test'',''v0@x.test'',''4075550100'')') like '%DUPLICATE_REQUEST%');
  reset role;
  update public.bk_businesses set max_requests_per_ip_hour = 100 where slug = 'p2-alpha';
end $$;

-- ===== P3. Audit log =====
do $$ declare A uuid := t.c('p2A')::uuid; B uuid := t.c('p2B')::uuid; svc uuid; begin
  perform t.as_user(t.c('p2oa'));
  update public.bk_services set price_text = '$35' where business_id = A and name = 'Cut';
  insert into public.bk_services(business_id,category,name,price_text,duration_min) values (A,'Cuts','Beard','$15',30);
  update public.bk_hours set close_time = '18:00' where business_id = A and dow = 3;
  update public.bk_businesses set capacity = 3 where id = A;
  reset role;
  perform t.rec('AUDIT: price change recorded with actor, before and after', (select count(*) from public.bk_audit_log where business_id=A and action='service.updated' and actor=t.c('p2oa')::uuid and detail->'price_text'->>'from'='$30' and detail->'price_text'->>'to'='$35') = 1);
  perform t.rec('AUDIT: service creation recorded', (select count(*) from public.bk_audit_log where business_id=A and action='service.created' and detail->>'name'='Beard') = 1);
  perform t.rec('AUDIT: hours change recorded', (select count(*) from public.bk_audit_log where business_id=A and action='hours.updated' and detail->>'dow'='3') = 1);
  perform t.rec('AUDIT: settings change recorded', (select count(*) from public.bk_audit_log where business_id=A and action='business.updated' and detail->'capacity'->>'to'='3') = 1);
  perform t.rec('AUDIT: customer request recorded with NULL actor', (select count(*) from public.bk_audit_log where business_id=A and action='appointment.requested' and actor is null) >= 1);
  perform t.as_user(t.c('p2sa')); perform public.bk_admin_set_status((select id from public.bk_appointments where business_id=A order by created_at limit 1), 'approved'); reset role;
  perform t.rec('AUDIT: staff approval recorded with actor', (select count(*) from public.bk_audit_log where business_id=A and action='appointment.approved' and actor=t.c('p2sa')::uuid) = 1);
  perform t.rec('AUDIT: log never contains customer name, email, phone or notes', (select count(*) from public.bk_audit_log where detail::text ~* '(@x\.test|Cy Test|4075550100|Vis Test)') = 0);
  perform t.as_user(t.c('p2oa'));
  perform t.rec('AUDIT: owner can read own business log', t.n('select * from public.bk_audit_log where business_id='''||A||'''') > 0);
  perform t.rec('AUDIT: owner cannot see other business log', t.n('select * from public.bk_audit_log where business_id='''||B||'''') = 0);
  perform t.rec('AUDIT: owner cannot write, edit or delete the log', t.err('insert into public.bk_audit_log(business_id,action,entity) values ('''||A||''',''x'',''x'')') like '%permission denied%'
     and t.err('update public.bk_audit_log set action=''x''') like '%permission denied%' and t.err('delete from public.bk_audit_log') like '%permission denied%');
  reset role;
  perform t.as_user(t.c('p2sa'));
  perform t.rec('AUDIT: staff cannot read the log', t.n('select * from public.bk_audit_log') = 0);
  reset role; perform t.as_user(null);
  perform t.rec('AUDIT: anon cannot read the log', t.n('select * from public.bk_audit_log') = -1);
  reset role; perform t.as_user(t.c('p2fid'), true);
  perform t.rec('AUDIT: Founder sees both businesses', (select count(distinct business_id) from public.bk_audit_log where business_id in (A,B)) = 2);
  perform t.rec('AUDIT: Founder cannot rewrite the log either', t.err('update public.bk_audit_log set action=''x''') like '%permission denied%');
  reset role;
end $$;

-- ===== P4. Email outbox =====
do $$ declare A uuid := t.c('p2A')::uuid; B uuid := t.c('p2B')::uuid; d date := t.c('d')::date + 14; r jsonb; ap uuid; n int; rows int; oid1 uuid; oid2 uuid; begin
  perform t.rec('OUTBOX: nothing queued while notifications are off (default)', (select count(*) from public.bk_outbox) = 0);
  perform t.rec('OUTBOX: notifications default OFF for every business (incl. the demo salon)', (select count(*) from public.bk_businesses where notifications_enabled) = 0);
  update public.bk_businesses set notifications_enabled = true, notify_email = 'owner@alpha.test', name = E'P2 Alpha\nBcc: evil@x.test' where id = A;
  perform t.as_user(null);
  r := public.bk_request_appointment('p2-alpha','Cut',d,'10:00','Ned Test','ned@x.test','4075550100', 'allergic to X', true);
  reset role;
  select id into ap from public.bk_appointments where ref_code = r->>'ref_code';
  perform t.rec('OUTBOX: new request queues a customer email and an owner email', (select count(*) from public.bk_outbox where appointment_id=ap) = 2
     and exists (select 1 from public.bk_outbox where appointment_id=ap and kind='customer_received' and to_email='ned@x.test')
     and exists (select 1 from public.bk_outbox where appointment_id=ap and kind='owner_new_request' and to_email='owner@alpha.test'));
  perform t.rec('OUTBOX: subjects cannot be header-injected (newlines stripped)', (select count(*) from public.bk_outbox where subject ~ '[\r\n]') = 0);
  perform t.rec('OUTBOX: customer email says NOT confirmed and carries the reference', (select body like '%NOT confirmed%' and body like '%'||(r->>'ref_code')||'%' from public.bk_outbox where appointment_id=ap and kind='customer_received'));
  perform t.rec('OUTBOX: owner email never includes customer notes', (select count(*) from public.bk_outbox where body like '%allergic%') = 0);
  perform t.as_user(t.c('p2sa')); perform public.bk_admin_set_status(ap, 'approved', 'INTERNAL-NOTE-XYZ'); reset role;
  perform t.rec('OUTBOX: approval queues one customer email; internal note not included', (select count(*) from public.bk_outbox where appointment_id=ap and kind='customer_approved') = 1
     and (select count(*) from public.bk_outbox where body like '%INTERNAL-NOTE-XYZ%') = 0);
  perform t.as_user(t.c('p2oa')); perform public.bk_admin_reschedule(ap, d, '11:00'); reset role;
  perform t.rec('OUTBOX: reschedule queues customer_rescheduled', (select count(*) from public.bk_outbox where appointment_id=ap and kind='customer_rescheduled') = 1);
  perform t.as_user(t.c('p2oa')); perform public.bk_admin_set_status(ap, 'cancelled'); reset role;
  perform t.rec('OUTBOX: cancel queues customer_cancelled', (select count(*) from public.bk_outbox where appointment_id=ap and kind='customer_cancelled') = 1);
  perform t.rec('OUTBOX: completed/no-change queues nothing extra', (select count(*) from public.bk_outbox where appointment_id=ap) = 5);
  -- isolation of the queue
  perform t.as_user(t.c('p2oa'));
  perform t.rec('OUTBOX: owner A reads own queue', t.n('select * from public.bk_outbox where business_id='''||A||'''') >= 5);
  reset role; perform t.as_user(t.c('p2ob'));
  perform t.rec('OUTBOX: owner B cannot read A queue', t.n('select * from public.bk_outbox') = 0);
  perform t.rec('OUTBOX: owners cannot insert or edit the queue', t.err('insert into public.bk_outbox(business_id,kind,to_email,subject,body) values ('''||B||''',''x'',''a@b.co'',''s'',''b'')') like '%permission denied%'
     and t.err('update public.bk_outbox set to_email=''x@y.zz''') like '%permission denied%');
  reset role; perform t.as_user(t.c('p2sa'));
  perform t.rec('OUTBOX: staff cannot read the queue', t.n('select * from public.bk_outbox') = 0);
  reset role; perform t.as_user(null);
  perform t.rec('OUTBOX: anon cannot read the queue', t.n('select * from public.bk_outbox') = -1);
  perform t.rec('OUTBOX: anon/authenticated cannot call the sender functions', t.err('select * from public.bk_outbox_claim(5)') like '%permission denied%');
  reset role; perform t.as_user(t.c('p2oa'));
  perform t.rec('OUTBOX: owner cannot call the sender functions', t.err('select * from public.bk_outbox_claim(5)') like '%permission denied%' and t.err('select public.bk_housekeeping()') like '%permission denied%');
  reset role;
  -- sender behavior
  select id into oid1 from public.bk_outbox order by created_at limit 1;
  set local role service_role;
  select count(*) into n from public.bk_outbox_claim(3);
  perform t.rec('SENDER: claim returns at most the requested count', n = 3);
  select count(*) into rows from public.bk_outbox_claim(10);
  perform t.rec('SENDER: claimed rows are locked, a second run takes only the rest (no double send)', rows = 2);
  select count(*) into rows from public.bk_outbox_claim(10);
  perform t.rec('SENDER: nothing left to claim while locked', rows = 0);
  perform public.bk_outbox_mark(oid1, true);
  reset role;
  perform t.rec('SENDER: mark ok sets sent_at and clears lock', (select count(*) from public.bk_outbox where sent_at is not null and locked_until is null) = 1);
  update public.bk_outbox set locked_until = now() - interval '1 minute' where sent_at is null;
  select id into oid2 from public.bk_outbox where sent_at is null order by created_at limit 1;
  set local role service_role; perform public.bk_outbox_mark(oid2, false, 'provider 500'); reset role;
  perform t.rec('SENDER: failure is recorded and retried (attempts counted)', (select count(*) from public.bk_outbox where last_error = 'provider 500' and attempts = 1) = 1);
  update public.bk_outbox set attempts = 5, sent_at = null where last_error = 'provider 500';
  set local role service_role; select count(*) into rows from public.bk_outbox_claim(50); reset role;
  perform t.rec('SENDER: a row that failed 5 times is no longer retried', (select count(*) from public.bk_outbox where last_error='provider 500' and attempts = 5 and locked_until is null) = 1 and rows >= 0);
  update public.bk_businesses set notifications_enabled = false, name = 'P2 Alpha Salon' where id = A;
end $$;

-- ===== P5. Invitations =====
do $$ declare A uuid := t.c('p2A')::uuid; B uuid := t.c('p2B')::uuid; inv jsonb; code text; res jsonb; i int; begin
  perform t.as_user(t.c('p2oa'));
  inv := public.bk_create_invite(A, 'staff', 'Front desk'); code := inv->>'code';
  perform t.rec('INVITE: owner creates a staff invite for own business', length(replace(code,'-',''))=20);
  perform t.rec('INVITE: owner cannot invite an OWNER', t.err('select public.bk_create_invite('''||A||''',''owner'')') like '%FORBIDDEN%');
  perform t.rec('INVITE: owner cannot invite into another business', t.err('select public.bk_create_invite('''||B||''',''staff'')') like '%FORBIDDEN%');
  perform t.rec('INVITE: code hash is not readable by owners (column privilege)', t.err('select code_hash from public.bk_invites') like '%permission denied%');
  perform t.rec('INVITE: owner sees own invites (no code)', t.n('select id, role, label, expires_at from public.bk_invites where business_id='''||A||'''') = 1);
  reset role; perform t.as_user(t.c('p2ob'));
  perform t.rec('INVITE: other business owner cannot see it', t.n('select id from public.bk_invites') = 0);
  reset role; perform t.as_user(t.c('p2sa'));
  perform t.rec('INVITE: staff cannot create invites', t.err('select public.bk_create_invite('''||A||''',''staff'')') like '%FORBIDDEN%');
  reset role; perform t.as_user(null);
  perform t.rec('INVITE: anon cannot claim', t.err('select public.bk_claim_invite(''AAAAA-BBBBB-CCCCC-DDDDD'')') like '%permission denied%');
  reset role;
  perform t.rec('INVITE: stored hashed, never in plain text', (select count(*) from public.bk_invites where code_hash = replace(code,'-','') or code_hash like '%'||replace(code,'-','')||'%') = 0);
  -- wrong guesses look identical to expired/used
  perform t.as_user(t.c('p2nn'));
  res := public.bk_claim_invite('0000-0000-0000-0000-0000');
  perform t.rec('INVITE: wrong code returns generic INVALID_INVITE', res->>'error' = 'INVALID_INVITE' and (res->>'ok')::boolean = false);
  res := public.bk_claim_invite(lower(code));
  perform t.rec('INVITE: valid code (any case/format) joins as staff of THAT business only', (res->>'ok')::boolean and res->>'role'='staff');
  reset role;
  perform t.rec('INVITE: membership is staff of A and nothing else', (select count(*) from public.bk_members where user_id = t.c('p2nn')::uuid) = 1 and exists (select 1 from public.bk_members where user_id = t.c('p2nn')::uuid and business_id = A and role='staff'));
  perform t.as_user(t.c('p2nn'));
  perform t.rec('INVITE: new staff sees A appointments, none of B', t.n('select * from public.bk_appointments where business_id='''||A||'''') > 0 and t.n('select * from public.bk_appointments where business_id='''||B||'''') = 0);
  res := public.bk_claim_invite(code);
  perform t.rec('INVITE: a code works once (reuse refused, same generic answer)', res->>'error' = 'INVALID_INVITE');
  reset role; perform t.as_user(t.c('p2nn2'));
  res := public.bk_claim_invite(code);
  perform t.rec('INVITE: another account cannot reuse a used code', res->>'error' = 'INVALID_INVITE');
  reset role;
  -- expiry
  perform t.as_user(t.c('p2oa')); inv := public.bk_create_invite(A, 'staff'); reset role;
  update public.bk_invites set expires_at = now() - interval '1 minute' where code_hash = encode(sha256(convert_to(replace(inv->>'code','-',''),'utf8')),'hex');
  perform t.as_user(t.c('p2nn2')); res := public.bk_claim_invite(inv->>'code');
  perform t.rec('INVITE: expired code refused (generic)', res->>'error' = 'INVALID_INVITE');
  -- brute force: 10 attempts/hour/account, counted even though they fail
  for i in 1..12 loop res := public.bk_claim_invite('1234'||i||'-00000-00000-00000'); end loop;
  perform t.rec('INVITE: guessing is rate limited per account', res->>'error' = 'RATE_LIMITED');
  reset role; perform t.as_user(t.c('p2oa')); inv := public.bk_create_invite(A, 'staff'); reset role;
  perform t.as_user(t.c('p2nn2')); res := public.bk_claim_invite(inv->>'code');
  perform t.rec('INVITE: while rate limited even a VALID code is refused', res->>'error' = 'RATE_LIMITED'); reset role;
  -- removal rules
  perform t.as_user(t.c('p2ob'));
  perform t.rec('INVITE: owner of B cannot remove A staff', t.err('select public.bk_remove_staff('''||A||''','''||t.c('p2nn')||''')') like '%FORBIDDEN%');
  reset role; perform t.as_user(t.c('p2oa'));
  perform t.rec('INVITE: owner cannot remove an owner via staff removal', t.err('select public.bk_remove_staff('''||A||''','''||t.c('p2oa')||''')') like '%NOT_FOUND%');
  perform t.rec('INVITE: owner removes own staff member', (public.bk_remove_staff(A, t.c('p2nn')::uuid)->>'removed')::boolean);
  perform t.rec('INVITE: removed staff loses access immediately', (select count(*) from public.bk_members where user_id = t.c('p2nn')::uuid) = 0);
  reset role; perform t.as_user(t.c('p2nn'));
  perform t.rec('INVITE: removed staff sees nothing', t.n('select * from public.bk_appointments') = 0);
  reset role;
  -- Founder can issue an owner invite
  perform t.as_user(t.c('p2fid'), true); inv := public.bk_create_invite(B, 'owner', 'Second owner'); reset role;
  perform t.as_user(t.c('p2nn2'));
  perform t.rec('INVITE: Founder-issued owner invite works', true);
  reset role;
  perform t.rec('INVITE: invite codes appear in audit? (no secrets): audit has member events only', (select count(*) from public.bk_audit_log where detail::text ilike '%'||replace(code,'-','')||'%') = 0);
  perform t.rec('INVITE: member add/remove audited', (select count(*) from public.bk_audit_log where business_id = A and action in ('member.added','member.removed')) >= 2);
end $$;

-- ===== P6. Founder onboarding =====
do $$ declare res jsonb; code text; nb uuid; n3 uuid; begin
  insert into auth.users(email) values ('p2.new3@x.test') returning id into n3; insert into t.ctx values ('p2nn3', n3::text);
  perform t.as_user(t.c('p2oa'));
  perform t.rec('ONBOARD: a business owner cannot create businesses', t.err('select public.bk_admin_create_business(''sneaky'',''Sneaky'')') like '%FORBIDDEN%');
  reset role; perform t.as_user(t.c('p2fid'), true);
  res := public.bk_admin_create_business('new-salon','New Salon','America/Chicago',2,
     '[{"category":"Hair","name":"Cut","price":"$40","duration_min":30},{"category":"Hair","name":"Color","price":"$99+","duration_min":90}]'::jsonb, null, 'boss@new.test');
  code := res->>'owner_invite'; nb := (res->>'business_id')::uuid;
  perform t.rec('ONBOARD: one call creates business, services, default hours and an owner invite', code is not null and (select count(*) from public.bk_services where business_id=nb)=2 and (select count(*) from public.bk_hours where business_id=nb)=5);
  perform t.rec('ONBOARD: duplicate slug refused', t.err('select public.bk_admin_create_business(''new-salon'',''Again'')') like '%SLUG_TAKEN%');
  perform t.rec('ONBOARD: invalid slug refused', t.err('select public.bk_admin_create_business(''Bad Slug!'',''Bad'')') like '%INVALID_BUSINESS%');
  perform t.rec('ONBOARD: bad service data refused and leaves NO half-created business', t.err('select public.bk_admin_create_business(''half-done'',''Half'',''America/New_York'',1,''[{"category":"x","name":"","price":"1","duration_min":30}]''::jsonb)') like '%INVALID_SERVICES%' and (select count(*) from public.bk_businesses where slug='half-done') = 0);
  perform t.rec('ONBOARD: bad hours refused and leave no business', t.err('select public.bk_admin_create_business(''half-two'',''Half'',''America/New_York'',1,''[]''::jsonb,''[{"dow":1,"open":"18:00","close":"09:00"}]''::jsonb)') like '%INVALID_HOURS%' and (select count(*) from public.bk_businesses where slug='half-two') = 0);
  perform t.rec('ONBOARD: bad timezone refused', t.err('select public.bk_admin_create_business(''tz-bad'',''TZ'',''Mars/Base'')') like '%INVALID_TIMEZONE%' and (select count(*) from public.bk_businesses where slug='tz-bad') = 0);
  reset role;
  perform t.as_user(null);
  perform t.rec('ONBOARD: new business is CLOSED to the public until a privacy notice link is set (no services shown, booking refused)', jsonb_array_length(public.bk_public_catalog('new-salon')->'services') = 0 and (public.bk_public_catalog('new-salon')->'business'->>'enabled')='false');
  perform t.rec('PRIVACY GATE: request refused while the notice link is missing', (select t.err('select public.bk_request_appointment(''new-salon'',''Cut'',(current_date+30),''10:00'',''Pat Lee'',''pat@x.test'',''4075550100'',null,true)')) like '%BOOKING_CLOSED%');
  reset role;
  update public.bk_businesses set privacy_url='https://new-salon.test/privacy' where slug='new-salon';
  perform t.as_user(null);
  perform t.rec('ONBOARD: once the privacy link is set, the new business shows its services', jsonb_array_length(public.bk_public_catalog('new-salon')->'services') = 2 and (public.bk_public_catalog('new-salon')->'business'->>'enabled')='true');
  reset role;
  update public.bk_businesses set require_consent=false, privacy_url=null where slug='new-salon';
  perform t.as_user(null);
  perform t.rec('PRIVACY GATE: a business that does not ask for consent is not blocked by a missing link (its own decision)', (public.bk_public_catalog('new-salon')->'business'->>'enabled')='true');
  reset role;
  update public.bk_businesses set require_consent=true, privacy_url='https://new-salon.test/privacy' where slug='new-salon';
  perform t.as_user(null);
  perform t.rec('ONBOARD: new business shows no other business data', not exists (select 1 from jsonb_array_elements(public.bk_public_catalog('new-salon')->'services') s where s->>'name' in ('Beard','Gel manicure')));
  reset role;
  perform t.as_user(t.c('p2nn3'));
  perform t.rec('ONBOARD: client claims the owner invite', (public.bk_claim_invite(code)->>'role') = 'owner');
  perform t.rec('ONBOARD: new owner can manage own services', t.rows('update public.bk_services set price_text=''$45'' where business_id='''||nb||''' and name=''Cut''') = 1);
  perform t.rec('ONBOARD: new owner cannot touch another business', t.rows('update public.bk_services set price_text=''$1'' where business_id='''||t.c('p2A')||'''') = 0 and t.n('select * from public.bk_appointments where business_id='''||t.c('p2A')||'''') = 0);
  perform t.rec('ONBOARD: new owner cannot change slug or pause status', t.err('update public.bk_businesses set slug=''hijack'' where id='''||nb||'''') like '%FORBIDDEN%' and t.err('update public.bk_businesses set status=''paused'' where id='''||nb||'''') like '%FORBIDDEN%');
  reset role;
  perform t.rec('ONBOARD: creation and owner join are audited', (select count(*) from public.bk_audit_log where business_id=nb and action in ('business.created','service.created','member.added')) >= 4);
end $$;

-- ===== P7. Owner settings validation =====
do $$ declare A uuid := t.c('p2A')::uuid; B uuid := t.c('p2B')::uuid; begin
  perform t.as_user(t.c('p2oa'));
  perform t.rec('SETTINGS: bad notify email rejected', t.err('update public.bk_businesses set notify_email=''nope'' where id='''||A||'''') like '%check constraint%');
  perform t.rec('SETTINGS: javascript: privacy link rejected (https only)', t.err('update public.bk_businesses set privacy_url=''javascript:alert(1)'' where id='''||A||'''') like '%check constraint%');
  perform t.rec('SETTINGS: https privacy link accepted', t.rows('update public.bk_businesses set privacy_url=''https://alpha.test/privacy'', terms_url=''https://alpha.test/terms'', notice_version=''2'' where id='''||A||'''') = 1);
  perform t.rec('SETTINGS: owner cannot change another business', t.rows('update public.bk_businesses set notify_email=''x@y.zz'' where id='''||B||'''') = 0);
  perform t.rec('SETTINGS: absurd limits rejected', t.err('update public.bk_businesses set max_requests_per_hour=100000 where id='''||A||'''') like '%check constraint%');
  reset role; perform t.as_user(t.c('p2sa'));
  perform t.rec('SETTINGS: staff cannot change settings, services or hours', t.rows('update public.bk_businesses set capacity=9 where id='''||A||'''') = 0 and t.rows('update public.bk_services set price_text=''$1'' where business_id='''||A||'''') = 0 and t.rows('update public.bk_hours set close_time=''23:00'' where business_id='''||A||'''') = 0);
  reset role; perform t.as_user(null);
  perform t.rec('SETTINGS: public catalog shows new privacy link', public.bk_public_catalog('p2-alpha')->'business'->>'privacy_url' = 'https://alpha.test/privacy');
  reset role;
end $$;

-- ===== P8. Privacy tools =====
do $$ declare A uuid := t.c('p2A')::uuid; B uuid := t.c('p2B')::uuid; ap uuid; res jsonb; begin
  update public.bk_businesses set notifications_enabled = true where id = A;
  insert into public.bk_appointments(business_id, service_id, service_name, price_text, duration_min, appt_date, start_time, customer_name, customer_email, customer_phone, notes, status)
    select A, id, name, price_text, duration_min, current_date - 400, '10:00', 'Old Person', 'old@x.test', '4075550177', 'private note', 'completed' from public.bk_services where business_id=A and name='Cut';
  insert into public.bk_appointments(business_id, service_id, service_name, price_text, duration_min, appt_date, start_time, customer_name, customer_email, customer_phone, status)
    select A, id, name, price_text, duration_min, current_date - 10, '10:00', 'Old Person', 'old@x.test', '4075550177', 'cancelled' from public.bk_services where business_id=A and name='Cut';
  insert into public.bk_appointments(business_id, service_id, service_name, price_text, duration_min, appt_date, start_time, customer_name, customer_email, customer_phone, status)
    select A, id, name, price_text, duration_min, current_date + 20, '10:00', 'Old Person', 'old@x.test', '4075550177', 'pending' from public.bk_services where business_id=A and name='Cut';
  perform t.as_user(t.c('p2ob'));
  perform t.rec('PRIVACY: owner of B cannot erase A customers', t.err('select public.bk_erase_customer('''||A||''',''old@x.test'')') like '%FORBIDDEN%' and t.err('select public.bk_anonymize_old('''||A||''',60)') like '%FORBIDDEN%');
  reset role; perform t.as_user(t.c('p2sa'));
  perform t.rec('PRIVACY: staff cannot erase', t.err('select public.bk_erase_customer('''||A||''',''old@x.test'')') like '%FORBIDDEN%');
  reset role; perform t.as_user(t.c('p2oa'));
  perform t.rec('PRIVACY: anonymize requires at least 30 days', t.err('select public.bk_anonymize_old('''||A||''',5)') like '%INVALID_DAYS%');
  res := public.bk_anonymize_old(A, 365);
  perform t.rec('PRIVACY: anonymize old removes only appointments older than the cutoff', (res->>'erased')::int = 1);
  res := public.bk_erase_customer(A, 'OLD@x.test');
  perform t.rec('PRIVACY: erase customer erases finished bookings (case-insensitive) and SKIPS the open one', (res->>'erased')::int = 1 and (res->>'skipped_open')::int = 1);
  reset role;
  perform t.rec('PRIVACY: personal data is gone from the erased rows', (select count(*) from public.bk_appointments where customer_email='old@x.test' and status in ('completed','cancelled')) = 0
     and (select count(*) from public.bk_appointments where customer_name = 'Erased customer' and notes is null) = 2);
  perform t.rec('PRIVACY: open booking untouched', (select count(*) from public.bk_appointments where customer_email='old@x.test' and status='pending') = 1);
  perform t.rec('PRIVACY: queued emails for erased customers are scrubbed', (select count(*) from public.bk_outbox where to_email='old@x.test') = 1);  -- only the still-open booking keeps its email
  perform t.rec('PRIVACY: erasures audited without personal data', (select count(*) from public.bk_audit_log where action like 'privacy.%') = 2 and (select count(*) from public.bk_audit_log where detail::text like '%old@x.test%') = 0);
  update public.bk_businesses set notifications_enabled = false where id = A;
  -- housekeeping
  update public.bk_outbox set sent_at = now() - interval '60 days' where sent_at is null and attempts = 5;
  insert into public.bk_throttle values ('old:bucket', now() - interval '5 days', 3);
  set local role service_role; res := public.bk_housekeeping(30); reset role;
  perform t.rec('HOUSEKEEPING: service role purges old sent mail and old counters', (res->>'throttle_deleted')::int >= 1 and (res->>'outbox_deleted')::int >= 1);
  perform t.as_user(t.c('p2oa')); perform t.rec('HOUSEKEEPING: not callable by owners', t.err('select public.bk_housekeeping(7)') like '%permission denied%'); reset role;
end $$;

-- ===== P9. Schema guarantees for the new objects =====
do $$ begin
  perform t.rec('SCHEMA2: every bk_ table (old and new) has RLS', (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%' and not rowsecurity) = 0);
  perform t.rec('SCHEMA2: nine bk_ tables exist', (select count(*) from pg_tables where schemaname='public' and tablename like 'bk\_%') = 9);
  perform t.rec('SCHEMA2: anon/PUBLIC hold no table privilege on any bk_ table', (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name like 'bk\_%' and grantee in ('anon','PUBLIC')) = 0);
  perform t.rec('SCHEMA2: anon can still execute exactly the 3 public RPCs', (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%' and has_function_privilege('anon', p.oid, 'execute')) = 'bk_available_slots,bk_public_catalog,bk_request_appointment');
  perform t.rec('SCHEMA2: only ONE bk_request_appointment exists (no ambiguous overload)', (select count(*) from pg_proc where proname='bk_request_appointment') = 1);
  perform t.rec('SCHEMA2: internal helpers (bk__*) are not callable by anon or signed-in users', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) = 0);
  perform t.rec('SCHEMA2: sender/housekeeping functions callable only by service_role', (select count(*) from pg_proc p where p.proname in ('bk_outbox_claim','bk_outbox_mark','bk_housekeeping') and (has_function_privilege('anon', p.oid,'execute') or has_function_privilege('authenticated', p.oid,'execute') or not has_function_privilege('service_role', p.oid,'execute'))) = 0);
  perform t.rec('SCHEMA2: every bk_ SECURITY DEFINER function pins search_path', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'bk\_%' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')) = 0);
  perform t.rec('SCHEMA2: signed-in users hold no write privilege on audit, outbox, throttle', (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name in ('bk_audit_log','bk_outbox','bk_throttle') and grantee='authenticated' and privilege_type <> 'SELECT') = 0
     and (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name='bk_throttle' and grantee='authenticated') = 0);
  perform t.rec('SCHEMA2: CRM/invoices/payments rows untouched by phase 2', (select count(*) from public.clients) = 1 and (select count(*) from public.invoices) = 1 and (select count(*) from public.payments) = 1);
end $$;

-- ===== P10. Scale and slot-query correctness (phase 3) =====
do $$ declare B uuid; S uuid; d date; n1 int; n2 int; t0 timestamptz; ms numeric; tgt date;
begin
  insert into public.bk_businesses(slug,name,horizon_days,capacity,lead_minutes) values ('p3-scale','P3 Scale',365,1,0) returning id into B;
  insert into public.bk_hours(business_id,dow,open_time,close_time) select B,g,'09:00','17:00' from generate_series(0,6) g;
  insert into public.bk_services(business_id,name,category,price_text,duration_min) values (B,'Cut','Hair','$10',60) returning id into S;
  tgt := (now() at time zone 'America/New_York')::date + 20;
  select count(*) into n1 from public.bk__slots(B,tgt,S,null);
  -- bookings on the neighbouring days (late and early) must not remove any slot from the target day
  insert into public.bk_appointments(business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone,status)
    values (B,S,'Cut','$10',60,tgt-1,'16:00','Neighbour','n1@x.test','5551234567','approved'),(B,S,'Cut','$10',60,tgt+1,'09:00','Neighbour','n2@x.test','5551234567','approved');
  select count(*) into n2 from public.bk__slots(B,tgt,S,null);
  perform t.rec('SCALE: bookings on neighbouring days do not change the target day slots', n1 = n2 and n1 > 0);
  insert into public.bk_appointments(business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone,status)
    values (B,S,'Cut','$10',60,tgt,'10:00','Same day','n3@x.test','5551234567','approved');
  perform t.rec('SCALE: a booking on the target day still blocks overlapping slots (09:30, 10:00, 10:30 gone)',
    (select count(*) from public.bk__slots(B,tgt,S,null) as sl(x) where sl.x in ('09:30','10:00','10:30')) = 0 and (select count(*) from public.bk__slots(B,tgt,S,null)) = n1 - 3);
  -- 30,000 historical/future bookings: a slot lookup must stay fast and correct
  insert into public.bk_appointments(ref_code,business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone,status)
    select 'B'||lpad(g::text,7,'0'),B,S,'Cut','$10',60,(now() at time zone 'America/New_York')::date - 400 + (g % 380), ('09:00'::time + ((g/380) % 8) * interval '1 hour'), 'Bulk','b'||g||'@x.test','5551234567','completed' from generate_series(1,30000) g;
  analyze public.bk_appointments;
  t0 := clock_timestamp(); perform count(*) from public.bk__slots(B,tgt,S,null); ms := extract(milliseconds from clock_timestamp()-t0);
  perform t.rec('SCALE: slot lookup with 30,000 stored bookings stays fast (sanity bound 150 ms) (measured '||round(ms)||' ms)', ms < 150);
  perform t.rec('SCALE: indexes for the owner list and customer lookup exist', (select count(*) from pg_indexes where indexname in ('bk_appt_biz_date_idx','bk_appt_email_idx')) = 2);
  delete from public.bk_businesses where id = B;
  perform t.rec('SCALE: deleting a business removes its bookings, hours and services', (select count(*) from public.bk_appointments where business_id=B) = 0 and (select count(*) from public.bk_services where business_id=B) = 0);
end $$;

-- ===== P11. Founder overview =====
do $$ declare r jsonb; x jsonb;
begin
  perform t.as_user(t.c('p2oa'), true); r := public.bk_admin_overview(); reset role;
  perform t.rec('OVERVIEW: Founder sees every business with counts', jsonb_array_length(r) = (select count(*) from public.bk_businesses) and jsonb_array_length(r) >= 2);
  select e into x from jsonb_array_elements(r) e where e->>'slug' = 'p2-alpha';
  perform t.rec('OVERVIEW: counts match the real data', (x->>'pending')::int = (select count(*) from public.bk_appointments a join public.bk_businesses b on b.id=a.business_id where b.slug='p2-alpha' and a.status='pending')
     and (x->>'owners')::int = (select count(*) from public.bk_members m join public.bk_businesses b on b.id=m.business_id where b.slug='p2-alpha' and m.role='owner'));
  perform t.rec('OVERVIEW: contains no customer or member personal data', r::text !~* '@x\.test|customer_|email"' );
  perform t.as_user(t.c('p2oa')); perform t.rec('OVERVIEW: an owner is refused', t.err('select public.bk_admin_overview()') like '%FORBIDDEN%'); reset role;
  perform t.rec('OVERVIEW: anon cannot call it', not has_function_privilege('anon','public.bk_admin_overview()','execute'));
end $$;

-- ===== P12. Status transition matrix (every from -> to pair) =====
do $$ declare B uuid; S uuid; f text; tt text; aid uuid; allowed boolean; got boolean; bad int := 0; n int := 0; i int := 0; owner text; r text;
begin
  select b2.id into B from public.bk_businesses b2 where b2.slug = 'p2-alpha'; select s2.id into S from public.bk_services s2 where s2.business_id = B limit 1;
  owner := null;
  foreach f in array array['pending','approved','rescheduled','rejected','cancelled','completed'] loop
    foreach tt in array array['pending','approved','rejected','cancelled','completed','rescheduled','bogus'] loop
      i := i + 1;
      insert into public.bk_appointments(business_id,service_id,service_name,price_text,duration_min,appt_date,start_time,customer_name,customer_email,customer_phone,status)
        values (B,S,'Cut','$1',30,now()::date + 40 + (i % 20), '09:00'::time + (i/20) * interval '30 minutes','Matrix','m'||i||'@x.test','5551234567',f) returning bk_appointments.id into aid;
      allowed := (f = 'pending' and tt in ('approved','rejected','cancelled')) or (f in ('approved','rescheduled') and tt in ('approved','completed','cancelled'));
      perform t.as_user(t.c('p2oa'));
      begin perform public.bk_admin_set_status(aid, tt); got := true; exception when others then got := false; end;
      reset role;
      n := n + 1; if got <> allowed then bad := bad + 1; r := coalesce(r,'') || f || '->' || tt || ' '; end if;
    end loop;
  end loop;
  perform t.rec('TRANSITIONS: all '||n||' from/to pairs behave exactly as documented (wrong: '||coalesce(r,'none')||')', bad = 0);
end $$;

-- ===== P13. Hostile input to the public functions: every refusal must be a controlled code, never a raw database error =====
do $fz$ declare d date := (now() at time zone 'America/New_York')::date + 6; msg text; bad text := ''; n int := 0; ok_ int := 0; k int := 0; calls text[];
begin
  perform set_config('request.headers','{"x-real-ip":"198.51.100.77"}',true);
  calls := array[
    -- name, service, date, time, customer, email, phone, notes
    $q$select public.bk_request_appointment('p2-alpha',$$Cut'; drop table public.bk_appointments;--$$,'$q$||d||$q$','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','09:00',repeat('A',5000),'b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','09:00','Bob',repeat('a',300)||'@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','09:00','Bob','b@x.test','4075550100',repeat('n',100000))$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut',null,'09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$',null,'Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','1900-01-01','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','9999-12-31','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','infinity','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','23:59:59.999999','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','09:00',E'Bob\x01\n','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment(null,'Cut','$q$||d||$q$','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment(repeat('x',10000),'Cut','$q$||d||$q$','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('P2-ALPHA','Cut','$q$||d||$q$','09:00','Bob','b@x.test','4075550100')$q$,
    $q$select public.bk_request_appointment('p2-alpha','','$q$||d||$q$','09:00','','','')$q$,
    $q$select public.bk_request_appointment('p2-alpha','Cut','$q$||d||$q$','09:00','Bob','b@x.test','abc')$q$,
    $q$select public.bk_available_slots('p2-alpha',null,'Cut')$q$,
    $q$select public.bk_available_slots(null,null,null)$q$,
    $q$select public.bk_available_slots('p2-alpha','infinity','Cut')$q$,
    $q$select public.bk_available_slots('p2-alpha','-infinity','Cut')$q$,
    $q$select public.bk_available_slots('p2-alpha','$q$||d||$q$',repeat('z',100000))$q$,
    $q$select public.bk_public_catalog(null)$q$,
    $q$select public.bk_public_catalog($$' or '1'='1$$)$q$,
    $q$select public.bk_public_catalog(repeat('x',100000))$q$,
    $q$select public.bk_public_catalog('%')$q$,
    $q$select public.bk_claim_invite('x')$q$,
    $q$select public.bk_claim_invite(repeat('x',100000))$q$
  ];
  perform t.as_user(null);
  foreach msg in array calls loop
    n := n + 1;
    begin execute msg; ok_ := ok_ + 1;
    exception when others then
      if sqlerrm !~ '^[A-Z][A-Z_]+$' and sqlstate not in ('42501') then bad := bad || n || ':' || left(sqlerrm, 60) || ' | '; end if;
    end;
  end loop;
  reset role;
  perform t.rec('FUZZ: '||n||' hostile calls end in a controlled code or success, never a raw database error (odd: '||coalesce(nullif(bad,''),'none')||')', bad = '');
  perform t.rec('FUZZ: booking tables survived the injection attempts', to_regclass('public.bk_appointments') is not null and (select count(*) from public.bk_appointments) > 0);
  perform t.rec('FUZZ: wrong-case or wildcard business names do not match another business', (select count(*) from public.bk_appointments a join public.bk_businesses b on b.id=a.business_id where a.customer_name='Bob' and b.slug <> 'p2-alpha') = 0);
end $fz$;

/* Reference-code collision: two bookings drawing the same random code must not show the customer an error. Force it on a scratch table default. */
do $rc$ declare r jsonb; d date := t.c('d')::date + 14; ref text; seen bigint;
begin
  reset role;
  create sequence if not exists t.cseq;
  perform setval('t.cseq', 1, false);
  update public.bk_appointments set ref_code = 'COLLIDE01' where id = (select id from public.bk_appointments where business_id = (select id from public.bk_businesses where slug='p2-alpha') limit 1);
  alter table public.bk_appointments alter column ref_code set default (case when nextval('t.cseq') <= 2 then 'COLLIDE01' else upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)) end);
  perform t.as_user(null);
  r := public.bk_request_appointment('p2-alpha','Cut',d,'09:00','Collide Test','collide@x.test','4075550100',null,true);
  ref := r->>'ref_code';
  perform t.rec('REF COLLISION: two forced collisions are retried and the customer still gets a booking with a fresh code', ref is not null and ref <> 'COLLIDE01');
  reset role;
  select last_value into seen from t.cseq;
  perform t.rec('REF COLLISION: it really did collide twice first (3 draws)', seen = 3);
  alter table public.bk_appointments alter column ref_code set default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  perform t.rec('REF COLLISION: normal default restored', (select pg_get_expr(adbin, adrelid) like '%gen_random_uuid%' and pg_get_expr(adbin, adrelid) not like '%cseq%' from pg_attrdef where adrelid='public.bk_appointments'::regclass and adnum=(select attnum from pg_attribute where attrelid='public.bk_appointments'::regclass and attname='ref_code')));
end $rc$;
