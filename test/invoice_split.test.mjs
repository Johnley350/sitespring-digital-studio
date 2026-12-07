// Tests for the 25/75 invoice split arithmetic (invoice-split.js) and its use in admin.html. Pure logic; nothing touches a database or the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'invoice-split.js'), 'utf8');
const html = readFileSync(path.join(root, 'admin.html'), 'utf8');

// Load the same file the two ways it is used: as a Node module, and as a browser script (a global).
const nodeModule = { exports: {} };
vm.runInNewContext(src, { module: nodeModule });
const asModule = nodeModule.exports;
const browserGlobal = {};
vm.runInNewContext(src, browserGlobal);
const asGlobal = browserGlobal.SiteSpringInvoiceSplit;
const split = asModule.splitAmounts;
// objects from the vm realm carry another realm's Object.prototype, so compare plain copies
const plain = (o) => JSON.parse(JSON.stringify(o));

test('exposed the same way in Node and in the browser', () => {
  assert.equal(typeof asModule.splitAmounts, 'function');
  assert.equal(typeof asGlobal.splitAmounts, 'function');
  assert.deepEqual(plain(asGlobal.splitAmounts(1001)), plain(asModule.splitAmounts(1001)));
});

test('a 10.01 invoice splits into 2.50 deposit and 7.51 balance', () => {
  const s = split(1001);
  assert.deepEqual(plain(s), { totalCents: 1001, depositPercent: 25, depositCents: 250, balanceCents: 751 });
});

test('10 cents rounds the deposit half up: 3 and 7', () => {
  assert.equal(split(10).depositCents, 3);
  assert.equal(split(10).balanceCents, 7);
});

test('round numbers and the smallest splittable totals', () => {
  assert.deepEqual([split(100).depositCents, split(100).balanceCents], [25, 75]);
  assert.deepEqual([split(4).depositCents, split(4).balanceCents], [1, 3]);
  assert.deepEqual([split(2).depositCents, split(2).balanceCents], [1, 1]);
});

test('the percentage defaults to 25 and can be set to another whole number', () => {
  assert.equal(split(1000).depositPercent, 25);
  assert.deepEqual([split(1000, 50).depositCents, split(1000, 50).balanceCents], [500, 500]);
  assert.deepEqual([split(1000, 1).depositCents, split(1000, 1).balanceCents], [10, 990]);
});

test('refuses totals that are not positive whole cents', () => {
  for (const bad of [0, -5, 10.5, Number.NaN, Number.POSITIVE_INFINITY, '100', null, 2 ** 53]) {
    assert.throws(() => split(bad), /positive whole number of cents/, `total ${String(bad)} must be refused`);
  }
});

test('refuses a deposit or a balance below one cent', () => {
  // 1 cent: the 25% deposit rounds to 0 cents, so there is nothing to split
  assert.throws(() => split(1), /too small to split/);
  // 3 cents at 1%: the deposit rounds to 0 cents
  assert.throws(() => split(3, 1), /too small to split/);
  // a balance that would be zero: 1 cent at 99% rounds the deposit to 1 cent, leaving 0
  assert.throws(() => split(1, 99), /too small to split/);
});

test('refuses percentages that are not a whole number from 1 to 99', () => {
  for (const bad of [0, 100, -1, 1000, 25.5, '25', Number.NaN, null]) {
    assert.throws(() => split(1000, bad), /whole number from 1 to 99/, `percentage ${String(bad)} must be refused`);
  }
});

test('for every total from 2 to 20000 the parts add up, stay positive and sit within half a cent of the exact share', () => {
  for (const pct of [1, 25, 50, 75, 99]) {
    for (let total = 2; total <= 20000; total++) {
      const exactDeposit = (total * pct) / 100;
      let s;
      try {
        s = split(total, pct);
      } catch (e) {
        // refused only when a side would be under one cent
        const rounded = Math.round(exactDeposit);
        assert.ok(rounded < 1 || total - rounded < 1, `refused ${total} at ${pct}% although both parts are positive`);
        continue;
      }
      assert.equal(s.depositCents + s.balanceCents, total, `parts must add to ${total} at ${pct}%`);
      assert.ok(s.depositCents >= 1 && s.balanceCents >= 1, `both parts positive for ${total} at ${pct}%`);
      assert.ok(Math.abs(s.depositCents - exactDeposit) <= 0.5, `deposit within half a cent for ${total} at ${pct}%`);
    }
  }
});

test('admin.html loads the module before its inline script and uses it for the split', () => {
  const moduleAt = html.indexOf('<script src="invoice-split.js"></script>');
  const inlineAt = html.indexOf('<script>');
  assert.ok(moduleAt > 0, 'admin.html loads invoice-split.js');
  assert.ok(inlineAt > moduleAt, 'the module loads before the inline script that uses it');
  const fn = html.slice(html.indexOf('async function splitInvoice('), html.indexOf('function evPanel('));
  assert.ok(fn.includes('SiteSpringInvoiceSplit.splitAmounts('), 'splitInvoice calls the shared arithmetic');
  assert.ok(!/\*\s*25\s*\/\s*100/.test(fn), 'splitInvoice no longer does its own 25% arithmetic');
  assert.ok(fn.includes("Cannot split this invoice"), 'a refused split is reported to the Founder, not silently ignored');
});
