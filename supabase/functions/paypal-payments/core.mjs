// SiteSpring PayPal payments: core logic (no framework, dependency-injected so it can be tested offline).
// Secrets arrive only through `env` (server-side). Nothing here is ever sent to the browser.
// RULE: an invoice becomes paid ONLY from a signature-verified PAYMENT.CAPTURE.COMPLETED webhook
// that is cross-checked with PayPal and recorded via the service-role-only record_online_payment().
export const LIVE_CONFIRM = 'YES_I_APPROVE_LIVE_PAYMENTS';

const J = (status, body) => ({ status, body });
const TOKEN_RE = /^[0-9a-f]{64}$/;
const ORDER_RE = /^[A-Za-z0-9_-]{5,64}$/;

export function createHandler({ env, fetch, db, rand = () => crypto.randomUUID() }) {
  const live = env.PAYPAL_ENV === 'live';
  const base = live ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const siteUrl = (env.SITE_URL || '').replace(/\/$/, '');

  function configProblem() {
    if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET || !env.PAYPAL_WEBHOOK_ID || !siteUrl) return 'NOT_CONFIGURED';
    if (env.PAYPAL_ENV !== 'sandbox' && env.PAYPAL_ENV !== 'live') return 'NOT_CONFIGURED';
    if (live && env.PAYPAL_LIVE_CONFIRM !== LIVE_CONFIRM) return 'LIVE_NOT_APPROVED';
    return null;
  }

  async function pp(path, { method = 'POST', headers = {}, body, auth } = {}) {
    const r = await fetch(base + path, { method, headers: { ...headers }, body });
    let data = null; try { data = await r.json(); } catch { /* empty body */ }
    return { ok: r.ok, status: r.status, data };
  }
  async function accessToken() {
    const basic = btoa(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_CLIENT_SECRET);
    const r = await pp('/v1/oauth2/token', { headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    if (!r.ok || !r.data?.access_token) throw new Error('PAYPAL_AUTH_FAILED');
    return r.data.access_token;
  }
  const bearer = (t, extra = {}) => ({ Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', ...extra });

  async function verifySignature(headers, event) {
    const h = (k) => headers[k] || headers[k.toLowerCase()];
    const need = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (need.some((k) => !h(k))) return false;
    const t = await accessToken();
    const r = await pp('/v1/notifications/verify-webhook-signature', {
      headers: bearer(t),
      body: JSON.stringify({
        auth_algo: h('paypal-auth-algo'), cert_url: h('paypal-cert-url'),
        transmission_id: h('paypal-transmission-id'), transmission_sig: h('paypal-transmission-sig'),
        transmission_time: h('paypal-transmission-time'), webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: event,
      }),
    });
    return r.ok && r.data?.verification_status === 'SUCCESS';
  }

  async function capture(orderId) {
    const t = await accessToken();
    return pp(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { headers: bearer(t, { 'PayPal-Request-Id': 'capture-' + orderId }), body: '{}' });
  }

  // ---- public routes -------------------------------------------------------
  async function createOrder(token) {
    if (!TOKEN_RE.test(token || '')) return J(400, { error: 'BAD_REQUEST' });
    const inv = await db.getInvoiceByToken(token);
    if (!inv) return J(404, { error: 'NOT_FOUND' });
    if (inv.status === 'paid') return J(409, { error: 'ALREADY_PAID' });
    if (!['sent', 'overdue'].includes(inv.status)) return J(409, { error: 'NOT_PAYABLE' });
    const amount = Number(inv.amount);
    if (!(amount > 0)) return J(409, { error: 'NOT_PAYABLE' });
    const t = await accessToken();
    const r = await pp('/v2/checkout/orders', {
      headers: bearer(t, { 'PayPal-Request-Id': 'order-' + rand() }),
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: inv.invoice_number, custom_id: inv.id,
          description: 'SiteSpring Digital Studio invoice ' + inv.invoice_number,
          amount: { currency_code: 'USD', value: amount.toFixed(2) },
        }],
        payment_source: { paypal: { experience_context: {
          brand_name: 'SiteSpring Digital Studio', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING',
          return_url: `${siteUrl}/pay.html?t=${token}&return=1`, cancel_url: `${siteUrl}/pay.html?t=${token}&cancel=1`,
        } } },
      }),
    });
    const link = (r.data?.links || []).find((l) => ['payer-action', 'approve'].includes(l.rel));
    if (!r.ok || !r.data?.id || !link) return J(502, { error: 'PAYPAL_ERROR' });
    await db.insertOrder({ order_id: r.data.id, invoice_id: inv.id, amount: amount.toFixed(2), currency: 'USD', status: 'created' });
    return J(200, { approveUrl: link.href });
  }

  async function status(token) {
    if (!TOKEN_RE.test(token || '')) return J(400, { error: 'BAD_REQUEST' });
    const inv = await db.getInvoiceByToken(token);
    if (!inv) return J(404, { error: 'NOT_FOUND' });
    // Public data only: number, amount, status. Never client details.
    return J(200, { invoice_number: inv.invoice_number, amount: Number(inv.amount), status: inv.status, kind: inv.kind, currency: 'USD' });
  }

  // Called when the customer returns from PayPal. It only asks the server to capture; it NEVER marks anything paid.
  async function returnCapture(token, orderId) {
    if (!TOKEN_RE.test(token || '') || !ORDER_RE.test(orderId || '')) return J(400, { error: 'BAD_REQUEST' });
    const inv = await db.getInvoiceByToken(token);
    const order = inv && await db.getOrder(orderId);
    if (!inv || !order || order.invoice_id !== inv.id) return J(404, { error: 'NOT_FOUND' });
    if (['created', 'approved'].includes(order.status) && inv.status !== 'paid') await capture(orderId);
    return J(200, { status: 'processing' });
  }

  // ---- webhook ---------------------------------------------------------------
  async function webhook(headers, rawBody) {
    let event; try { event = JSON.parse(rawBody); } catch { return J(400, { error: 'BAD_JSON' }); }
    if (!event?.id || !event?.event_type) return J(400, { error: 'BAD_EVENT' });
    let ok = false;
    try { ok = await verifySignature(headers, event); } catch { return J(500, { error: 'VERIFY_UNAVAILABLE' }); } // PayPal retries
    if (!ok) return J(401, { error: 'BAD_SIGNATURE' });   // nothing is stored or processed

    const r = event.resource || {};
    const fresh = await db.insertEvent({ event_id: event.id, event_type: event.event_type, resource_id: r.id || null });
    if (!fresh) return J(200, { result: 'duplicate_event' });
    const done = async (st, note, extra = {}) => { await db.updateEvent(event.id, { status: st, note, ...extra }); return J(200, { result: st }); };

    try {
      if (event.event_type === 'CHECKOUT.ORDER.APPROVED') {
        const order = await db.getOrder(r.id);
        if (!order) return done('ignored', 'unknown order');
        await db.updateOrder(order.order_id, 'approved');
        const c = await capture(order.order_id);
        return done('processed', c.ok ? 'capture requested' : 'capture failed ' + c.status, { order_id: order.order_id, invoice_id: order.invoice_id });
      }
      if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
        const orderId = r.supplementary_data?.related_ids?.order_id;
        const order = orderId && await db.getOrder(orderId);
        if (!order) return done('needs_review', 'capture for unknown order');
        // Cross-check with PayPal itself (do not rely on webhook body alone).
        const t = await accessToken();
        const o = await pp(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { method: 'GET', headers: bearer(t) });
        const pu = o.data?.purchase_units?.[0];
        const cap = (pu?.payments?.captures || []).find((x) => x.id === r.id);
        const good = o.ok && o.data.status === 'COMPLETED' && pu?.custom_id === order.invoice_id && cap?.status === 'COMPLETED'
          && cap.amount?.currency_code === 'USD' && Number(cap.amount?.value) === Number(order.amount);
        const ids = { order_id: orderId, invoice_id: order.invoice_id };
        if (!good) { await db.updateOrder(orderId, 'needs_review'); return done('needs_review', 'PayPal cross-check failed', ids); }
        try {
          const res = await db.recordOnlinePayment({ invoice_id: order.invoice_id, order_id: orderId, capture_id: r.id, amount: cap.amount.value, currency: 'USD', event_id: event.id });
          return done('processed', res.result, ids);
        } catch (e) {
          const RULES = ['ALREADY_PAID', 'NOT_PAYABLE', 'AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'UNKNOWN_ORDER', 'INVOICE_NOT_FOUND'];
          const code = RULES.find((c) => String(e.message || '').includes(c));
          if (!code) throw e;   // transient/unknown error: outer handler marks the event failed and PayPal redelivers
          await db.updateOrder(orderId, 'needs_review');
          return done('needs_review', 'not recorded: ' + code, ids);
        }
      }
      if (['PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.PENDING'].includes(event.event_type)) {
        const orderId = r.supplementary_data?.related_ids?.order_id;
        if (orderId && event.event_type.endsWith('DENIED')) await db.updateOrder(orderId, 'failed');
        return done('ignored', event.event_type + ' - invoice stays unpaid');
      }
      if (['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'].includes(event.event_type)) {
        return done('needs_review', 'refund/reversal at PayPal - review and record the refund in Admin');
      }
      return done('ignored', 'event type not handled');
    } catch (e) {
      await db.updateEvent(event.id, { status: 'failed', note: 'internal error' });
      return J(500, { error: 'INTERNAL' });   // PayPal will redeliver; event row marked failed
    }
  }

  async function handle({ method, route, query = {}, headers = {}, rawBody = '' }) {
    if (route === 'webhook' && method === 'POST') {
      const p = configProblem(); if (p) return J(503, { error: p });
      return webhook(headers, rawBody);
    }
    const p = configProblem(); if (p) return J(503, { error: p });
    let body = {}; if (method === 'POST') { try { body = JSON.parse(rawBody || '{}'); } catch { return J(400, { error: 'BAD_JSON' }); } }
    try {
      if (route === 'create-order' && method === 'POST') return await createOrder(body.token);
      if (route === 'capture' && method === 'POST') return await returnCapture(body.token, body.orderId);
      if (route === 'status' && method === 'GET') return await status(query.t);
    } catch { return J(502, { error: 'PAYPAL_ERROR' }); }
    return J(404, { error: 'NOT_FOUND' });
  }
  return { handle, configProblem };
}
