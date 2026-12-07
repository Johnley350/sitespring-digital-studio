// SiteSpring BOOKING deposits with PayPal: core logic (dependency-injected so it can be tested offline against a fake PayPal).
// Secrets arrive only through `env` (server side). Nothing here is ever sent to the browser.
//
// RULES
//  1. The amount charged ALWAYS comes from the database (the service deposit), never from the browser.
//  2. A booking is marked paid ONLY by the server, from a PayPal response/event the server itself verified with PayPal:
//     the capture this function requested, or a signature-verified webhook that is cross-checked against PayPal's own order record.
//     A browser "return" page only asks the server to capture; it can never mark anything paid.
//  3. Every payment goes through public.bk_pay_record(): row-locked, idempotent per PayPal capture id, one completed payment per booking.
//     Wrong amount / second payment / cancelled booking => stored as needs_review (the money was taken); never silently dropped, never auto-refunded.
//  4. Refunds are allowed only to the business owner (or the Founder) with a verified login, reserve the amount first (no double refund),
//     and send PayPal an idempotency key so a double click or retry cannot refund twice.
export const LIVE_CONFIRM = 'YES_I_APPROVE_LIVE_PAYMENTS';

const J = (status, body) => ({ status, body });
const TOKEN_RE = /^[0-9a-f]{64}$/;
const ORDER_RE = /^[A-Za-z0-9_-]{5,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCOUNT_RE = /^[a-z0-9]{1,24}$/;
const PAYABLE = ['pending', 'approved', 'rescheduled'];
const cents = (v) => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) && Number(v).toFixed(2) === (n / 100).toFixed(2) ? n : NaN; };
const money = (c) => (c / 100).toFixed(2);

export function createHandler({ env, fetch, db, auth, rand = () => crypto.randomUUID() }) {
  const live = env.PAYPAL_ENV === 'live';
  const base = live ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const siteUrl = (env.SITE_URL || '').replace(/\/$/, '');

  // Credentials for one PayPal account. 'default' uses PAYPAL_CLIENT_ID ...; account 'salon1' uses PAYPAL_CLIENT_ID__SALON1 ...
  function creds(account) {
    const a = account || 'default';
    if (!ACCOUNT_RE.test(a)) return null;
    const sfx = a === 'default' ? '' : '__' + a.toUpperCase();
    const c = { id: env['PAYPAL_CLIENT_ID' + sfx], secret: env['PAYPAL_CLIENT_SECRET' + sfx], webhookId: env['PAYPAL_WEBHOOK_ID' + sfx] };
    return c.id && c.secret && c.webhookId ? c : null;
  }
  function configProblem(account) {
    if (!siteUrl || (env.PAYPAL_ENV !== 'sandbox' && env.PAYPAL_ENV !== 'live')) return 'NOT_CONFIGURED';
    if (!creds(account)) return 'NOT_CONFIGURED';
    if (live && env.PAYPAL_LIVE_CONFIRM !== LIVE_CONFIRM) return 'LIVE_NOT_APPROVED';
    return null;
  }

  async function pp(path, { method = 'POST', headers = {}, body } = {}) {
    const r = await fetch(base + path, { method, headers: { ...headers }, body });
    let data = null; try { data = await r.json(); } catch { /* empty body */ }
    return { ok: r.ok, status: r.status, data };
  }
  async function accessToken(account) {
    const c = creds(account);
    const r = await pp('/v1/oauth2/token', { headers: { Authorization: 'Basic ' + btoa(c.id + ':' + c.secret), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    if (!r.ok || !r.data?.access_token) throw new Error('PAYPAL_AUTH_FAILED');
    return r.data.access_token;
  }
  const bearer = (t, extra = {}) => ({ Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...extra });

  async function verifySignature(account, headers, event) {
    const h = (k) => headers[k] || headers[k.toLowerCase()];
    const need = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (need.some((k) => !h(k))) return false;
    const t = await accessToken(account);
    const r = await pp('/v1/notifications/verify-webhook-signature', {
      headers: bearer(t),
      body: JSON.stringify({
        auth_algo: h('paypal-auth-algo'), cert_url: h('paypal-cert-url'), transmission_id: h('paypal-transmission-id'),
        transmission_sig: h('paypal-transmission-sig'), transmission_time: h('paypal-transmission-time'),
        webhook_id: creds(account).webhookId, webhook_event: event,
      }),
    });
    return r.ok && r.data?.verification_status === 'SUCCESS';
  }

  // Check a PayPal order (as returned by PayPal itself) against what we expect, then record it.
  // Returns {status:'paid'|'pending'|'needs_review'|'not_approved'|'failed', ...}
  async function settle(order, pp_order) {
    const pu = pp_order?.purchase_units?.[0];
    const cap = (pu?.payments?.captures || [])[0];
    if (!cap) return { status: 'not_approved' };
    if (cap.status === 'PENDING') return { status: 'pending' };
    if (cap.status !== 'COMPLETED') { await db.fail(order.order_id, 'capture ' + String(cap.status).slice(0, 40)); return { status: 'failed' }; }
    const cid = pu?.custom_id ?? cap.custom_id;
    const c = cents(cap.amount?.value);
    const ok = pp_order.status === 'COMPLETED' && cid === order.appointment_id && cap.amount?.currency_code === 'USD' && Number.isFinite(c) && ORDER_RE.test(cap.id || '');
    if (!ok) return { status: 'needs_review', reason: 'PAYPAL_CROSSCHECK_FAILED', capture_id: cap.id || null };
    const res = await db.record(order.order_id, cap.id, c, 'USD');
    return { status: res.result === 'needs_review' ? 'needs_review' : 'paid', reason: res.reason, result: res.result };
  }

  async function captureAndSettle(order, account) {
    const t = await accessToken(account);
    const r = await pp(`/v2/checkout/orders/${encodeURIComponent(order.order_id)}/capture`, { headers: bearer(t), body: '{}' });   // no request id on purpose: an order can be captured only once, and a replayed earlier refusal (not approved yet) must never block a later capture
    const issue = r.data?.details?.[0]?.issue;
    if (r.ok) return settle(order, r.data);
    if (issue === 'ORDER_ALREADY_CAPTURED') {      // webhook and return page raced: read the order PayPal holds
      const g = await pp(`/v2/checkout/orders/${encodeURIComponent(order.order_id)}`, { method: 'GET', headers: bearer(t) });
      return g.ok ? settle(order, g.data) : { status: 'pending' };
    }
    if (issue === 'ORDER_NOT_APPROVED' || r.data?.name === 'UNPROCESSABLE_ENTITY') return { status: 'not_approved' };
    if (r.status >= 500) throw new Error('PAYPAL_UNAVAILABLE');
    await db.fail(order.order_id, 'capture refused ' + String(issue || r.status).slice(0, 60));
    return { status: 'failed' };
  }

  // ---------------- public routes ----------------
  async function status(token) {
    if (!TOKEN_RE.test(token || '')) return J(400, { error: 'BAD_REQUEST' });
    const i = await db.pay(token);
    if (!i) return J(404, { error: 'NOT_FOUND' });
    // The customer holding the private link sees only what they entered or chose: no other customer's data.
    return J(200, { business: i.business, service: i.service, date: i.date, time: i.time, booking_status: i.status, payment_status: i.payment_status, deposit_cents: i.deposit_cents, currency: 'USD' });
  }

  async function createOrder(token) {
    if (!TOKEN_RE.test(token || '')) return J(400, { error: 'BAD_REQUEST' });
    const i = await db.pay(token);
    if (!i) return J(404, { error: 'NOT_FOUND' });
    const problem = configProblem(i.pay_account); if (problem) return J(503, { error: problem });
    if (['paid', 'partially_refunded', 'refunded'].includes(i.payment_status)) return J(409, { error: 'ALREADY_PAID' });
    if (!i.enabled || i.payment_status !== 'awaiting' || !PAYABLE.includes(i.status) || !(i.deposit_cents > 0)) return J(409, { error: 'NOT_PAYABLE' });
    const t = await accessToken(i.pay_account);
    const r = await pp('/v2/checkout/orders', {
      headers: bearer(t, { 'PayPal-Request-Id': 'bk-order-' + rand() }),
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          custom_id: i.appointment_id, description: ('Booking deposit - ' + String(i.business)).replace(/[^\x20-\x7E]/g, '').slice(0, 120),
          amount: { currency_code: 'USD', value: money(i.deposit_cents) },
        }],
        payment_source: { paypal: { experience_context: {
          brand_name: String(i.business).replace(/[^\x20-\x7E]/g, '').slice(0, 100) || 'Booking', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING',
          return_url: `${siteUrl}/book-pay.html?t=${token}&return=1`, cancel_url: `${siteUrl}/book-pay.html?t=${token}&cancel=1`,
        } } },
      }),
    });
    const link = (r.data?.links || []).find((l) => ['payer-action', 'approve'].includes(l.rel));
    if (!r.ok || !r.data?.id || !link) return J(502, { error: 'PAYPAL_ERROR' });
    try { await db.orderCreated(token, r.data.id); }
    catch (e) { const m = String(e.message || ''); const code = ['NOT_PAYABLE', 'TOO_MANY_ORDERS', 'NOT_FOUND'].find((c) => m.includes(c)); if (code) return J(409, { error: code === 'NOT_FOUND' ? 'NOT_PAYABLE' : code }); throw e; }
    return J(200, { approveUrl: link.href });
  }

  // The customer came back from PayPal. The server captures (idempotent) and verifies; the browser's word is never used.
  async function returnCapture(token, orderId) {
    if (!TOKEN_RE.test(token || '') || !ORDER_RE.test(orderId || '')) return J(400, { error: 'BAD_REQUEST' });
    const order = await db.order(orderId);
    if (!order || order.pay_token !== token) return J(404, { error: 'NOT_FOUND' });
    const problem = configProblem(order.pay_account); if (problem) return J(503, { error: problem });
    if (order.status !== 'created') return J(200, { status: order.status === 'completed' ? 'paid' : order.status });
    const r = await captureAndSettle(order, order.pay_account);
    return J(200, { status: r.status });
  }

  // ---------------- webhook ----------------
  async function webhook(account, headers, rawBody) {
    let event; try { event = JSON.parse(rawBody); } catch { return J(400, { error: 'BAD_JSON' }); }
    if (!event?.id || !event?.event_type) return J(400, { error: 'BAD_EVENT' });
    let ok = false;
    try { ok = await verifySignature(account, headers, event); } catch { return J(500, { error: 'VERIFY_UNAVAILABLE' }); }   // PayPal retries
    if (!ok) return J(401, { error: 'BAD_SIGNATURE' });                                                                     // nothing is stored or processed
    const r = event.resource || {};
    const fresh = await db.insertEvent({ event_id: event.id, event_type: String(event.event_type).slice(0, 80), resource_id: r.id || null });
    if (!fresh) return J(200, { result: 'duplicate_event' });
    const done = async (st, note) => { await db.updateEvent(event.id, { status: st, note }); return J(200, { result: st }); };
    try {
      const orderId = r.supplementary_data?.related_ids?.order_id;
      if (event.event_type === 'CHECKOUT.ORDER.APPROVED') {
        const order = await db.order(r.id);
        if (!order) return done('ignored', 'unknown order');
        if (order.status !== 'created') return done('processed', 'already ' + order.status);
        const s = await captureAndSettle(order, order.pay_account);
        return done(s.status === 'needs_review' ? 'needs_review' : 'processed', 'capture: ' + s.status + (s.reason ? ' ' + s.reason : ''));
      }
      if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
        const order = orderId && await db.order(orderId);
        if (!order) return done('needs_review', 'capture for unknown order');
        const t = await accessToken(order.pay_account);
        const g = await pp(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { method: 'GET', headers: bearer(t) });    // never trust the webhook body alone
        if (!g.ok) throw new Error('PAYPAL_UNAVAILABLE');
        const s = await settle(order, g.data);
        return done(s.status === 'needs_review' ? 'needs_review' : 'processed', 'capture: ' + s.status + (s.reason ? ' ' + s.reason : ''));
      }
      if (event.event_type === 'PAYMENT.CAPTURE.DENIED') {
        if (orderId) await db.fail(orderId, 'capture denied');
        return done('ignored', 'denied - booking stays unpaid');
      }
      if (event.event_type === 'PAYMENT.CAPTURE.PENDING') return done('ignored', 'pending - booking stays unpaid until completed');
      if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED') {
        // A refund made at PayPal (dashboard or our own refund call). Counted once per refund id.
        const up = (r.links || []).find((l) => l.rel === 'up')?.href || '';
        const capId = decodeURIComponent(up.split('/').filter(Boolean).pop() || '');
        const t = await accessToken(account);
        const g = await pp(`/v2/payments/refunds/${encodeURIComponent(r.id || '')}`, { method: 'GET', headers: bearer(t) });
        const c = cents(g.data?.amount?.value);
        if (!g.ok || !['COMPLETED', 'PENDING'].includes(g.data?.status) || !Number.isFinite(c) || !ORDER_RE.test(capId)) return done('needs_review', 'refund could not be cross-checked');
        try { await db.refundRecorded(capId, r.id, c); } catch (e) { if (String(e.message).includes('UNKNOWN_CAPTURE')) return done('needs_review', 'refund of an unknown capture'); throw e; }
        return done('processed', 'refund recorded');
      }
      if (event.event_type === 'PAYMENT.CAPTURE.REVERSED') return done('needs_review', 'chargeback/reversal at PayPal - handle in the PayPal dashboard');
      return done('ignored', 'event type not handled');
    } catch {
      await db.updateEvent(event.id, { status: 'failed', note: 'internal error' });
      return J(500, { error: 'INTERNAL' });          // PayPal will redeliver; the failed event is processed again
    }
  }

  // ---------------- refund (owner or Founder, verified login) ----------------
  async function refund(headers, body) {
    const jwt = String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '');
    if (!jwt) return J(401, { error: 'UNAUTHENTICATED' });
    const user = await auth.getUser(jwt);
    if (!user?.id) return J(401, { error: 'UNAUTHENTICATED' });
    const pid = body?.paymentId;
    if (!UUID_RE.test(pid || '')) return J(400, { error: 'BAD_REQUEST' });
    let amt = body?.amountCents;
    if (amt !== undefined && amt !== null && !(Number.isInteger(amt) && amt > 0 && amt <= 100000)) return J(400, { error: 'BAD_REQUEST' });
    if (amt === undefined) amt = null;
    if (!(await db.canRefund(user.id, !!user.isAdmin, pid))) return J(403, { error: 'FORBIDDEN' });   // same answer for "not yours" and "does not exist"
    let rs;
    try { rs = await db.refundReserve(pid, amt); }
    catch (e) { const m = String(e.message || ''); const code = ['REFUND_EXCEEDS', 'NOT_REFUNDABLE'].find((c) => m.includes(c)); if (code) return J(409, { error: code }); throw e; }
    const problem = configProblem(rs.pay_account);
    if (problem) { await db.refundRelease(pid, rs.amount_cents); return J(503, { error: problem }); }
    let r;
    try {
      const t = await accessToken(rs.pay_account);
      r = await pp(`/v2/payments/captures/${encodeURIComponent(rs.capture_id)}/refund`, {
        headers: bearer(t, { 'PayPal-Request-Id': `bk-refund-${pid}-${rs.refunded_cents}-${rs.amount_cents}` }),   // same click retried = same refund
        body: JSON.stringify({ amount: { currency_code: 'USD', value: money(rs.amount_cents) } }),
      });
    } catch { await db.refundRelease(pid, rs.amount_cents); return J(502, { error: 'PAYPAL_ERROR' }); }
    if (r.ok && ['COMPLETED', 'PENDING'].includes(r.data?.status) && ORDER_RE.test(r.data?.id || '')) {
      const out = await db.refundRecorded(rs.capture_id, r.data.id, rs.amount_cents);
      await db.refundRelease(pid, rs.amount_cents);
      return J(200, { refunded_cents: out.refunded_cents, status: out.status });
    }
    await db.refundRelease(pid, rs.amount_cents);
    const issue = r.data?.details?.[0]?.issue;
    return J(502, { error: issue === 'CAPTURE_FULLY_REFUNDED' ? 'ALREADY_REFUNDED_AT_PAYPAL' : 'PAYPAL_REFUSED' });
  }

  async function handle({ method, route, account, query = {}, headers = {}, rawBody = '' }) {
    if (route === 'webhook' && method === 'POST') {
      const a = account || 'default'; const p = configProblem(a); if (p) return J(503, { error: p });
      return webhook(a, headers, rawBody);
    }
    let body = {}; if (method === 'POST') { try { body = JSON.parse(rawBody || '{}'); } catch { return J(400, { error: 'BAD_JSON' }); } }
    try {
      if (route === 'status' && method === 'GET') return await status(query.t);
      if (route === 'create-order' && method === 'POST') return await createOrder(body.token);
      if (route === 'capture' && method === 'POST') return await returnCapture(body.token, body.orderId);
      if (route === 'refund' && method === 'POST') return await refund(headers, body);
    } catch { return J(502, { error: 'PAYPAL_ERROR' }); }
    return J(404, { error: 'NOT_FOUND' });
  }
  return { handle, configProblem };
}
