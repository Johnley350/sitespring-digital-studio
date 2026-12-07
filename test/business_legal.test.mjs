import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { validate, build, privacyHtml, termsHtml } from '../scripts/build_business_legal.mjs';
const good = () => ({ slug: 'acme-salon', business_name: 'Acme <Salon>', legal_name: 'Acme LLC', contact_email: 'hi@acme.example', contact_address: '1 Main St', retention_text: 'Two years.', rights_text: 'Owner words <b>x</b>', governing_law_text: 'Law of X.', cancellation_policy: '24h notice.', uses_email_notifications: true, takes_deposits: true, email_provider_name: 'Resend', refund_policy: 'Refunds in 5 days.', version: '1', reviewed_by: 'A Lawyer', reviewed_on: '2026-12-01', approved: true, approved_by: 'Owner', approved_on: '2026-12-02' });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'legal-'));
test('complete approved facts validate and build', () => { assert.deepEqual(validate(good()), []); const r = build(good(), { root: tmp() }); assert.ok(r.ok); r.files.forEach((f) => assert.ok(fs.existsSync(f))); });
test('every required fact is enforced', () => { for (const k of ['business_name', 'retention_text', 'rights_text', 'governing_law_text', 'cancellation_policy', 'approved_by', 'reviewed_by']) { const f = good(); delete f[k]; assert.ok(validate(f).includes(k), k); } });
test('conditional facts: provider and refund policy only when used', () => { const f = good(); f.email_provider_name = ''; assert.ok(validate(f).includes('email_provider_name')); const g = good(); g.uses_email_notifications = false; g.takes_deposits = false; g.email_provider_name = ''; g.refund_policy = ''; assert.deepEqual(validate(g), []); });
test('refuses to build when not approved', () => { const f = good(); f.approved = false; const r = build(f, { root: tmp() }); assert.equal(r.ok, false); });
test('placeholders like [OWNER ...] count as missing', () => { const f = good(); f.retention_text = '[OWNER DECISION: x]'; assert.ok(validate(f).includes('retention_text')); });
test('draft is noindex and clearly marked, written outside the live folder', () => { const root = tmp(); const f = good(); f.approved = false; const r = build(f, { root, draft: true }); assert.ok(r.ok); assert.ok(r.files[0].includes('_drafts')); const h = fs.readFileSync(r.files[0], 'utf8'); assert.match(h, /noindex/); assert.match(h, /DRAFT: NOT APPROVED/); });
test('owner text is escaped, not injected', () => { const h = privacyHtml(good()); assert.ok(!h.includes('<b>x</b>')); assert.ok(h.includes('&lt;b&gt;x&lt;/b&gt;')); assert.ok(!h.includes('Acme <Salon>')); });
test('deposit and email sections appear only when applicable', () => { const f = good(); f.takes_deposits = false; f.uses_email_notifications = false; assert.ok(!/PayPal/.test(privacyHtml(f))); assert.ok(!/Deposits/.test(termsHtml(f))); assert.ok(/PayPal/.test(privacyHtml(good()))); });
test('bad slug / email rejected', () => { const f = good(); f.slug = '../x'; assert.ok(validate(f).some((m) => /slug/.test(m))); const g = good(); g.contact_email = 'nope'; assert.ok(validate(g).some((m) => /contact_email/.test(m))); });

import { spawnSync } from 'node:child_process';
test('--init creates a blank facts file once and never overwrites', () => {
  const slug = 'zz-init-' + process.pid; const dest = path.resolve('legal', slug + '.json');
  try { const r = spawnSync('node', ['scripts/build_business_legal.mjs', '--init', slug], { encoding: 'utf8' }); assert.equal(r.status, 0); const j = JSON.parse(fs.readFileSync(dest, 'utf8')); assert.equal(j.slug, slug); assert.equal(j.approved, false); assert.equal(j.business_name, '');
    const r2 = spawnSync('node', ['scripts/build_business_legal.mjs', '--init', slug], { encoding: 'utf8' }); assert.notEqual(r2.status, 0);
    const r3 = spawnSync('node', ['scripts/build_business_legal.mjs', 'legal/' + slug + '.json'], { encoding: 'utf8' }); assert.equal(r3.status, 2); assert.match(r3.stderr, /business_name/);
  } finally { fs.rmSync(dest, { force: true }); }
});
