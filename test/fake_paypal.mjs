// A FAKE PayPal REST API for offline tests. It imitates the documented behaviour of the PayPal Orders v2 / Payments v2 / Webhooks APIs
// closely enough to exercise our code paths: OAuth, order creation with PayPal-Request-Id idempotency, approval, capture
// (not approved yet, already captured), refunds (full, partial, exceeded, fully refunded), refund lookup, webhook signature verification.
// IT IS NOT PAYPAL. A passing test here does NOT prove that real PayPal accepts our requests: that needs the Sandbox
// (see docs/booking/PAYPAL_BOOKING_PAYMENTS.md and test/paypal_sandbox_live.mjs).
import { createHash } from 'node:crypto';

let n = Math.floor(Math.random() * 1e6);   // ids differ between fake instances (like the real PayPal), so tests sharing one database never collide
export function fakePayPal({ clientId = 'cid', secret = 'sec', webhookId = 'WH-1', base = 'https://api-m.sandbox.paypal.com' } = {}) {
  const orders = new Map(), caps = new Map(), refunds = new Map(), idem = new Map();
  const calls = []; const inject = {};   // inject.captureAmount, inject.fail = {capture: 500}
  const id = (p) => `${p}${String(++n).padStart(6, '0')}XYZ`;
  const sig = (transmissionId) => createHash('sha256').update(`${transmissionId}|${webhookId}|fake-secret`).digest('hex');
  const R = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const err = (status, name, issue) => R(status, { name, details: [{ issue }], message: name });
  const money = (c) => (c / 100).toFixed(2);

  async function fetchImpl(url, init = {}) {
    const u = new URL(url); const method = (init.method || 'GET').toUpperCase(); const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (u.origin !== base) throw new Error('fake PayPal: unexpected host ' + u.origin);
    const path = u.pathname; calls.push({ method, path, headers: h, body: init.body });
    if (path === '/v1/oauth2/token') {
      const want = 'Basic ' + btoa(clientId + ':' + secret);
      return h.authorization === want ? R(200, { access_token: 'AT-' + n, token_type: 'Bearer', expires_in: 32400 }) : R(401, { error: 'invalid_client' });
    }
    if (!/^Bearer AT-/.test(h.authorization || '')) return R(401, { name: 'AUTHENTICATION_FAILURE' });
    const body = init.body ? JSON.parse(init.body) : {};
    const replay = (key, make) => { if (key && idem.has(key)) return idem.get(key); const r = make(); if (key && r.ok) idem.set(key, r); return r; };   // only successful responses are replayed
    if (path === '/v2/checkout/orders' && method === 'POST') {
      const pu = body.purchase_units?.[0];
      if (body.intent !== 'CAPTURE' || !pu?.amount || pu.amount.currency_code !== 'USD' || !/^\d+\.\d{2}$/.test(pu.amount.value)) return err(422, 'UNPROCESSABLE_ENTITY', 'INVALID_REQUEST');
      return replay(h['paypal-request-id'], () => {
        const oid = id('ORD'); orders.set(oid, { id: oid, status: 'PAYER_ACTION_REQUIRED', purchase_units: [{ custom_id: pu.custom_id, description: pu.description, amount: pu.amount, payments: { captures: [] } }], experience: body.payment_source?.paypal?.experience_context });
        return R(201, { id: oid, status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'self', href: `${base}/v2/checkout/orders/${oid}` }, { rel: 'payer-action', href: `https://www.sandbox.paypal.com/checkoutnow?token=${oid}` }] });
      });
    }
    let m;
    if ((m = path.match(/^\/v2\/checkout\/orders\/([^/]+)$/)) && method === 'GET') {
      const o = orders.get(m[1]); return o ? R(200, view(o)) : err(404, 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID');
    }
    if ((m = path.match(/^\/v2\/checkout\/orders\/([^/]+)\/capture$/)) && method === 'POST') {
      const o = orders.get(m[1]); if (!o) return err(404, 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID');
      if (inject.fail?.capture) return R(inject.fail.capture, { name: 'INTERNAL_SERVER_ERROR' });
      return replay(h['paypal-request-id'], () => {
        if (o.purchase_units[0].payments.captures.length) return err(422, 'UNPROCESSABLE_ENTITY', 'ORDER_ALREADY_CAPTURED');
        if (o.status !== 'APPROVED') return err(422, 'UNPROCESSABLE_ENTITY', 'ORDER_NOT_APPROVED');
        const cid = id('CAP'); const pu = o.purchase_units[0];
        const amount = inject.captureAmount ? { currency_code: 'USD', value: inject.captureAmount } : pu.amount;
        if (inject.customId) pu.custom_id = inject.customId;
        const cap = { id: cid, status: 'COMPLETED', amount, custom_id: pu.custom_id, orderId: o.id, refunded: 0 };
        caps.set(cid, cap); pu.payments.captures.push(cap); o.status = 'COMPLETED';
        return R(201, view(o));
      });
    }
    if ((m = path.match(/^\/v2\/payments\/captures\/([^/]+)\/refund$/)) && method === 'POST') {
      const c = caps.get(m[1]); if (!c) return err(404, 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID');
      if (inject.fail?.refund) return R(inject.fail.refund, { name: 'INTERNAL_SERVER_ERROR' });
      return replay(h['paypal-request-id'], () => {
        const total = Math.round(Number(c.amount.value) * 100); const want = body.amount ? Math.round(Number(body.amount.value) * 100) : total - c.refunded;
        if (total - c.refunded <= 0) return err(422, 'UNPROCESSABLE_ENTITY', 'CAPTURE_FULLY_REFUNDED');
        if (want <= 0 || want > total - c.refunded) return err(422, 'UNPROCESSABLE_ENTITY', 'REFUND_AMOUNT_EXCEEDED');
        const rid = id('REF'); c.refunded += want; refunds.set(rid, { id: rid, status: 'COMPLETED', amount: { currency_code: 'USD', value: money(want) }, cap: c.id });
        return R(201, { id: rid, status: 'COMPLETED', amount: { currency_code: 'USD', value: money(want) } });
      });
    }
    if ((m = path.match(/^\/v2\/payments\/refunds\/([^/]+)$/)) && method === 'GET') {
      const r = refunds.get(m[1]); return r ? R(200, { id: r.id, status: r.status, amount: r.amount, links: [{ rel: 'up', href: `${base}/v2/payments/captures/${r.cap}` }] }) : err(404, 'RESOURCE_NOT_FOUND', 'INVALID_RESOURCE_ID');
    }
    if (path === '/v1/notifications/verify-webhook-signature' && method === 'POST') {
      const ok = body.webhook_id === webhookId && body.transmission_sig === sig(body.transmission_id) && !!body.webhook_event?.id;
      return R(200, { verification_status: ok ? 'SUCCESS' : 'FAILURE' });
    }
    return err(404, 'RESOURCE_NOT_FOUND', 'NO_SUCH_ENDPOINT');
  }
  function view(o) { const pu = o.purchase_units[0]; return { id: o.id, status: o.status, purchase_units: [{ custom_id: pu.custom_id, amount: pu.amount, payments: { captures: pu.payments.captures.map((c) => ({ id: c.id, status: c.status, amount: c.amount, custom_id: c.custom_id })) } }] }; }
  const headersFor = (eventId, valid = true) => ({ 'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/x', 'paypal-transmission-id': eventId, 'paypal-transmission-time': new Date().toISOString(), 'paypal-transmission-sig': valid ? sig(eventId) : 'bogus' });
  return {
    fetch: fetchImpl, calls, inject, orders, caps, refunds,
    approve: (oid) => { const o = orders.get(oid); o.status = 'APPROVED'; },
    // A PayPal-dashboard refund (the business owner refunds inside PayPal itself)
    dashboardRefund: (capId, cents) => { const c = caps.get(capId); const rid = id('REF'); c.refunded += cents; refunds.set(rid, { id: rid, status: 'COMPLETED', amount: { currency_code: 'USD', value: money(cents) }, cap: capId }); return rid; },
    event: (type, resource, eid) => { const e = { id: eid || id('WH-EVT-'), event_type: type, resource }; return { event: e, headers: headersFor(e.id), badHeaders: headersFor(e.id, false) }; },
    capturedEvent: (cap) => ({ id: cap.id, status: 'COMPLETED', amount: cap.amount, supplementary_data: { related_ids: { order_id: cap.orderId } } }),
    refundEvent: (rid) => { const r = refunds.get(rid); return { id: rid, status: 'COMPLETED', amount: r.amount, links: [{ rel: 'up', href: `${base}/v2/payments/captures/${r.cap}` }] }; },
    count: (method, re) => calls.filter((c) => c.method === method && re.test(c.path)).length,
  };
}
