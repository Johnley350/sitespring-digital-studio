#!/usr/bin/env node
// Self-host the Supabase browser library so no page loads third-party script (removes the jsDelivr supply-chain dependency).
//   node scripts/vendor-supabase-js.mjs            download + VERIFY + vendor + rewrite pages (needs internet; run on your computer)
//   node scripts/vendor-supabase-js.mjs --check    verify the vendored file and that no page still loads jsDelivr (offline; exit 1 on problem)
// Verification: the package tarball's SHA-512 must equal the integrity value the npm registry publishes for that exact version.
// Any mismatch aborts BEFORE anything in the repo is changed. Zero dependencies (Node 18+).
import { createHash } from 'node:crypto'; import { gunzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'; import { dirname, join, resolve } from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = resolve(process.env.ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'));
const VERSION = process.env.SUPABASE_JS_VERSION || '2.45.4', REGISTRY = (process.env.REGISTRY || 'https://registry.npmjs.org').replace(/\/$/, '');
const PAGES = ['admin.html', 'index.html', 'portal.html'], DIR = `vendor/supabase-js/${VERSION}`, REL = `${DIR}/supabase.js`;
const sri = (buf, alg) => `${alg}-${createHash(alg).update(buf).digest('base64')}`;
const die = m => { console.error('FAIL: ' + m); process.exit(1); };
function tarFile(tar, want) {            // minimal ustar reader: returns the bytes of one file
  for (let o = 0; o + 512 <= tar.length;) {
    const name = tar.toString('utf8', o, o + 100).replace(/\0.*$/, ''); if (!name) break;
    const size = parseInt(tar.toString('utf8', o + 124, o + 136).replace(/\0.*$/, '').trim() || '0', 8);
    if (name === want) return tar.subarray(o + 512, o + 512 + size);
    o += 512 + Math.ceil(size / 512) * 512;
  } return null;
}
const SCRIPT_TAG = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"]+"><\/script>/;
function rewritePages(rel) {
  const out = {};
  for (const p of PAGES) {
    const f = join(ROOT, p); if (!existsSync(f)) die(`${p} not found under ${ROOT}`);
    let h = readFileSync(f, 'utf8'); const before = h;
    h = h.replace(SCRIPT_TAG, `<script src="${rel}"></script>`).replace(/ https:\/\/cdn\.jsdelivr\.net/g, '');
    out[p] = h; if (!h.includes(`<script src="${rel}"></script>`) && before !== h) die(`could not rewrite ${p}`);
  } return out;
}
if (process.argv.includes('--check')) {
  const f = join(ROOT, REL), src = join(ROOT, DIR, 'SOURCE.txt'); if (!existsSync(f) || !existsSync(src)) die(`${REL} missing: run without --check first`);
  const want = /^file sha256: (\S+)$/m.exec(readFileSync(src, 'utf8'))?.[1]; if (!want || sri(readFileSync(f), 'sha256') !== want) die(`${REL} does not match SOURCE.txt (file was modified)`);
  for (const p of PAGES) { const h = readFileSync(join(ROOT, p), 'utf8'); if (/jsdelivr/i.test(h)) die(`${p} still references jsDelivr`); if (!h.includes(`<script src="${REL}"></script>`)) die(`${p} does not load ${REL}`); }
  console.log(`OK: ${REL} matches SOURCE.txt; no page loads third-party script`); process.exit(0);
}
const metaRes = await fetch(`${REGISTRY}/@supabase/supabase-js/${VERSION}`).catch(e => die(`cannot reach registry (${e.message}). Run this on a computer with internet access.`));
if (!metaRes.ok) die(`registry answered HTTP ${metaRes.status} for version ${VERSION}`);
const meta = await metaRes.json(), integrity = meta?.dist?.integrity, tarUrl = meta?.dist?.tarball;
if (!integrity?.startsWith('sha512-') || !tarUrl) die('registry metadata has no sha512 integrity for this version; refusing to continue');
const tgz = Buffer.from(await (await fetch(tarUrl)).arrayBuffer());
if (sri(tgz, 'sha512') !== integrity) die(`TARBALL INTEGRITY MISMATCH. expected ${integrity}, got ${sri(tgz, 'sha512')}. Nothing was changed.`);
const tar = gunzipSync(tgz), pkg = JSON.parse(tarFile(tar, 'package/package.json')?.toString() || 'null') || die('package.json missing in tarball');
const entry = 'package/' + String(pkg.jsdelivr || pkg.unpkg || 'dist/umd/supabase.js').replace(/^\.?\//, '');
const js = tarFile(tar, entry) || die(`${entry} not found in package`); if (js.length < 1000) die('library file is implausibly small');
const lic = tarFile(tar, 'package/LICENSE')?.toString() || 'MIT (see https://github.com/supabase/supabase-js)';
const pages = rewritePages(REL);                                           // compute everything first; write only if all succeeded
mkdirSync(join(ROOT, DIR), { recursive: true });
writeFileSync(join(ROOT, REL), js); writeFileSync(join(ROOT, DIR, 'LICENSE'), lic);
writeFileSync(join(ROOT, DIR, 'SOURCE.txt'), `@supabase/supabase-js ${VERSION}\nsource: ${tarUrl}\nregistry tarball integrity (verified): ${integrity}\npackage file: ${entry.replace('package/', '')}\nfile sha256: ${sri(js, 'sha256')}\nfile sha384: ${sri(js, 'sha384')}\nlicense: MIT (LICENSE alongside)\nvendored by scripts/vendor-supabase-js.mjs; re-verify with: node scripts/vendor-supabase-js.mjs --check\n`);
for (const [p, h] of Object.entries(pages)) writeFileSync(join(ROOT, p), h);
console.log(`Vendored ${REL} (${js.length} bytes). Tarball integrity verified against the registry. Pages rewritten: ${PAGES.join(', ')}.\nNext: run the full test suite, then commit.`);
