// Tests scripts/vendor-supabase-js.mjs against a LOCAL fake registry (no internet): good download, tampered download, check mode.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import { createHash } from 'node:crypto'; import { gzipSync } from 'node:zlib';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname } from 'node:path'; import { fileURLToPath } from 'node:url'; import { spawn } from 'node:child_process';
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..'), SCRIPT = join(REPO, 'scripts/vendor-supabase-js.mjs');
const tarEntry = (name, data) => { const h = Buffer.alloc(512); h.write(name); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116); h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0', 257); let sum = 0; for (const b of h) sum += b; h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148); return Buffer.concat([h, data, Buffer.alloc((512 - data.length % 512) % 512)]); };
const JS = Buffer.from('/* fake umd */ window.supabase={createClient:function(){}};' + ' '.repeat(2000));
const tgz = gzipSync(Buffer.concat([tarEntry('package/package.json', Buffer.from(JSON.stringify({ name: '@supabase/supabase-js', version: '2.45.4', jsdelivr: 'dist/umd/supabase.js' }))), tarEntry('package/dist/umd/supabase.js', JS), tarEntry('package/LICENSE', Buffer.from('MIT fake')), Buffer.alloc(1024)]));
const integ = b => 'sha512-' + createHash('sha512').update(b).digest('base64');
function registry(opts = {}) { return new Promise(res => { const s = http.createServer((q, r) => { if (q.url.endsWith('/tarball.tgz')) { r.end(opts.tamper ? Buffer.concat([tgz, Buffer.from('x')]) : tgz); } else if (q.url.endsWith('/2.45.4')) { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ dist: { integrity: integ(tgz), tarball: `http://127.0.0.1:${s.address().port}/tarball.tgz` } })); } else { r.statusCode = 404; r.end(); } }).listen(0, '127.0.0.1', () => res(s)); }); }
function sandbox() { const d = mkdtempSync(join(tmpdir(), 'vend-')); for (const f of ['admin.html', 'index.html', 'portal.html']) cpSync(join(REPO, f), join(d, f)); return d; }
const run = (root, port, ...a) => new Promise(res => { const c = spawn('node', [SCRIPT, ...a], { env: { ...process.env, ROOT: root, REGISTRY: `http://127.0.0.1:${port}` } }); let out = '', err = ''; c.stdout.on('data', x => out += x); c.stderr.on('data', x => err += x); c.on('close', code => res({ status: code, stdout: out, stderr: err })); });
test('good download: verified, vendored, 3 pages rewritten, CSP drops jsDelivr, --check passes', async () => {
  const s = await registry(), d = sandbox(); const r = await run(d, s.address().port); s.close(); assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(existsSync(join(d, 'vendor/supabase-js/2.45.4/supabase.js')) && existsSync(join(d, 'vendor/supabase-js/2.45.4/SOURCE.txt')));
  assert.deepEqual(readFileSync(join(d, 'vendor/supabase-js/2.45.4/supabase.js')), JS);
  for (const p of ['admin.html', 'index.html', 'portal.html']) { const h = readFileSync(join(d, p), 'utf8'); assert.ok(!/jsdelivr/i.test(h), p + ' still mentions jsdelivr'); assert.ok(h.includes('<script src="vendor/supabase-js/2.45.4/supabase.js"></script>'), p); assert.match(h, /script-src 'self'/); }
  assert.match(readFileSync(join(d, 'vendor/supabase-js/2.45.4/SOURCE.txt'), 'utf8'), /integrity \(verified\): sha512-/);
  const c = await run(d, 1, '--check'); assert.equal(c.status, 0, c.stderr);
});
test('tampered download: aborts with mismatch and changes NOTHING', async () => {
  const s = await registry({ tamper: true }), d = sandbox(), before = readFileSync(join(d, 'admin.html'), 'utf8'); const r = await run(d, s.address().port); s.close();
  assert.notEqual(r.status, 0); assert.match(r.stderr, /INTEGRITY MISMATCH/); assert.equal(readFileSync(join(d, 'admin.html'), 'utf8'), before); assert.ok(!existsSync(join(d, 'vendor')));
});
test('unreachable registry: clear failure, nothing changed', async () => { const d = sandbox(), before = readFileSync(join(d, 'portal.html'), 'utf8'); const r = await run(d, 9); assert.notEqual(r.status, 0); assert.match(r.stderr, /cannot reach registry/); assert.equal(readFileSync(join(d, 'portal.html'), 'utf8'), before); });
test('--check detects a modified vendored file and a page that still loads jsDelivr', async () => {
  const s = await registry(), d = sandbox(); await run(d, s.address().port); s.close();
  writeFileSync(join(d, 'vendor/supabase-js/2.45.4/supabase.js'), 'alert(1)' + ' '.repeat(2000)); let c = await run(d, 1, '--check'); assert.notEqual(c.status, 0); assert.match(c.stderr, /does not match SOURCE/);
  const d2 = sandbox(); c = await run(d2, 1, '--check'); assert.notEqual(c.status, 0);
});
