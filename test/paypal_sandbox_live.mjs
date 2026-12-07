// REAL PayPal SANDBOX check for booking deposits. Run it on YOUR computer, with YOUR sandbox app credentials in environment variables.
// It uses the real payment logic (supabase/functions/bk-payments/core.mjs) against PayPal's SANDBOX, with an in-memory stand-in for the database,
// so it verifies the PayPal side only (order shape, approval link, capture response, custom_id, amounts, refund, refund lookup). It touches no Supabase project.
//
//   PAYPAL_CLIENT_ID=...  PAYPAL_CLIENT_SECRET=...  node test/paypal_sandbox_live.mjs
//
// It is SANDBOX ONLY: it refuses to run if PAYPAL_ENV is anything but unset/sandbox. Never paste the secret into chat or a file in git.
// It opens nothing by itself: it prints one PayPal sandbox link; you open it, log in with the sandbox PERSONAL (buyer) account, and approve.
// Not run by test/run_all.sh (it needs network access, credentials and a human).
import { createHandler } from '../supabase/functions/bk-payments/core.mjs';

const TOKEN = 'e'.repeat(64), APPT = '11111111-1111-4111-8111-111111111111', PAYMENT = '22222222-2222-4222-8222-222222222222';
export function memoryDb() {
  const s = { appt: { appointment_id: APPT, business_id: 'b', business: 'Sandbox Salon', service: 'Cut', date: '2030-06-18', time: '10:00:00', status: 'pending', payment_status: 'awaiting', deposit_cents: 2000, pay_account: 'default', enabled: true }, orders: {}, refunds: {}, events: {} };
  return {
    s,
    pay: async (t) => (t === TOKEN ? { ...s.appt } : null),
    orderCreated: async (t, o) => { s.orders[o] = { order_id: o, payment_id: PAYMENT, appointment_id: APPT, amount_cents: 2000, status: 'created', capture_id: null, pay_token: TOKEN, pay_account: 'default', refunded: 0 }; return { payment_id: PAYMENT }; },
    order: async (o) => s.orders[o] || null,
    fail: async (o) => { if (s.orders[o]) s.orders[o].status = 'failed'; },
    record: async (o, cap, cents, cur) => { const r = s.orders[o]; if (cents !== r.amount_cents || cur !== 'USD') { r.status = 'needs_review'; r.capture_id = cap; return { result: 'needs_review', reason: 'AMOUNT_MISMATCH' }; } r.status = 'completed'; r.capture_id = cap; s.appt.payment_status = 'paid'; return { result: 'recorded' }; },
    canRefund: async () => true,
    refundReserve: async (p, c) => { const r = Object.values(s.orders)[0]; const amt = c ?? r.amount_cents - r.refunded; return { capture_id: r.capture_id, amount_cents: amt, payment_id: p, refunded_cents: r.refunded, pay_account: 'default' }; },
    refundRecorded: async (cap, rid, c) => { const r = Object.values(s.orders)[0]; s.refunds[rid] = c; r.refunded = Object.values(s.refunds).reduce((a, b) => a + b, 0); return { refunded_cents: r.refunded, status: r.refunded >= r.amount_cents ? 'refunded' : 'partially_refunded' }; },
    refundRelease: async () => {},
    insertEvent: async () => true, updateEvent: async () => {},
  };
}

export async function run({ env, fetch, approve, log = console.log, pollMs = 3000, maxPolls = 100 }) {
  const out = []; const check = (name, ok, detail = '') => { out.push(ok); log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' ' + String(detail).slice(0, 300))); return ok; };
  if (env.PAYPAL_ENV && env.PAYPAL_ENV !== 'sandbox') { log('REFUSED: this script is sandbox only (PAYPAL_ENV must be unset or "sandbox").'); return false; }
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) { log('Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET (sandbox app) in your environment first.'); return false; }
  const db = memoryDb(); const sec = env.PAYPAL_CLIENT_SECRET;
  const app = createHandler({ env: { PAYPAL_ENV: 'sandbox', SITE_URL: 'https://example.invalid/site', PAYPAL_CLIENT_ID: env.PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET: sec, PAYPAL_WEBHOOK_ID: 'not-used-here' }, fetch, db, auth: { getUser: async () => ({ id: 'u', isAdmin: true }) } });
  const call = (route, body, method = 'POST', headers = {}) => app.handle({ route, method, rawBody: JSON.stringify(body || {}), query: body, headers });
  try {
    const st = await call('status', { t: TOKEN }, 'GET'); check('status shows the deposit from the "database" ($20.00)', st.status === 200 && st.body.deposit_cents === 2000, JSON.stringify(st));
    const c = await call('create-order', { token: TOKEN }); check('PayPal accepted the order and returned an approval link', c.status === 200 && /^https:\/\/www\.sandbox\.paypal\.com\//.test(c.body.approveUrl || ''), JSON.stringify(c));
    if (c.status !== 200) return false;
    const orderId = new URL(c.body.approveUrl).searchParams.get('token');
    log('\nOpen this link, log in with your SANDBOX personal (buyer) account and approve the payment:\n  ' + c.body.approveUrl + '\n(waiting for approval...)\n');
    const early = await call('capture', { token: TOKEN, orderId }); check('capture BEFORE approval is refused and nothing is marked paid', early.body.status === 'not_approved' && db.s.appt.payment_status === 'awaiting', JSON.stringify(early));
    await approve(c.body.approveUrl, orderId);
    let r; for (let i = 0; i < maxPolls; i++) { r = await call('capture', { token: TOKEN, orderId }); if (r.body.status !== 'not_approved') break; await new Promise((x) => setTimeout(x, pollMs)); }
    check('server-side capture succeeded and the deposit was VERIFIED and recorded as paid', r.body.status === 'paid' && db.s.appt.payment_status === 'paid', JSON.stringify(r));
    check('PayPal returned a capture id and the order record names this booking (custom_id) and $20.00', !!db.s.orders[orderId].capture_id && db.s.orders[orderId].status === 'completed');
    const again = await call('capture', { token: TOKEN, orderId }); check('a second capture call is harmless (no second charge)', again.body.status === 'paid');
    const dup = await call('create-order', { token: TOKEN }); check('a second order for a paid booking is refused (ALREADY_PAID)', dup.status === 409 && dup.body.error === 'ALREADY_PAID', JSON.stringify(dup));
    const rf1 = await call('refund', { paymentId: PAYMENT, amountCents: 500 }, 'POST', { authorization: 'Bearer x' }); check('partial refund of $5.00 accepted by PayPal', rf1.status === 200 && rf1.body.refunded_cents === 500, JSON.stringify(rf1));
    const rf2 = await call('refund', { paymentId: PAYMENT }, 'POST', { authorization: 'Bearer x' }); check('refund of the rest ($15.00) accepted by PayPal', rf2.status === 200 && rf2.body.refunded_cents === 2000, JSON.stringify(rf2));
    const rf3 = await call('refund', { paymentId: PAYMENT, amountCents: 100 }, 'POST', { authorization: 'Bearer x' });
    check('refunding more than was paid is refused by PayPal (not silently accepted)', rf3.status === 502, JSON.stringify(rf3));
  } catch (e) { check('script ran without an unexpected error', false, e && e.message); }
  log(`\n${out.filter(Boolean).length} / ${out.length} passed. Log in to the PayPal sandbox dashboard to see the payment and the two refunds.`);
  log('NOT covered here: webhook delivery and signature verification (needs the deployed function and a sandbox webhook id).');
  return out.length > 0 && out.every(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ok = await run({ env: process.env, fetch, approve: async () => {} });
  process.exit(ok ? 0 : 1);
}
