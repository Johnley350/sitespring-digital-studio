// The real-sandbox script itself is tested here against the FAKE PayPal, so its logic is known good before it is pointed at the real sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from './paypal_sandbox_live.mjs';
import { fakePayPal } from './fake_paypal.mjs';

test('sandbox script: passes against the fake PayPal, with the "buyer" approving after the first capture attempt', async () => {
  const pay = fakePayPal({ clientId: 'cid', secret: 'S3CR3T-VALUE-9' }); const lines = [];
  const ok = await run({ env: { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'S3CR3T-VALUE-9' }, fetch: pay.fetch, approve: async (_u, id) => pay.approve(id), log: (l) => lines.push(l), pollMs: 1 });
  assert.equal(ok, true, lines.join('\n'));
  assert.ok(lines.some((l) => /^PASS partial refund/.test(l)) && !lines.some((l) => /^FAIL/.test(l)));
  assert.ok(!lines.join('\n').includes('S3CR3T-VALUE-9'), 'secret never printed');
});
test('sandbox script: refuses live mode and missing credentials, and sends nothing', async () => {
  const pay = fakePayPal(); const lines = [];
  assert.equal(await run({ env: { PAYPAL_ENV: 'live', PAYPAL_CLIENT_ID: 'a', PAYPAL_CLIENT_SECRET: 'b' }, fetch: pay.fetch, approve: async () => {}, log: (l) => lines.push(l) }), false);
  assert.equal(await run({ env: {}, fetch: pay.fetch, approve: async () => {}, log: (l) => lines.push(l) }), false);
  assert.equal(pay.calls.length, 0); assert.ok(lines.some((l) => /sandbox only/.test(l)));
});
test('sandbox script: fails loudly when PayPal rejects the credentials', async () => {
  const pay = fakePayPal({ clientId: 'cid', secret: 'sec' }); const lines = [];
  const ok = await run({ env: { PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'WRONG' }, fetch: pay.fetch, approve: async () => {}, log: (l) => lines.push(l), pollMs: 1, maxPolls: 2 });
  assert.equal(ok, false); assert.ok(lines.some((l) => /^FAIL/.test(l)));
});
