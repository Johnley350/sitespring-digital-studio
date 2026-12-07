// Offline tests for the email sender logic. A fake HTTP client stands in for the providers: these prove OUR request shape and
// bookkeeping, NOT that a provider accepts the mail (that needs a real account and a live test, see docs/booking/NOTIFICATIONS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { runBatch, resendSender, brevoSender, senderFromEnv } from '../supabase/functions/bk-send-notifications/core.mjs';

const row = (id, over = {}) => ({ id, to_email: `c${id}@example.test`, subject: 'Subject ' + id, body: 'Body ' + id, ...over });
function world(rows, { used = 0, failOn = [] } = {}) {
  const w = { rows, marks: [], sent: [], used, claims: [] };
  w.claim = async (n) => { w.claims.push(n); return w.rows.slice(0, n); };
  w.peeks = []; w.peek = async (n) => { w.peeks.push(n); return w.rows.slice(0, n); };
  w.mark = async (id, ok, err) => { w.marks.push({ id, ok, err }); };
  w.send = async (m) => { if (failOn.includes(m.to)) throw new Error('provider 500'); w.sent.push(m); };
  w.sentLast24h = async () => w.used;
  return w;
}
test('sends each queued message once and marks it sent', async () => {
  const w = world([row(1), row(2)]); const r = await runBatch(w);
  assert.deepEqual([r.claimed, r.sent, r.failed], [2, 2, 0]); assert.deepEqual(w.marks.map((m) => [m.id, m.ok]), [[1, true], [2, true]]);
  assert.deepEqual(w.sent[0], { to: 'c1@example.test', subject: 'Subject 1', text: 'Body 1' });
});
test('one failure is recorded and does not stop the rest', async () => {
  const w = world([row(1), row(2), row(3)], { failOn: ['c2@example.test'] }); const r = await runBatch(w);
  assert.deepEqual([r.sent, r.failed], [2, 1]); assert.equal(w.marks[1].ok, false); assert.equal(w.marks[1].err, 'provider 500');
});
test('daily cap: stops when the free-plan allowance is used and claims no more than the room left', async () => {
  const w = world([row(1), row(2), row(3)], { used: 88 }); const r = await runBatch({ ...w, dailyCap: 90 });
  assert.equal(w.claims[0], 2); assert.equal(r.sent, 2);
  const w2 = world([row(1)], { used: 90 }); const r2 = await runBatch({ ...w2, dailyCap: 90 });
  assert.equal(r2.capped, true); assert.equal(w2.sent.length, 0); assert.equal(w2.claims.length, 0);
});
test('dry run sends nothing and marks nothing', async () => {
  const w = world([row(1), row(2)]); const r = await runBatch({ ...w, dryRun: true });
  assert.equal(w.sent.length, 0); assert.equal(w.marks.length, 0); assert.equal(r.dryRun, true);
  assert.equal(w.claims.length, 0, 'a dry run must not claim (claiming uses up send attempts)'); assert.equal(w.peeks.length, 1);
});
test('bad recipient or header-injection subject is refused, never sent', async () => {
  const w = world([row(1, { to_email: 'a@b.test, evil@x.test' }), row(2, { to_email: 'x@y.test', subject: 'Hi\r\nBcc: evil@x.test' }), row(3, { to_email: 'not-an-email' }), row(4)]);
  const r = await runBatch(w); assert.equal(r.failed, 3); assert.equal(r.sent, 1); assert.deepEqual(w.sent.map((m) => m.to), ['c4@example.test']);
});
test('resend request shape', async () => {
  const calls = []; const send = resendSender({ apiKey: 'KEY', from: 'Salon <hi@salon.test>', fetchFn: async (u, o) => { calls.push([u, o]); return { ok: true }; } });
  await send({ to: 'a@b.test', subject: 'S', text: 'T' });
  assert.equal(calls[0][0], 'https://api.resend.com/emails'); assert.equal(calls[0][1].headers.Authorization, 'Bearer KEY');
  assert.deepEqual(JSON.parse(calls[0][1].body), { from: 'Salon <hi@salon.test>', to: ['a@b.test'], subject: 'S', text: 'T' });
});
test('brevo request shape', async () => {
  const calls = []; const send = brevoSender({ apiKey: 'KEY', fromEmail: 'hi@salon.test', fromName: 'Salon', fetchFn: async (u, o) => { calls.push([u, o]); return { ok: true }; } });
  await send({ to: 'a@b.test', subject: 'S', text: 'T' });
  assert.equal(calls[0][0], 'https://api.brevo.com/v3/smtp/email'); assert.equal(calls[0][1].headers['api-key'], 'KEY');
  assert.deepEqual(JSON.parse(calls[0][1].body), { sender: { email: 'hi@salon.test', name: 'Salon' }, to: [{ email: 'a@b.test' }], subject: 'S', textContent: 'T' });
});
test('provider HTTP error becomes a recorded failure; the API key is never in the stored error', async () => {
  const send = resendSender({ apiKey: 'SECRET-KEY', from: 'x@y.test', fetchFn: async () => ({ ok: false, status: 401 }) });
  const w = world([row(1)]); w.send = send; await runBatch(w);
  assert.equal(w.marks[0].ok, false); assert.equal(w.marks[0].err, 'resend 401'); assert.ok(!JSON.stringify(w.marks).includes('SECRET-KEY'));
});
test('no provider configured: refuses (nothing can be sent by accident)', () => {
  assert.throws(() => senderFromEnv({}), /NOT_CONFIGURED/); assert.throws(() => senderFromEnv({ BK_EMAIL_PROVIDER: 'resend' }), /NOT_CONFIGURED/);
  assert.throws(() => senderFromEnv({ BK_EMAIL_PROVIDER: 'smtp', BK_EMAIL_API_KEY: 'k', BK_EMAIL_FROM: 'a@b.test' }), /NOT_CONFIGURED/);
  assert.equal(typeof senderFromEnv({ BK_EMAIL_PROVIDER: 'Brevo', BK_EMAIL_API_KEY: 'k', BK_EMAIL_FROM: 'a@b.test' }), 'function');
});
test('dry run refuses to run without a read-only peek', async () => {
  const w = world([row(1)]); delete w.peek;
  await assert.rejects(() => runBatch({ ...w, dryRun: true }), /peek/);
  assert.equal(w.claims.length, 0);
});
