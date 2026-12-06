// Offline tests: mock PayPal + in-memory DB that mirrors record_online_payment(). NOT a real PayPal sandbox test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, LIVE_CONFIRM } from '../supabase/functions/paypal-payments/core.mjs';

const TOKEN = 'a'.repeat(64);
function world(over = {}) {
  const s = { invoices: { i1: { id: 'i1', invoice_number: 'INV-1', amount: '500.00', status: 'sent', kind: 'deposit', pay_token: TOKEN } },
    orders: {}, events: {}, payments: [], calls: [], validSig: true, captures: {}, n: 0, ...over };
  const db = {
    getInvoiceByToken: async (t) => Object.values(s.invoices).find((i) => i.pay_token === t) || null,
    getOrder: async (id) => s.orders[id] || null,
    insertOrder: async (o) => { s.orders[o.order_id] = { ...o }; },
    updateOrder: async (id, st) => { s.orders[id].status = st; },
    insertEvent: async (e) => { const x = s.events[e.event_id]; if (x && !['failed', 'received'].includes(x.status)) return false; s.events[e.event_id] = { ...e, status: 'received' }; return true; },
    updateEvent: async (id, p) => { Object.assign(s.events[id], p); },
    recordOnlinePayment: async (a) => {   // mirrors the SQL function
      const inv = s.invoices[a.invoice_id];
      const dup = s.payments.find((p) => p.capture_id === a.capture_id); if (dup) return { result: 'duplicate' };
      if (inv.status === 'paid') throw new Error('ALREADY_PAID');
      if (!['sent', 'overdue'].includes(inv.status)) throw new Error('NOT_PAYABLE');
      if (a.currency !== 'USD') throw new Error('CURRENCY_MISMATCH');
      if (Number(a.amount) !== Number(inv.amount)) throw new Error('AMOUNT_MISMATCH');
      if (!s.orders[a.order_id] || s.orders[a.order_id].invoice_id !== inv.id) throw new Error('UNKNOWN_ORDER');
      s.payments.push({ capture_id: a.capture_id, invoice_id: inv.id, amount: a.amount }); inv.status = 'paid'; s.orders[a.order_id].status = 'completed';
      return { result: 'recorded' };
    },
  };
  const fetch = async (url, opt = {}) => {
    const path = new URL(url).pathname; s.calls.push(opt.method + ' ' + path + ' ' + url.split('/')[2]);
    const R = (data, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => data });
    if (path === '/v1/oauth2/token') return R({ access_token: 'tok' });
    if (path === '/v1/notifications/verify-webhook-signature') return R({ verification_status: s.validSig ? 'SUCCESS' : 'FAILURE' });
    if (path === '/v2/checkout/orders' && opt.method === 'POST') {
      const b = JSON.parse(opt.body); s.lastOrderBody = b; const id = 'ORD' + (++s.n) + 'XXXX'; s.paypalOrders = s.paypalOrders || {};
      s.paypalOrders[id] = { status: 'CREATED', purchase_units: [{ custom_id: b.purchase_units[0].custom_id, payments: { captures: [] } }] };
      return R({ id, links: [{ rel: 'payer-action', href: 'https://sandbox.paypal.com/checkoutnow?token=' + id }] });
    }
    let m = path.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/);
    if (m) { s.captureCalls = (s.captureCalls || 0) + 1; s.lastCaptureReqId = opt.headers['PayPal-Request-Id']; return R({ status: 'COMPLETED' }); }
    m = path.match(/^\/v2\/checkout\/orders\/([^/]+)$/);
    if (m) return R(s.paypalOrders[m[1]] || {}, !!s.paypalOrders?.[m[1]]);
    return R({}, false);
  };
  const env = { PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 'sec', PAYPAL_WEBHOOK_ID: 'wh', PAYPAL_ENV: 'sandbox', SITE_URL: 'https://site.example', ...over.env };
  return { s, app: createHandler({ env, fetch, db, rand: () => 'r' + (++s.n) }) };
}
const SIG = { 'paypal-auth-algo': 'a', 'paypal-cert-url': 'https://api.paypal.com/c', 'paypal-transmission-id': 't', 'paypal-transmission-sig': 's', 'paypal-transmission-time': 'x' };
const post = (app, route, body, headers) => app.handle({ method: 'POST', route, headers, rawBody: typeof body === 'string' ? body : JSON.stringify(body) });
const completed = (s, orderId, over = {}) => { const o = s.paypalOrders[orderId]; o.status = 'COMPLETED'; o.purchase_units[0].payments.captures = [{ id: 'CAP1', status: 'COMPLETED', amount: { currency_code: 'USD', value: over.value || '500.00' } }];
  return { id: over.eid || 'EVT' + Math.random(), event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP1', supplementary_data: { related_ids: { order_id: orderId } } } }; };
async function newOrder(w) { const r = await post(w.app, 'create-order', { token: TOKEN }); return Object.keys(w.s.orders)[0] || r; }

test('create-order uses DB amount, sandbox host, custom_id=invoice, no client-supplied amount', async () => {
  const w = world(); const r = await post(w.app, 'create-order', { token: TOKEN, amount: '0.01' });
  assert.equal(r.status, 200); assert.match(r.body.approveUrl, /^https:\/\/sandbox\.paypal\.com/);
  assert.equal(w.s.lastOrderBody.purchase_units[0].amount.value, '500.00');
  assert.equal(w.s.lastOrderBody.purchase_units[0].custom_id, 'i1');
  assert.ok(w.s.calls.every((c) => c.includes('api-m.sandbox.paypal.com')));
  assert.equal(Object.keys(w.s.orders).length, 1);
});
test('create-order rejects bad/unknown tokens, paid and draft invoices', async () => {
  const w = world(); assert.equal((await post(w.app, 'create-order', { token: 'x' })).status, 400);
  assert.equal((await post(w.app, 'create-order', { token: 'b'.repeat(64) })).status, 404);
  w.s.invoices.i1.status = 'paid'; assert.equal((await post(w.app, 'create-order', { token: TOKEN })).body.error, 'ALREADY_PAID');
  w.s.invoices.i1.status = 'draft'; assert.equal((await post(w.app, 'create-order', { token: TOKEN })).body.error, 'NOT_PAYABLE');
});
test('browser return never marks paid', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const r = await post(w.app, 'capture', { token: TOKEN, orderId: id });
  assert.equal(r.body.status, 'processing'); assert.equal(w.s.invoices.i1.status, 'sent'); assert.equal(w.s.payments.length, 0);
  assert.equal((await post(w.app, 'capture', { token: TOKEN, orderId: 'NOPE12345' })).status, 404);
});
test('invalid signature: 401, nothing stored, nothing paid', async () => {
  const w = world({ validSig: false }); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const r = await post(w.app, 'webhook', completed(w.s, id), SIG);
  assert.equal(r.status, 401); assert.equal(Object.keys(w.s.events).length, 0); assert.equal(w.s.invoices.i1.status, 'sent');
});
test('missing signature headers rejected', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  assert.equal((await post(w.app, 'webhook', completed(w.s, id), {})).status, 401);
});
test('verified capture webhook records exactly one payment and marks paid', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const ev = completed(w.s, id, { eid: 'E1' }); const r = await post(w.app, 'webhook', ev, SIG);
  assert.equal(r.status, 200); assert.equal(w.s.invoices.i1.status, 'paid'); assert.equal(w.s.payments.length, 1);
  assert.equal(w.s.events.E1.status, 'processed');
});
test('duplicate webhook delivery and replay under new event id create no second payment', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const ev = completed(w.s, id, { eid: 'E1' }); await post(w.app, 'webhook', ev, SIG);
  assert.equal((await post(w.app, 'webhook', ev, SIG)).body.result, 'duplicate_event');
  await post(w.app, 'webhook', { ...ev, id: 'E2' }, SIG);
  assert.equal(w.s.payments.length, 1);
});
test('amount mismatch at PayPal -> needs_review, invoice stays unpaid', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  await post(w.app, 'webhook', completed(w.s, id, { eid: 'E1', value: '1.00' }), SIG);
  assert.equal(w.s.events.E1.status, 'needs_review'); assert.equal(w.s.invoices.i1.status, 'sent'); assert.equal(w.s.payments.length, 0);
});
test('forged webhook body claiming a payment PayPal does not confirm -> needs_review', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const ev = { id: 'E9', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'FAKE', supplementary_data: { related_ids: { order_id: id } } } };
  await post(w.app, 'webhook', ev, SIG); assert.equal(w.s.invoices.i1.status, 'sent'); assert.equal(w.s.events.E9.status, 'needs_review');
});
test('unknown order or second payment on already-paid invoice is flagged, not recorded', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); await post(w.app, 'create-order', { token: TOKEN });
  const [a, b] = Object.keys(w.s.orders);
  await post(w.app, 'webhook', completed(w.s, a, { eid: 'E1' }), SIG);
  const ev2 = completed(w.s, b, { eid: 'E2' }); ev2.resource.id = 'CAP1'; w.s.paypalOrders[b].purchase_units[0].payments.captures[0].id = 'CAP1';
  ev2.resource.id = 'CAP2'; w.s.paypalOrders[b].purchase_units[0].payments.captures[0].id = 'CAP2';
  await post(w.app, 'webhook', ev2, SIG);
  assert.equal(w.s.payments.length, 1); assert.equal(w.s.events.E2.status, 'needs_review'); assert.match(w.s.events.E2.note, /ALREADY_PAID/);
  const ev3 = { id: 'E3', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'C', supplementary_data: { related_ids: { order_id: 'GHOST' } } } };
  await post(w.app, 'webhook', ev3, SIG); assert.equal(w.s.events.E3.status, 'needs_review');
});
test('approved webhook triggers idempotent server capture but does not mark paid', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  await post(w.app, 'webhook', { id: 'EA', event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id } }, SIG);
  assert.equal(w.s.captureCalls, 1); assert.equal(w.s.lastCaptureReqId, 'capture-' + id); assert.equal(w.s.invoices.i1.status, 'sent');
});
test('denied/refunded events never mark paid; refund flagged for admin review', async () => {
  const w = world(); await post(w.app, 'webhook', { id: 'D1', event_type: 'PAYMENT.CAPTURE.DENIED', resource: { id: 'c' } }, SIG);
  await post(w.app, 'webhook', { id: 'D2', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: 'c' } }, SIG);
  assert.equal(w.s.events.D1.status, 'ignored'); assert.equal(w.s.events.D2.status, 'needs_review'); assert.equal(w.s.invoices.i1.status, 'sent');
});
test('live mode is refused without explicit approval variable; sandbox needs full config', async () => {
  const live = world({ env: { PAYPAL_ENV: 'live' } });
  assert.equal((await post(live.app, 'create-order', { token: TOKEN })).body.error, 'LIVE_NOT_APPROVED');
  assert.equal((await post(live.app, 'webhook', {}, SIG)).status, 503); assert.equal(live.s.calls.length, 0);
  const unconf = world({ env: { PAYPAL_CLIENT_SECRET: '' } });
  assert.equal((await post(unconf.app, 'create-order', { token: TOKEN })).body.error, 'NOT_CONFIGURED');
  const ok = world({ env: { PAYPAL_ENV: 'live', PAYPAL_LIVE_CONFIRM: LIVE_CONFIRM } });
  await post(ok.app, 'create-order', { token: TOKEN }); assert.ok(ok.s.calls.some((c) => c.includes('api-m.paypal.com')));
});
test('status route exposes only number, amount, status; never secrets or client data', async () => {
  const w = world(); const r = await w.app.handle({ method: 'GET', route: 'status', query: { t: TOKEN } });
  assert.deepEqual(Object.keys(r.body).sort(), ['amount', 'currency', 'invoice_number', 'kind', 'status']);
  assert.ok(!JSON.stringify(r.body).includes('sec'));
});
test('no secrets in any response', async () => {
  const w = world(); const all = [await post(w.app, 'create-order', { token: TOKEN }), await post(w.app, 'create-order', { token: 'x' }), await post(w.app, 'webhook', 'not json')];
  assert.ok(!JSON.stringify(all).match(/"sec"|"tok"|Basic |access_token/));
});

test('event that failed internally is reprocessed on PayPal redelivery (no lost payment, still one payment)', async () => {
  const w = world(); await post(w.app, 'create-order', { token: TOKEN }); const id = Object.keys(w.s.orders)[0];
  const ev = completed(w.s, id, { eid: 'E1' }); const real = w.s.invoices; let boom = true;
  const orig = w.s.invoices.i1; Object.defineProperty(w.s.invoices, 'i1', { get() { if (boom) { boom = false; throw new Error('db down'); } return orig; } });
  const r1 = await post(w.app, 'webhook', ev, SIG); assert.equal(r1.status, 500); assert.equal(w.s.events.E1.status, 'failed');
  const r2 = await post(w.app, 'webhook', ev, SIG); assert.equal(r2.status, 200);
  assert.equal(w.s.payments.length, 1); assert.equal(orig.status, 'paid');
  assert.equal((await post(w.app, 'webhook', ev, SIG)).body.result, 'duplicate_event');
});
