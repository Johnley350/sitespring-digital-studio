// Booking deposits: the REAL payment logic (supabase/functions/bk-payments/core.mjs) against the REAL database functions (scratch PostgreSQL)
// and a FAKE PayPal (test/fake_paypal.mjs). Proves our rules: server-side amount, server-side capture, verification, duplicate-payment protection,
// refund authorisation and no double refund. Does NOT prove real PayPal accepts our requests (needs the Sandbox: test/paypal_sandbox_live.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHandler, LIVE_CONFIRM } from '../supabase/functions/bk-payments/core.mjs';
import { fakePayPal } from './fake_paypal.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const have = !!process.env.PGHOST && !!process.env.PGPORT;
const DB = 'bk_pay';
const ex = promisify(execFile);
const pargs = (db, a) => ['-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db, ...a];
const penv = { ...process.env, PGOPTIONS: '-c client_min_messages=warning' };
const psqlSync = (a, db = DB) => execFileSync('psql', pargs(db, a), { encoding: 'utf8', env: penv });
const sql = (q, db) => psqlSync(['-c', q], db);
const q1 = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
// service-role call of one database function; returns parsed JSON (or text)
async function rpc(fn, args = []) {
  const VOID = ['bk_pay_fail', 'bk_pay_refund_release'];
  const query = VOID.includes(fn) ? `set role service_role; select public.${fn}(${args.map(q1).join(',')})` : `set role service_role; select to_json(public.${fn}(${args.map(q1).join(',')}))`;
  try { const { stdout } = await ex('psql', pargs(DB, ['-c', query]), { env: penv }); const line = stdout.split('\n').filter((l) => l && l !== 'SET').join('\n'); return line && !VOID.includes(fn) ? JSON.parse(line) : null; }
  catch (e) { throw new Error(String(e.stderr || e.message)); }
}
const svcSql = async (query) => { const { stdout } = await ex('psql', pargs(DB, ['-c', 'set role service_role; ' + query]), { env: penv }); return stdout.split('\n').filter((l) => l && l !== 'SET').join('\n'); };

function makeDb() {
  return {
    pay: (t) => rpc('bk_pay_get', [t]),
    orderCreated: (t, o) => rpc('bk_pay_order_created', [t, o]),
    order: (o) => rpc('bk_pay_order', [o]),
    fail: (o, n) => rpc('bk_pay_fail', [o, n]),
    record: (o, c, cents, cur) => rpc('bk_pay_record', [o, c, cents, cur]),
    canRefund: (u, a, p) => rpc('bk_pay_can_refund', [u, a, p]),
    refundReserve: (p, c) => rpc('bk_pay_refund_reserve', [p, c]),
    refundRecorded: (cap, rid, c) => rpc('bk_pay_refund_recorded', [cap, rid, c]),
    refundRelease: (p, c) => rpc('bk_pay_refund_release', [p, c]),
    insertEvent: async (e) => { try { await svcSql(`insert into public.bk_paypal_events(event_id,event_type,resource_id) values (${q1(e.event_id)},${q1(e.event_type)},${q1(e.resource_id)})`); return true; }
      catch (er) { if (!String(er.stderr).includes('duplicate key')) throw er; const st = (await svcSql(`select status from public.bk_paypal_events where event_id = ${q1(e.event_id)}`)).trim();
        if (['failed', 'received'].includes(st)) { await svcSql(`update public.bk_paypal_events set status='received' where event_id=${q1(e.event_id)}`); return true; } return false; } },
    updateEvent: async (id, p) => { await svcSql(`update public.bk_paypal_events set status=${q1(p.status)}, note=${q1((p.note || '').slice(0, 200))}, processed_at=now() where event_id=${q1(id)}`); },
  };
}

const SECRET = 'TOP-SECRET-PAYPAL-VALUE';
const baseEnv = { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: SECRET, PAYPAL_WEBHOOK_ID: 'WH-1', PAYPAL_ENV: 'sandbox', SITE_URL: 'https://example.test/site' };

test('booking deposits: PayPal flow against real DB functions and a fake PayPal', { skip: !have && 'no scratch PostgreSQL (PGHOST/PGPORT)', timeout: 240000 }, async (t) => {
  sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  for (const f of ['sql/bootstrap.sql', '../supabase/migrations/20261208_booking_multitenant.sql', '../supabase/migrations/20261209_booking_phase2.sql', '../supabase/migrations/20261210_booking_payments.sql']) psqlSync(['-f', path.join(here, f)]);
  sql('alter role service_role bypassrls'); sql('grant select on public.bk_appointments, public.bk_businesses to service_role');
  t.after(() => { try { sql(`drop database if exists ${DB}`, 'postgres'); } catch {} });
  const uid = (e) => sql(`insert into auth.users(email) values ('${e}') returning id`).trim().split('\n')[0];
  const ownerA = uid('own.a@p.test'), staffA = uid('staff.a@p.test'), ownerB = uid('own.b@p.test');
  sql(`insert into public.bk_businesses(slug,name,privacy_url,require_consent,capacity,lead_minutes,horizon_days,max_pending_total,max_pending_per_email,max_requests_per_ip_hour,max_requests_per_hour)
       values ('pay-a','Pay A Salon','https://p.test/privacy',false,9,0,60,500,10,100,1000),('pay-b','Pay B Barbers','https://p.test/privacy',false,9,0,60,500,10,100,1000);
       insert into public.bk_hours(business_id,dow,open_time,close_time) select id,g,'09:00','17:00' from public.bk_businesses, generate_series(0,6) g where slug like 'pay-%';
       insert into public.bk_services(business_id,category,name,price_text,duration_min,deposit_cents) select id,'Hair','Cut','$30',30,2000 from public.bk_businesses where slug='pay-a';
       insert into public.bk_services(business_id,category,name,price_text,duration_min) select id,'Hair','Shave','$20',30 from public.bk_businesses where slug='pay-a';
       insert into public.bk_services(business_id,category,name,price_text,duration_min,deposit_cents) select id,'Hair','Cut','$30',30,1500 from public.bk_businesses where slug='pay-b';
       insert into public.bk_members select id,'${ownerA}','owner' from public.bk_businesses where slug='pay-a';
       insert into public.bk_members select id,'${staffA}','staff' from public.bk_businesses where slug='pay-a';
       insert into public.bk_members select id,'${ownerB}','owner' from public.bk_businesses where slug='pay-b';
       insert into public.bk_pay_settings(business_id,deposits_enabled) select id,true from public.bk_businesses where slug='pay-a';`);
  let slot = 0;
  // a genuine customer request through the public function (as the anonymous role); returns {ref, token}
  const book = (service = 'Cut', slug = 'pay-a') => {
    slot += 1; const email = `c${slot}@cust.test`; const day = sql(`select (now() at time zone 'UTC')::date + ${3 + (slot % 50)}`).trim();   // capacity is 9 per slot, so one time of day is enough
    const out = sql(`set role anon; set request.headers = '{"cf-connecting-ip":"203.0.113.${(slot % 200) + 1}"}'; select public.bk_request_appointment('${slug}','${service}','${day}','10:00','Cust ${slot}','${email}','4075550${100 + slot}')`).split('\n').filter((l) => l && l !== 'SET')[0];
    const ref = JSON.parse(out).ref_code;
    // the lookup needs a client address (fail closed); a fresh address per call keeps each customer under the per-address cap
    const tok = sql(`set role anon; set request.headers = '{"cf-connecting-ip":"203.0.113.${(slot % 200) + 1}"}'; select public.bk_pay_token('${ref}','${email}')`).split('\n').filter((l) => l && l !== 'SET')[0] || '';
    return { ref, token: tok, email };
  };
  const apptState = (ref) => JSON.parse(sql(`select row_to_json(x) from (select id, status, payment_status, deposit_cents, paid_at is not null as paid from public.bk_appointments where ref_code='${ref}') x`));
  const payRows = (ref) => JSON.parse(sql(`select coalesce(json_agg(p order by created_at),'[]') from public.bk_payments p where appointment_id = (select id from public.bk_appointments where ref_code='${ref}')`));
  const users = { 'jwt-ownerA': { id: ownerA }, 'jwt-staffA': { id: staffA }, 'jwt-ownerB': { id: ownerB }, 'jwt-founder': { id: '00000000-0000-0000-0000-0000000000f0', isAdmin: true } };
  const auth = { getUser: async (jwt) => users[jwt] || null };
  const mk = (env = baseEnv) => { const pay = fakePayPal({ secret: SECRET }); const db = makeDb(); const app = createHandler({ env, fetch: pay.fetch, db, auth }); return { pay, db, app, call: (route, o = {}) => app.handle({ route, method: o.method || 'POST', rawBody: o.body === undefined ? '' : JSON.stringify(o.body), query: o.query, headers: o.headers || {}, account: o.account }) }; };
  const orderFor = async (S, token) => { const r = await S.call('create-order', { body: { token } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return new URL(r.body.approveUrl).searchParams.get('token'); };

  await t.test('amount comes from the database; browser cannot choose it; status page shows only own booking', async () => {
    const S = mk(); const b = book();
    assert.match(b.token, /^[0-9a-f]{64}$/);
    const st = await S.call('status', { method: 'GET', query: { t: b.token } });
    assert.deepEqual([st.status, st.body.deposit_cents, st.body.payment_status, st.body.business], [200, 2000, 'awaiting', 'Pay A Salon']);
    assert.ok(!/cust\.test|4075550|Cust /.test(JSON.stringify(st.body)), 'no customer details on the public status');
    const r = await S.call('create-order', { body: { token: b.token, amount: 1, amountCents: 1, amount_cents: 1, value: '0.01' } });
    assert.equal(r.status, 200);
    const sent = JSON.parse(S.pay.calls.find((c) => c.path === '/v2/checkout/orders').body);
    assert.equal(sent.purchase_units[0].amount.value, '20.00'); assert.equal(sent.purchase_units[0].amount.currency_code, 'USD');
    assert.equal(sent.purchase_units[0].custom_id, apptState(b.ref).id);
    assert.ok(sent.payment_source.paypal.experience_context.return_url.startsWith('https://example.test/site/book-pay.html?t=' + b.token));
    assert.match(r.body.approveUrl, /^https:\/\/www\.sandbox\.paypal\.com\//);
    assert.equal(apptState(b.ref).payment_status, 'awaiting', 'creating an order never marks anything paid');
    for (const bad of [undefined, '', 'x', 'g'.repeat(64)]) assert.equal((await S.call('create-order', { body: { token: bad } })).status, 400);
    assert.equal((await S.call('create-order', { body: { token: 'a'.repeat(64) } })).status, 404);
  });

  await t.test('a service without a deposit, or a business with deposits off, cannot be paid', async () => {
    const S = mk(); const plain = book('Shave'); assert.equal(plain.token, '');
    const other = book('Cut', 'pay-b'); assert.equal(other.token, '', 'business pay-b has deposits off (Founder has not enabled them)');
    assert.equal(apptState(other.ref).payment_status, 'none');
  });

  await t.test('capture: refused before approval; paid once after approval; replays and returns are idempotent', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token);
    let r = await S.call('capture', { body: { token: b.token, orderId: oid } });
    assert.deepEqual([r.status, r.body.status], [200, 'not_approved']); assert.equal(apptState(b.ref).payment_status, 'awaiting');
    assert.equal((await S.call('capture', { body: { token: 'f'.repeat(64), orderId: oid } })).status, 404, 'another token cannot capture this order');
    S.pay.approve(oid);
    r = await S.call('capture', { body: { token: b.token, orderId: oid } });
    assert.equal(r.body.status, 'paid'); let a = apptState(b.ref); assert.deepEqual([a.payment_status, a.paid], ['paid', true]);
    r = await S.call('capture', { body: { token: b.token, orderId: oid } }); assert.equal(r.body.status, 'paid');
    assert.equal(S.pay.count('POST', /\/capture$/), 2, 'one real capture request before approval failed, one succeeded; the third call never reached PayPal');
    assert.equal(payRows(b.ref).filter((p) => p.status === 'completed').length, 1);
    const again = await S.call('create-order', { body: { token: b.token } });
    assert.deepEqual([again.status, again.body.error], [409, 'ALREADY_PAID'], 'cannot pay twice');
  });

  await t.test('webhook racing the return page: still exactly one payment', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid);
    const ev = S.pay.event('CHECKOUT.ORDER.APPROVED', { id: oid });
    const [w, c] = await Promise.all([S.call('webhook', { headers: ev.headers, body: ev.event }), S.call('capture', { body: { token: b.token, orderId: oid } })]);
    assert.equal(w.status, 200); assert.equal(c.status, 200);
    assert.equal(apptState(b.ref).payment_status, 'paid'); assert.equal(payRows(b.ref).filter((p) => p.status === 'completed').length, 1);
    assert.equal(S.pay.caps.size, 1, 'PayPal captured once');
  });

  await t.test('webhook security: bad signature stored nothing; replay is ignored; unknown order goes to review', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid);
    await S.call('capture', { body: { token: b.token, orderId: oid } });
    const cap = [...S.pay.caps.values()][0];
    const good = S.pay.event('PAYMENT.CAPTURE.COMPLETED', S.pay.capturedEvent(cap));
    const bad = await S.call('webhook', { headers: good.badHeaders, body: good.event });
    assert.deepEqual([bad.status, bad.body.error], [401, 'BAD_SIGNATURE']);
    assert.equal(sql(`select count(*) from public.bk_paypal_events where event_id='${good.event.id}'`).trim(), '0', 'a forged event is not even stored');
    assert.equal((await S.call('webhook', { headers: {}, body: good.event })).status, 401, 'missing signature headers');
    const ok1 = await S.call('webhook', { headers: good.headers, body: good.event }); assert.equal(ok1.status, 200);
    const ok2 = await S.call('webhook', { headers: good.headers, body: good.event }); assert.equal(ok2.body.result, 'duplicate_event');
    const again = S.pay.event('PAYMENT.CAPTURE.COMPLETED', S.pay.capturedEvent(cap));   // PayPal redelivers under a NEW event id
    await S.call('webhook', { headers: again.headers, body: again.event });
    assert.equal(payRows(b.ref).length, 1); assert.equal(apptState(b.ref).payment_status, 'paid');
    const unk = S.pay.event('PAYMENT.CAPTURE.COMPLETED', { id: 'CAPX000001', status: 'COMPLETED', amount: { currency_code: 'USD', value: '20.00' }, supplementary_data: { related_ids: { order_id: 'NOSUCHORDER' } } });
    const u = await S.call('webhook', { headers: unk.headers, body: unk.event }); assert.equal(u.body.result, 'needs_review');
    assert.equal((await S.call('webhook', { headers: good.headers, rawBody: undefined, body: undefined })).status, 400);
  });

  await t.test('tampered or unexpected amount from PayPal is kept for review, never marked paid', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid); S.pay.inject.captureAmount = '5.00';
    const r = await S.call('capture', { body: { token: b.token, orderId: oid } });
    assert.equal(r.body.status, 'needs_review'); const a = apptState(b.ref); assert.notEqual(a.payment_status, 'paid');
    assert.equal(payRows(b.ref)[0].note, 'AMOUNT_MISMATCH');
    // an order whose PayPal record names a different booking is not trusted either
    const b3 = book(); const o3 = await orderFor(S, b3.token); S.pay.approve(o3); S.pay.inject.captureAmount = undefined; S.pay.inject.customId = '00000000-0000-4000-8000-000000000001';
    const r3 = await S.call('capture', { body: { token: b3.token, orderId: o3 } }); S.pay.inject.customId = undefined;
    assert.equal(r3.body.status, 'needs_review'); assert.notEqual(apptState(b3.ref).payment_status, 'paid');
  });

  await t.test('DUPLICATE PAYMENT: second approved order for a paid booking is kept for review and can be refunded', async () => {
    const S = mk(); const b = book(); const o1 = await orderFor(S, b.token); const o2 = await orderFor(S, b.token); S.pay.approve(o1); S.pay.approve(o2);   // customer opened PayPal in two tabs
    assert.equal((await S.call('capture', { body: { token: b.token, orderId: o1 } })).body.status, 'paid');
    const r2 = await S.call('capture', { body: { token: b.token, orderId: o2 } });
    assert.equal(r2.body.status, 'needs_review');
    const rows = payRows(b.ref); assert.deepEqual(rows.map((p) => p.status).sort(), ['completed', 'needs_review']); assert.equal(rows.find((p) => p.status === 'needs_review').note, 'ALREADY_PAID');
    assert.equal(apptState(b.ref).payment_status, 'paid');
    const dup = rows.find((p) => p.status === 'needs_review');
    const rf = await S.call('refund', { headers: { authorization: 'Bearer jwt-ownerA' }, body: { paymentId: dup.id } });
    assert.equal(rf.status, 200); assert.equal(rf.body.refunded_cents, 2000); assert.equal(rf.body.status, 'needs_review');
    assert.equal(apptState(b.ref).payment_status, 'paid', 'refunding the duplicate leaves the booking paid');
  });

  await t.test('REFUNDS: only the owner or Founder; one refund per payment; partial then rest; no double click; dashboard refund counted once', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid); await S.call('capture', { body: { token: b.token, orderId: oid } });
    const pid = payRows(b.ref)[0].id; const H = (j) => ({ authorization: 'Bearer ' + j });
    assert.equal((await S.call('refund', { body: { paymentId: pid } })).status, 401, 'no login');
    assert.equal((await S.call('refund', { headers: H('bogus'), body: { paymentId: pid } })).status, 401, 'invalid login');
    assert.equal((await S.call('refund', { headers: H('jwt-staffA'), body: { paymentId: pid } })).status, 403, 'staff cannot refund');
    assert.equal((await S.call('refund', { headers: H('jwt-ownerB'), body: { paymentId: pid } })).status, 403, 'another business\'s owner cannot refund');
    assert.equal((await S.call('refund', { headers: H('jwt-ownerB'), body: { paymentId: '00000000-0000-4000-8000-000000000000' } })).status, 403, 'same answer for a payment that does not exist');
    for (const bad of [{ paymentId: 'x' }, { paymentId: pid, amountCents: 0 }, { paymentId: pid, amountCents: -5 }, { paymentId: pid, amountCents: 1.5 }, { paymentId: pid, amountCents: '500' }, { paymentId: pid, amountCents: 99999999 }])
      assert.equal((await S.call('refund', { headers: H('jwt-ownerA'), body: bad })).status, 400, JSON.stringify(bad));
    assert.equal(S.pay.count('POST', /refund$/), 0, 'nothing reached PayPal so far');
    let r = await S.call('refund', { headers: H('jwt-ownerA'), body: { paymentId: pid, amountCents: 500 } });
    assert.deepEqual([r.status, r.body.refunded_cents, r.body.status], [200, 500, 'partially_refunded']); assert.equal(apptState(b.ref).payment_status, 'partially_refunded');
    assert.equal((await S.call('refund', { headers: H('jwt-ownerA'), body: { paymentId: pid, amountCents: 1600 } })).body.error, 'REFUND_EXCEEDS');
    // double click on "refund the rest": two simultaneous requests
    const [x, y] = await Promise.all([S.call('refund', { headers: H('jwt-ownerA'), body: { paymentId: pid } }), S.call('refund', { headers: H('jwt-founder'), body: { paymentId: pid } })]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409], 'exactly one wins: ' + JSON.stringify([x.body, y.body]));
    assert.equal(S.pay.count('POST', /refund$/), 2, 'PayPal saw exactly two refund requests (500 + 1500)');
    const cap = [...S.pay.caps.values()][0]; assert.equal(cap.refunded, 2000, 'never more than was paid');
    assert.equal(apptState(b.ref).payment_status, 'refunded');
    // our own refund also arrives as a webhook: counted once
    const rid = [...S.pay.refunds.keys()][0]; const ev = S.pay.event('PAYMENT.CAPTURE.REFUNDED', S.pay.refundEvent(rid));
    assert.equal((await S.call('webhook', { headers: ev.headers, body: ev.event })).status, 200);
    assert.equal(sql(`select refunded_cents from public.bk_payments where id='${pid}'`).trim(), '2000');
    assert.equal(sql(`select count(*) from public.bk_refunds where payment_id='${pid}'`).trim(), '2');
    r = await S.call('refund', { headers: H('jwt-ownerA'), body: { paymentId: pid } }); assert.deepEqual([r.status, r.body.error], [409, 'NOT_REFUNDABLE']);
    // a refund made inside PayPal's own dashboard
    const b2 = book(); const o2 = await orderFor(S, b2.token); S.pay.approve(o2); await S.call('capture', { body: { token: b2.token, orderId: o2 } });
    const cap2 = [...S.pay.caps.values()][1]; const drid = S.pay.dashboardRefund(cap2.id, 700); const dev = S.pay.event('PAYMENT.CAPTURE.REFUNDED', S.pay.refundEvent(drid));
    await S.call('webhook', { headers: dev.headers, body: dev.event });
    const dev2 = S.pay.event('PAYMENT.CAPTURE.REFUNDED', S.pay.refundEvent(drid)); await S.call('webhook', { headers: dev2.headers, body: dev2.event });
    assert.equal(payRows(b2.ref)[0].refunded_cents, 700); assert.equal(apptState(b2.ref).payment_status, 'partially_refunded');
    // owner then refunds the remaining 13.00 only
    const rest = await S.call('refund', { headers: H('jwt-ownerA'), body: { paymentId: payRows(b2.ref)[0].id } }); assert.equal(rest.body.refunded_cents, 2000);
    assert.equal(S.pay.caps.get(cap2.id).refunded, 2000);
  });

  await t.test('refund failures release the reservation; a retry sends the same idempotency key', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid); await S.call('capture', { body: { token: b.token, orderId: oid } });
    const pid = payRows(b.ref)[0].id; const H = { authorization: 'Bearer jwt-ownerA' };
    S.pay.inject.fail = { refund: 500 };
    const f = await S.call('refund', { headers: H, body: { paymentId: pid } }); assert.equal(f.status, 502);
    assert.equal(sql(`select refund_reserved_cents from public.bk_payments where id='${pid}'`).trim(), '0', 'reservation released after a failure');
    S.pay.inject.fail = {};
    const ok = await S.call('refund', { headers: H, body: { paymentId: pid } }); assert.equal(ok.status, 200);
    const keys = S.pay.calls.filter((c) => /refund$/.test(c.path)).map((c) => c.headers['paypal-request-id']); assert.equal(keys[0], keys[1], 'same request id for the same refund');
  });

  await t.test('PayPal outage during capture: nothing marked paid; the later webhook completes it', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid); S.pay.inject.fail = { capture: 503 };
    const r = await S.call('capture', { body: { token: b.token, orderId: oid } }); assert.equal(r.status, 502); assert.equal(apptState(b.ref).payment_status, 'awaiting');
    S.pay.inject.fail = {}; const ev = S.pay.event('CHECKOUT.ORDER.APPROVED', { id: oid });
    assert.equal((await S.call('webhook', { headers: ev.headers, body: ev.event })).status, 200); assert.equal(apptState(b.ref).payment_status, 'paid');
  });

  await t.test('unpaid hold expires; a late payment is kept for review (BOOKING_CLOSED), not lost', async () => {
    const S = mk(); const b = book(); const oid = await orderFor(S, b.token); S.pay.approve(oid);
    sql(`update public.bk_appointments set created_at = now() - interval '3 hours' where ref_code='${b.ref}'`);
    assert.ok(Number(await rpc('bk_pay_expire_unpaid')) >= 1); assert.equal(apptState(b.ref).status, 'cancelled');
    const r = await S.call('capture', { body: { token: b.token, orderId: oid } }); assert.equal(r.body.status, 'needs_review');
    assert.equal(payRows(b.ref)[0].note, 'BOOKING_CLOSED'); assert.notEqual(apptState(b.ref).payment_status, 'paid');
  });

  await t.test('configuration: missing secrets, and live mode without the explicit approval, refuse everything', async () => {
    const b = book();
    for (const env of [{ ...baseEnv, PAYPAL_CLIENT_SECRET: '' }, { ...baseEnv, PAYPAL_WEBHOOK_ID: undefined }, { ...baseEnv, PAYPAL_ENV: 'prod' }, { ...baseEnv, SITE_URL: '' }]) {
      const S = mk(env); assert.deepEqual([(await S.call('create-order', { body: { token: b.token } })).status], [503]);
    }
    const live = mk({ ...baseEnv, PAYPAL_ENV: 'live' }); const r = await live.call('create-order', { body: { token: b.token } });
    assert.deepEqual([r.status, r.body.error], [503, 'LIVE_NOT_APPROVED']); assert.equal(live.pay.calls.length, 0, 'no PayPal call at all');
    const live2 = mk({ ...baseEnv, PAYPAL_ENV: 'live', PAYPAL_LIVE_CONFIRM: LIVE_CONFIRM }); assert.equal(live2.app.configProblem('default'), null);
    assert.equal((await mk().call('webhook', { account: 'Bad Account!', headers: {}, body: { id: 'e', event_type: 'x' } })).status, 503);
  });

  await t.test('secrets never appear in any response; second PayPal account uses its own credentials', async () => {
    const S = mk(); const b = book(); const out = [];
    out.push(await S.call('status', { method: 'GET', query: { t: b.token } })); const r = await S.call('create-order', { body: { token: b.token } }); out.push(r);
    out.push(await S.call('capture', { body: { token: b.token, orderId: 'ZZZZZZZZ' } })); out.push(await S.call('refund', { body: {} }));
    assert.ok(!JSON.stringify(out).includes(SECRET)); assert.ok(!JSON.stringify(out).includes('cid'));
    sql(`insert into public.bk_pay_settings(business_id,deposits_enabled,pay_account) select id,true,'salonb' from public.bk_businesses where slug='pay-b'`);
    const b2 = book('Cut', 'pay-b'); assert.match(b2.token, /^[0-9a-f]{64}$/);
    const env2 = { ...baseEnv, PAYPAL_CLIENT_ID__SALONB: 'cid-b', PAYPAL_CLIENT_SECRET__SALONB: 'sec-b', PAYPAL_WEBHOOK_ID__SALONB: 'WH-B' };
    const pay = fakePayPal({ clientId: 'cid-b', secret: 'sec-b', webhookId: 'WH-B' }); const app = createHandler({ env: env2, fetch: pay.fetch, db: makeDb(), auth });
    const ok = await app.handle({ route: 'create-order', method: 'POST', rawBody: JSON.stringify({ token: b2.token }) }); assert.equal(ok.status, 200);
    assert.equal(JSON.parse(pay.calls.find((c) => c.path === '/v2/checkout/orders').body).purchase_units[0].amount.value, '15.00');
    const wrong = await S.call('create-order', { body: { token: b2.token } }); assert.equal(wrong.status, 503, 'account salonb is not configured in the first environment');
  });
});
