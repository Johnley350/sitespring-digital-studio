-- PAYMENTS tests (booking deposits). Runs after phase2.sql in the same scratch DB. Own fixtures (pay-alpha, pay-beta).
-- The token lookup needs a client address (fail closed), so this session sends one, as the platform gateway would.
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.10"}', false);
do $$
declare fid uuid; oa uuid; sa uuid; ob uuid; a uuid; b uuid;
begin
  insert into auth.users(email) values ('pay.founder@x.test') returning id into fid;
  insert into auth.users(email) values ('pay.owner.a@x.test') returning id into oa;
  insert into auth.users(email) values ('pay.staff.a@x.test') returning id into sa;
  insert into auth.users(email) values ('pay.owner.b@x.test') returning id into ob;
  insert into public.bk_businesses(slug,name,timezone,capacity,privacy_url,max_pending_total,max_pending_per_email) values ('pay-alpha','Pay Alpha Salon','America/New_York',5,'https://pay.test/privacy',100,20) returning id into a;
  insert into public.bk_businesses(slug,name,timezone,capacity,privacy_url) values ('pay-beta','Pay Beta Barbers','America/Chicago',5,'https://pay.test/privacy') returning id into b;
  insert into public.bk_services(business_id,category,name,price_text,duration_min,sort_order,deposit_cents) values (a,'Cuts','Cut','$30',30,1,2000),(a,'Cuts','Color','$90',60,2,null),(b,'Cuts','Cut','$30',30,1,1500);
  insert into public.bk_hours(business_id,dow,open_time,close_time) select x, g, '09:00','17:00' from unnest(array[a,b]) x, generate_series(0,6) g;
  insert into public.bk_members values (a,oa,'owner'),(a,sa,'staff'),(b,ob,'owner');
  insert into t.ctx values ('pfid',fid::text),('poa',oa::text),('psa',sa::text),('pob',ob::text),('pA',a::text),('pB',b::text);
end $$;

-- ===== PAY1. Off by default =====
do $$ declare d date := t.c('d')::date + 20; r jsonb; begin
  perform t.as_user(null);
  perform t.rec('PAY: deposit info is empty while deposits are off', public.bk_deposit_info('pay-alpha') = '{}'::jsonb);
  r := public.bk_request_appointment('pay-alpha','Cut',d,'09:00','Pat Off','pat.off@x.test','4075550101',null,true);
  reset role;
  perform t.rec('PAY: a deposit service is NOT charged and has no pay token while deposits are off (default)', (select payment_status = 'none' and not exists (select 1 from public.bk_pay_tokens k where k.appointment_id = bk_appointments.id) and deposit_cents is null from public.bk_appointments where ref_code = r->>'ref_code'));
  perform t.as_user(null);
  perform t.rec('PAY: bk_pay_token returns nothing for a booking that is not awaiting payment', public.bk_pay_token(r->>'ref_code','pat.off@x.test') is null);
  reset role;
end $$;

-- ===== PAY2. Who may switch deposits on =====
do $$ declare A text := t.c('pA'); begin
  perform t.as_user(t.c('poa'));
  perform t.rec('PAY: an owner cannot turn deposits on (Founder only)', t.err('insert into public.bk_pay_settings(business_id,deposits_enabled) values ('''||A||''',true)') like '%row-level security%');
  perform t.rec('PAY: an owner cannot read or change another business''s settings', t.n('select 1 from public.bk_pay_settings') = 0);
  reset role; perform t.as_user(t.c('pfid'), true);
  perform t.rec('PAY: the Founder can enable deposits', t.rows('insert into public.bk_pay_settings(business_id,deposits_enabled) values ('''||A||''',true)') = 1);
  reset role;
  perform t.as_user(t.c('poa'));
  perform t.rec('PAY: the owner can read their own payment settings', t.n('select 1 from public.bk_pay_settings') = 1);
  perform t.rec('PAY: an owner cannot change the PayPal account that receives the money', t.rows('update public.bk_pay_settings set pay_account = ''evil''') = 0);
  perform t.as_user(t.c('psa'));
  perform t.rec('PAY: staff cannot read payment settings', t.n('select 1 from public.bk_pay_settings') = 0);
  perform t.as_user(t.c('pob'));
  perform t.rec('PAY: another business''s owner sees none of it', t.n('select 1 from public.bk_pay_settings') = 0);
  reset role;
end $$;

-- ===== PAY3. Booking a deposit service =====
do $$ declare d date := t.c('d')::date + 21; r jsonb; r2 jsonb; tok text; begin
  perform t.as_user(null);
  perform t.rec('PAY: deposit info lists only deposit services and amounts', public.bk_deposit_info('pay-alpha') = '{"Cut": 2000}'::jsonb);
  perform t.rec('PAY: deposit info for a business without settings is empty', public.bk_deposit_info('pay-beta') = '{}'::jsonb);
  r := public.bk_request_appointment('pay-alpha','Cut',d,'09:00','Pat Pay','pat.pay@x.test','4075550102',null,true);
  r2 := public.bk_request_appointment('pay-alpha','Color',d,'10:00','Col Or','col.or@x.test','4075550103',null,true);
  reset role;
  perform t.rec('PAY: deposit service request is awaiting payment with the amount and a token set by the database',
    (select payment_status = 'awaiting' and deposit_cents = 2000 and exists (select 1 from public.bk_pay_tokens k where k.appointment_id = bk_appointments.id) from public.bk_appointments where ref_code = r->>'ref_code'));
  perform t.rec('PAY: a service without a deposit is unaffected', (select payment_status = 'none' and not exists (select 1 from public.bk_pay_tokens k where k.appointment_id = bk_appointments.id) from public.bk_appointments where ref_code = r2->>'ref_code'));
  perform t.rec('PAY: the booking response does not contain the token', not (r ? 'pay_token'));
  perform t.as_user(null);
  tok := public.bk_pay_token(r->>'ref_code','PAT.PAY@x.test');
  perform t.rec('PAY: ref + email (any case) returns the private token', tok ~ '^[0-9a-f]{64}$');
  -- FAIL CLOSED (20261210): no client address means no token; one address is capped at 30 lookups per hour
  perform set_config('request.headers', '', false);
  perform t.rec('PAY: no client address means no token (fail closed, never an unthrottled lookup)', public.bk_pay_token(r->>'ref_code','PAT.PAY@x.test') is null);
  perform set_config('request.headers', '{"cf-connecting-ip":"198.51.100.10"}', false);
  perform t.rec('PAY: restoring a client address restores the lookup', public.bk_pay_token(r->>'ref_code','PAT.PAY@x.test') ~ '^[0-9a-f]{64}$');
  reset role;   -- the bucket key helper is not granted to anon; the test owner sets the counter
  update public.bk_throttle set n = 30 where bucket = 'pt:' || public.bk__visitor_key('00000000-0000-0000-0000-000000000000'::uuid);
  perform t.as_user(null);
  perform t.rec('PAY: after 30 lookups from one address, the next is refused even with correct details', public.bk_pay_token(r->>'ref_code','PAT.PAY@x.test') is null);
  reset role;
  update public.bk_throttle set n = 0 where bucket = 'pt:' || public.bk__visitor_key('00000000-0000-0000-0000-000000000000'::uuid);
  perform t.as_user(null);
  perform t.rec('PAY: wrong email returns nothing', public.bk_pay_token(r->>'ref_code','other@x.test') is null);
  perform t.rec('PAY: wrong reference returns nothing', public.bk_pay_token('ZZZZZZZZ','pat.pay@x.test') is null);
  perform t.rec('PAY: anon cannot read bk_payments or the pay token column', t.err('select * from public.bk_payments') like '%permission denied%' and t.err('select * from public.bk_pay_tokens') like '%permission denied%');
  perform t.rec('PAY: anon cannot call any service-role payment function', t.err('select public.bk_pay_get(''x'')') like '%permission denied%' and t.err('select public.bk_pay_record(''o'',''c'',1,''USD'')') like '%permission denied%'
    and t.err('select public.bk_pay_refund_reserve(gen_random_uuid(),1)') like '%permission denied%' and t.err('select public.bk_pay_expire_unpaid()') like '%permission denied%');
  perform t.as_user(t.c('poa'));
  perform t.rec('PAY: signed-in owners cannot call them either', t.err('select public.bk_pay_record(''o'',''c'',1,''USD'')') like '%permission denied%');
  perform t.rec('PAY: an owner cannot read pay tokens (no table privilege)', t.err('select token from public.bk_pay_tokens') like '%permission denied%');
  perform t.as_user(t.c('psa'));
  perform t.rec('PAY: staff cannot read pay tokens', t.err('select token from public.bk_pay_tokens') like '%permission denied%');
  reset role;
  insert into t.ctx values ('ptok', tok), ('pref', r->>'ref_code');
end $$;

-- ===== PAY4. Order, record, duplicate protection =====
do $$ declare tok text := t.c('ptok'); g jsonb; o jsonb; rec jsonb; again jsonb; ap uuid; begin
  set local role service_role;
  g := public.bk_pay_get(tok);
  perform t.rec('PAY: pay_get returns the amount and account from the database', (g->>'deposit_cents')::int = 2000 and g->>'pay_account' = 'default' and g->>'payment_status' = 'awaiting');
  perform t.rec('PAY: pay_get with a bad token returns nothing', public.bk_pay_get('nope') is null and public.bk_pay_get(repeat('a',64)) is null);
  o := public.bk_pay_order_created(tok, 'ORDER-AAA-1');
  perform t.rec('PAY: order amount is the database deposit (2000)', (o->>'amount_cents')::int = 2000);
  perform t.rec('PAY: same order id cannot be stored twice', t.err('select public.bk_pay_order_created('''||tok||''',''ORDER-AAA-1'')') like '%duplicate key%');
  perform t.rec('PAY: wrong amount from PayPal is NOT recorded as paid (stored for review)', public.bk_pay_record('ORDER-AAA-1','CAP-WRONG-1',500,'USD')->>'result' = 'needs_review');
  reset role;
  perform t.rec('PAY: ...and the booking is not marked paid', (select payment_status from public.bk_appointments where ref_code = t.c('pref')) = 'needs_review');
  -- fresh order for the real payment
  set local role service_role;
  update public.bk_payments set status = 'failed' where order_id = 'ORDER-AAA-1';
  reset role;
  update public.bk_appointments set payment_status = 'awaiting' where ref_code = t.c('pref');
  set local role service_role;
  o := public.bk_pay_order_created(tok, 'ORDER-AAA-2');
  perform t.rec('PAY: wrong currency is refused into review', public.bk_pay_record('ORDER-AAA-2','CAP-EUR-1',2000,'EUR')->>'result' = 'needs_review');
  reset role;
  update public.bk_appointments set payment_status = 'awaiting' where ref_code = t.c('pref');
  update public.bk_payments set status = 'failed', capture_id = null where order_id = 'ORDER-AAA-2';
  set local role service_role;
  o := public.bk_pay_order_created(tok, 'ORDER-AAA-3');
  rec := public.bk_pay_record('ORDER-AAA-3','CAP-GOOD-1',2000,'USD');
  perform t.rec('PAY: correct capture is recorded', rec->>'result' = 'recorded' and rec->>'status' = 'completed');
  again := public.bk_pay_record('ORDER-AAA-3','CAP-GOOD-1',2000,'USD');
  perform t.rec('PAY: the same capture delivered again (webhook replay) is idempotent', again->>'result' = 'already_recorded');
  perform t.rec('PAY: a different capture on a paid order is refused', t.err('select public.bk_pay_record(''ORDER-AAA-3'',''CAP-OTHER-1'',2000,''USD'')') like '%ORDER_HAS_OTHER_CAPTURE%');
  perform t.rec('PAY: unknown order is refused', t.err('select public.bk_pay_record(''NOPE-ORDER'',''CAP-X-12345'',2000,''USD'')') like '%UNKNOWN_ORDER%');
  perform t.rec('PAY: a paid booking cannot start another order', t.err('select public.bk_pay_order_created('''||tok||''',''ORDER-AAA-4'')') like '%NOT_PAYABLE%');
  reset role;
  perform t.rec('PAY: booking is marked paid once, with a time', (select payment_status = 'paid' and paid_at is not null from public.bk_appointments where ref_code = t.c('pref')));
  perform t.as_user(null);
  perform t.rec('PAY: once paid, the token lookup returns nothing', public.bk_pay_token(t.c('pref'),'pat.pay@x.test') is null);
  reset role;
  -- A second payment on an already paid booking (customer paid twice from two PayPal tabs): money taken -> kept for review, never silently dropped
  select id into ap from public.bk_appointments where ref_code = t.c('pref');
  insert into public.bk_payments(business_id, appointment_id, order_id, amount_cents) values (t.c('pA')::uuid, ap, 'ORDER-DUP-1', 2000);
  set local role service_role;
  rec := public.bk_pay_record('ORDER-DUP-1','CAP-DUP-1',2000,'USD');
  perform t.rec('PAY: DUPLICATE PAYMENT on a paid booking is stored as needs_review (ALREADY_PAID)', rec->>'result' = 'needs_review' and rec->>'reason' = 'ALREADY_PAID');
  reset role;
  perform t.rec('PAY: ...and the booking stays paid', (select payment_status from public.bk_appointments where id = ap) = 'paid');
  perform t.rec('PAY: database allows only ONE completed payment per booking (unique index)', t.err('insert into public.bk_payments(business_id,appointment_id,order_id,capture_id,amount_cents,status) values ('''||t.c('pA')||''','''||ap||''',''ORDER-DUP-2'',''CAP-DUP-2'',2000,''completed'')') like '%bk_payments_one_paid%');
  perform t.rec('PAY: a paid booking cannot be deleted by anyone (accounting record)', (select t.err('delete from public.bk_appointments where id = '''||ap||'''') like '%violates foreign key%'));
  insert into t.ctx values ('pap', ap::text);
end $$;

-- ===== PAY5. Visibility =====
do $$ begin
  perform t.as_user(t.c('poa'));
  perform t.rec('PAY: owner sees their business''s payments', t.n('select 1 from public.bk_payments') >= 3);
  perform t.as_user(t.c('psa'));
  perform t.rec('PAY: staff do not see the payment records (only the booking''s status)', t.n('select 1 from public.bk_payments') = 0);
  perform t.rec('PAY: staff can see the booking payment status', t.n('select 1 from public.bk_appointments where payment_status = ''paid''') >= 1);
  perform t.as_user(t.c('pob'));
  perform t.rec('PAY: another business sees no payments', t.n('select 1 from public.bk_payments') = 0 and t.n('select 1 from public.bk_refunds') = 0);
  perform t.rec('PAY: owners cannot insert or edit payments', t.err('insert into public.bk_payments(business_id,appointment_id,order_id,amount_cents) values ('''||t.c('pB')||''','''||t.c('pap')||''',''ORDER-HACK-1'',100)') like '%permission denied%'
    and t.err('update public.bk_payments set status = ''completed''') like '%permission denied%');
  perform t.as_user(null);
  perform t.rec('PAY: anon cannot change a booking''s payment status', t.err('update public.bk_appointments set payment_status = ''paid''') like '%permission denied%');
  reset role;
  perform t.rec('PAY: audit log has no payment identifiers or amounts', not exists (select 1 from public.bk_audit_log where detail::text ~* 'CAP-|ORDER-|REFUND-|amount_cents|payment|paypal'));
end $$;

-- ===== PAY6. Refunds =====
do $$ declare ap uuid := t.c('pap')::uuid; pid uuid; r jsonb; r2 jsonb; uoa uuid := t.c('poa')::uuid; usa uuid := t.c('psa')::uuid; uob uuid := t.c('pob')::uuid; begin
  select id into pid from public.bk_payments where order_id = 'ORDER-AAA-3';
  set local role service_role;
  perform t.rec('PAY: owner of the business may refund', public.bk_pay_can_refund(uoa, false, pid));
  perform t.rec('PAY: staff may NOT refund', not public.bk_pay_can_refund(usa, false, pid));
  perform t.rec('PAY: another business''s owner may NOT refund', not public.bk_pay_can_refund(uob, false, pid));
  perform t.rec('PAY: the Founder (verified admin) may refund', public.bk_pay_can_refund(gen_random_uuid(), true, pid));
  perform t.rec('PAY: a random user may NOT refund', not public.bk_pay_can_refund(gen_random_uuid(), false, pid));
  r := public.bk_pay_refund_reserve(pid, 500);
  perform t.rec('PAY: partial refund reserves $5.00', (r->>'amount_cents')::int = 500 and r->>'capture_id' = 'CAP-GOOD-1');
  perform t.rec('PAY: a second click cannot over-refund (only $15.00 left unreserved)', t.err('select public.bk_pay_refund_reserve('''||pid||''', 1600)') like '%REFUND_EXCEEDS%');
  perform t.rec('PAY: zero or negative refund refused', t.err('select public.bk_pay_refund_reserve('''||pid||''', 0)') like '%REFUND_EXCEEDS%' and t.err('select public.bk_pay_refund_reserve('''||pid||''', -5)') like '%REFUND_EXCEEDS%');
  r2 := public.bk_pay_refund_recorded('CAP-GOOD-1','REFUND-1-AAAA',500);
  perform public.bk_pay_refund_release(pid, 500);
  perform t.rec('PAY: refund recorded: partially refunded, $5.00', (r2->>'refunded_cents')::int = 500 and r2->>'status' = 'partially_refunded');
  r2 := public.bk_pay_refund_recorded('CAP-GOOD-1','REFUND-1-AAAA',500);
  perform t.rec('PAY: the same refund delivered again (webhook after our own call) is counted ONCE', (r2->>'refunded_cents')::int = 500);
  r := public.bk_pay_refund_reserve(pid, null);
  perform t.rec('PAY: refund of the remainder = $15.00', (r->>'amount_cents')::int = 1500);
  perform public.bk_pay_refund_release(pid, 1500);
  r2 := public.bk_pay_refund_recorded('CAP-GOOD-1','REFUND-2-AAAA',1500);
  perform t.rec('PAY: fully refunded', (r2->>'refunded_cents')::int = 2000 and r2->>'status' = 'refunded');
  perform t.rec('PAY: a fully refunded payment cannot be refunded again', t.err('select public.bk_pay_refund_reserve('''||pid||''', 1)') like '%NOT_REFUNDABLE%');
  perform t.rec('PAY: an over-large refund event from PayPal is capped at the amount paid', (public.bk_pay_refund_recorded('CAP-GOOD-1','REFUND-3-AAAA',9999)->>'refunded_cents')::int = 2000);
  perform t.rec('PAY: refund for an unknown capture is refused', t.err('select public.bk_pay_refund_recorded(''CAP-NOPE-1'',''REFUND-9-AAAA'',100)') like '%UNKNOWN_CAPTURE%');
  reset role;
  perform t.rec('PAY: booking shows refunded', (select payment_status from public.bk_appointments where id = ap) = 'refunded');
  perform t.rec('PAY: reservation fully released', (select refund_reserved_cents from public.bk_payments where id = pid) = 0);
  perform t.as_user(t.c('poa'));
  perform t.rec('PAY: owner can see refunds of their business', t.n('select 1 from public.bk_refunds') >= 2);
  perform t.as_user(t.c('pob'));
  perform t.rec('PAY: another business cannot see refunds', t.n('select 1 from public.bk_refunds') = 0);
  reset role;
end $$;

-- ===== PAY7. Cancelled booking paid late; unpaid holds expire =====
do $$ declare d date := t.c('d')::date + 22; r jsonb; r2 jsonb; tok text; aid uuid; rec jsonb; n int; begin
  perform t.as_user(null);
  r := public.bk_request_appointment('pay-alpha','Cut',d,'09:00','Late Pay','late.pay@x.test','4075550104',null,true);
  tok := public.bk_pay_token(r->>'ref_code','late.pay@x.test');
  reset role;
  select id into aid from public.bk_appointments where ref_code = r->>'ref_code';
  set local role service_role;
  perform public.bk_pay_order_created(tok, 'ORDER-LATE-1');
  reset role;
  perform t.as_user(t.c('poa'));
  perform public.bk_admin_set_status(aid, 'rejected');
  reset role;
  set local role service_role;
  rec := public.bk_pay_record('ORDER-LATE-1','CAP-LATE-1',2000,'USD');
  perform t.rec('PAY: payment for a cancelled/rejected booking is kept for review (BOOKING_CLOSED), not lost', rec->>'result' = 'needs_review' and rec->>'reason' = 'BOOKING_CLOSED');
  perform t.rec('PAY: ...and it can still be refunded', (public.bk_pay_refund_reserve((rec->>'payment_id')::uuid, null)->>'amount_cents')::int = 2000);
  reset role;

  -- expiry: an unpaid pending request is released after the hold; paid ones and approved ones are not touched
  perform t.as_user(null);
  r := public.bk_request_appointment('pay-alpha','Cut',d,'10:00','Slow Pay','slow.pay@x.test','4075550105',null,true);
  reset role;
  update public.bk_appointments set created_at = now() - interval '2 hours' where ref_code = r->>'ref_code';
  perform t.as_user(null);
  r2 := public.bk_request_appointment('pay-alpha','Cut',d,'11:00','Fresh Pay','fresh.pay@x.test','4075550106',null,true);
  reset role;
  update public.bk_appointments set created_at = now() - interval '2 hours' where id = t.c('pap')::uuid;
  set local role service_role;
  n := public.bk_pay_expire_unpaid();
  reset role;
  perform t.rec('PAY: expiry releases exactly the old unpaid pending request', n = 1);
  perform t.rec('PAY: ...it is cancelled with a reason', (select status = 'cancelled' and payment_status = 'none' from public.bk_appointments where ref_code = r->>'ref_code'));
  perform t.rec('PAY: a fresh unpaid request is kept', (select status = 'pending' and payment_status = 'awaiting' from public.bk_appointments where ref_code = r2->>'ref_code'));
  perform t.rec('PAY: an old but PAID booking is never released', (select status <> 'cancelled' from public.bk_appointments where id = t.c('pap')::uuid));
  perform t.as_user(null);
  perform t.rec('PAY: the expired booking can no longer be paid', public.bk_pay_token(r->>'ref_code','slow.pay@x.test') is null);
  reset role;
end $$;
