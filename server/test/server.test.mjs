// Server tests: accounts, the table rules, file storage, download links and the website files.
// Run from the project folder:
//   node --disable-warning=ExperimentalWarning --test server/test/
// The tests use a temporary data folder (SITESPRING_TEST_DIR, or the system temp folder) and never touch any other data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { start } from '../server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, '..');
const FOUNDER = { email: 'founder@test.example', password: 'founder-pass-1' };
const CLIENT_A = { email: 'a@test.example', password: 'client-pass-a', name: 'Client A' };
const CLIENT_B = { email: 'b@test.example', password: 'client-pass-b', name: 'Client B' };
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1016, 7)]); // 1 KB stand-in

let dir;
let base;
let server;
let founderToken;
let founderId;
let aToken;
let aId;
let bToken;
let bId;
let projectId;
let logoPath;
let internalPath;

async function rpc(route, body = {}, token = null) {
  const res = await fetch(`${base}/api/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const out = await res.json();
  return { status: res.status, data: out.data, error: out.error };
}

async function signUp({ email, password, name }) {
  const r = await rpc('auth/signup', { email, password, full_name: name });
  assert.equal(r.status, 200, JSON.stringify(r));
  return { token: r.data.session.access_token, id: r.data.user.id };
}

async function uploadBytes(token, storagePath, bytes, type = 'image/png') {
  const res = await fetch(`${base}/api/storage/upload?path=${encodeURIComponent(storagePath)}`, {
    method: 'POST',
    headers: { 'Content-Type': type, Authorization: `Bearer ${token}` },
    body: bytes,
  });
  return { status: res.status, body: await res.json() };
}

// Sends only the headers: the server must refuse from the declared size alone.
function declaredUpload(token, storagePath, type, declaredBytes) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}/api/storage/upload?path=${encodeURIComponent(storagePath)}`, {
      method: 'POST',
      headers: { 'Content-Type': type, 'Content-Length': declaredBytes, Authorization: `Bearer ${token}` },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const newPath = (owner, project, ext = '.png') => `${owner}/${project}/${crypto.randomUUID()}${ext}`;
const recordFile = (token, row) => rpc('rest/project_files', { op: 'insert', payload: row, ret: true, select: '*', mode: 'one' }, token);

before(async () => {
  dir = fs.mkdtempSync(path.join(process.env.SITESPRING_TEST_DIR || os.tmpdir(), 'sitespring-test-'));
  // The Founder is made by the command-line tool, exactly as on a real server.
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(SERVER_DIR, 'cli.mjs'), 'founder', FOUNDER.email, 'Test Founder'], {
    env: { ...process.env, SITESPRING_DATA_DIR: dir, SITESPRING_PASSWORD: FOUNDER.password },
    stdio: 'pipe',
  });
  // A 64 KB storage limit makes the quota test small; the real limit is 500 MB.
  ({ server, url: base } = await start({ port: 0, dataDir: dir, quotaBytes: 64 * 1024 }));
});

after(() => {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    resolve();
  }));
});

test('accounts: sign-up, duplicate email, sign-in, wrong password, sign-out', async () => {
  const a = await signUp(CLIENT_A);
  aToken = a.token;
  aId = a.id;
  const dup = await rpc('auth/signup', { email: CLIENT_A.email, password: 'another-pass-1' });
  assert.equal(dup.status, 422);
  assert.match(dup.error.message, /already registered/);
  const wrong = await rpc('auth/token', { email: CLIENT_A.email, password: 'not-the-password' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.error.message, 'Invalid login credentials');
  const ok = await rpc('auth/token', { email: CLIENT_A.email, password: CLIENT_A.password });
  assert.equal(ok.status, 200);
  const me = await rpc('auth/user', {}, ok.data.session.access_token);
  assert.equal(me.data.user.app_metadata.role, '');
  await rpc('auth/logout', {}, ok.data.session.access_token);
  assert.equal((await rpc('auth/user', {}, ok.data.session.access_token)).status, 401);
  const b = await signUp(CLIENT_B);
  bToken = b.token;
  bId = b.id;
  const f = await rpc('auth/token', FOUNDER);
  assert.equal(f.status, 200);
  assert.equal(f.data.user.app_metadata.role, 'admin');
  founderToken = f.data.session.access_token;
  founderId = f.data.user.id;
});

test('profiles: one per account, created only for the signed-in owner', async () => {
  const mine = await rpc('rest/clients', { op: 'insert', payload: { user_id: aId, full_name: 'Client A' }, ret: true, select: '*', mode: 'one' }, aToken);
  assert.equal(mine.status, 200);
  assert.equal(mine.data.email, CLIENT_A.email);
  const again = await rpc('rest/clients', { op: 'insert', payload: { user_id: aId, full_name: 'Client A' }, ret: true, select: '*', mode: 'one' }, aToken);
  assert.equal(again.status, 409);
  const impostor = await rpc('rest/clients', { op: 'insert', payload: { user_id: founderId, full_name: 'X' } }, bToken);
  assert.equal(impostor.status, 403);
  const profile = await rpc('rest/clients', { op: 'select', select: 'id, full_name, email', filters: [['user_id', aId]], mode: 'maybe' }, aToken);
  assert.equal(profile.data.full_name, 'Client A');
  const seenByB = await rpc('rest/clients', { op: 'select', select: 'id', filters: [['user_id', aId]] }, bToken);
  assert.deepEqual(seenByB.data, []);
});

test('projects: a client creates a draft for themselves but cannot set price, status or delete', async () => {
  const created = await rpc('rest/projects', {
    op: 'insert',
    payload: { project_name: 'Smoke site', service_type: 'Website Builder', service_key: 'website-builder', owner_user_id: aId, tool_data: { siteName: 'A' } },
    ret: true,
    select: '*',
    mode: 'one',
  }, aToken);
  assert.equal(created.status, 200, JSON.stringify(created));
  projectId = created.data.id;
  assert.equal(created.data.status, 'pending');
  assert.equal(created.data.price, 0);
  assert.deepEqual(created.data.tool_data, { siteName: 'A' });
  const cheat = await rpc('rest/projects', { op: 'insert', payload: { project_name: 'Free', owner_user_id: aId, price: 0, status: 'active' } }, aToken);
  assert.equal(cheat.status, 403);
  const rename = await rpc('rest/projects', { op: 'update', payload: { project_name: 'Renamed' }, filters: [['id', projectId]], ret: true, select: '*', mode: 'maybe' }, aToken);
  assert.equal(rename.data.project_name, 'Renamed');
  const status = await rpc('rest/projects', { op: 'update', payload: { status: 'completed' }, filters: [['id', projectId]], ret: true, select: '*', mode: 'maybe' }, aToken);
  assert.equal(status.status, 403);
  assert.match(status.error.message, /Only the Founder/);
  assert.equal((await rpc('rest/projects', { op: 'update', payload: { price: 1 }, filters: [['id', projectId]] }, aToken)).status, 403);
  const del = await rpc('rest/projects', { op: 'delete', filters: [['id', projectId]], ret: true, select: 'id' }, aToken);
  assert.equal(del.status, 403);
  assert.match(del.error.message, /Only the Founder can delete/);
});

test('saves: a stale copy is refused and the current copy saves', async () => {
  const current = (await rpc('rest/projects', { op: 'select', select: 'updated_at', filters: [['id', projectId]], mode: 'maybe' }, aToken)).data;
  const first = await rpc('rest/projects', {
    op: 'update',
    payload: { tool_data: { v: 1 }, updated_at: '2000-01-01T00:00:00.000Z' },
    filters: [['id', projectId], ['updated_at', current.updated_at]],
    ret: true,
    select: '*',
    mode: 'maybe',
  }, aToken);
  assert.ok(first.data, 'the current copy must save');
  assert.notEqual(first.data.updated_at, current.updated_at);
  const stale = await rpc('rest/projects', {
    op: 'update',
    payload: { tool_data: { v: 2 } },
    filters: [['id', projectId], ['updated_at', current.updated_at]],
    ret: true,
    select: '*',
    mode: 'maybe',
  }, aToken);
  assert.equal(stale.status, 200);
  assert.equal(stale.data, null, 'a stale copy must match no row');
});

test('isolation: another client cannot see, change, file under or delete this project', async () => {
  assert.deepEqual((await rpc('rest/projects', { op: 'select', select: 'id', filters: [['id', projectId]] }, bToken)).data, []);
  const changed = await rpc('rest/projects', { op: 'update', payload: { project_name: 'Hacked' }, filters: [['id', projectId]], ret: true, select: '*', mode: 'maybe' }, bToken);
  assert.equal(changed.data, null);
  const up = await uploadBytes(bToken, newPath(aId, projectId), PNG);
  assert.equal(up.status, 403);
  const row = await recordFile(bToken, { project_id: projectId, owner_user_id: aId, name: 'x.png', mime_type: 'image/png', storage_path: newPath(aId, projectId) });
  assert.equal(row.status, 403);
  assert.equal((await rpc('rest/projects', { op: 'delete', filters: [['id', projectId]] }, bToken)).status, 403);
});

test('founder: sees every client and project, and sets status and price', async () => {
  const clients = await rpc('rest/clients', { op: 'select', select: 'id, user_id, email', order: { column: 'created_at', ascending: false } }, founderToken);
  assert.ok(clients.data.some((c) => c.user_id === aId));
  const update = await rpc('rest/projects', {
    op: 'update',
    payload: { status: 'active', price: 1250, description: 'Kickoff' },
    filters: [['id', projectId]],
    ret: true,
    select: '*',
    mode: 'maybe',
  }, founderToken);
  assert.equal(update.data.status, 'active');
  assert.equal(update.data.price, 1250);
  const bad = await rpc('rest/projects', { op: 'update', payload: { status: 'done' }, filters: [['id', projectId]] }, founderToken);
  assert.equal(bad.status, 400);
  const viaClient = await rpc('rest/projects', { op: 'select', select: 'status, price', filters: [['id', projectId]], mode: 'maybe' }, aToken);
  assert.equal(viaClient.data.price, 1250);
});

test('files: upload, record, signed download, byte ranges, and private files stay with the Founder', async () => {
  logoPath = newPath(aId, projectId);
  const up = await uploadBytes(aToken, logoPath, PNG);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const rec = await recordFile(aToken, { project_id: projectId, owner_user_id: aId, name: 'logo.png', mime_type: 'image/png', storage_path: logoPath });
  assert.equal(rec.status, 200, JSON.stringify(rec));
  assert.equal(rec.data.size_bytes, PNG.length);
  const link = await rpc('storage/sign', { path: logoPath, expiresIn: 300, download: 'logo.png' }, aToken);
  assert.equal(link.status, 200);
  const got = await fetch(new URL(link.data.signedUrl, base));
  assert.equal(got.status, 200);
  assert.match(got.headers.get('content-disposition'), /^attachment; filename="logo.png"/);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(PNG));
  const range = await fetch(new URL(link.data.signedUrl, base), { headers: { Range: 'bytes=0-7' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 8);
  assert.equal((await rpc('storage/sign', { path: logoPath }, bToken)).status, 404, 'another client gets not-found');

  internalPath = newPath(founderId, projectId);
  assert.equal((await uploadBytes(founderToken, internalPath, PNG)).status, 200);
  const fr = await recordFile(founderToken, { project_id: projectId, owner_user_id: founderId, name: 'internal.png', mime_type: 'image/png', storage_path: internalPath });
  assert.equal(fr.status, 200, JSON.stringify(fr));
  const clientList = await rpc('rest/project_files', { op: 'select', select: 'name', filters: [['project_id', projectId]] }, aToken);
  assert.deepEqual(clientList.data.map((f) => f.name), ['logo.png']);
  assert.equal((await rpc('storage/sign', { path: internalPath }, aToken)).status, 404);
  const founderList = await rpc('rest/project_files', { op: 'select', select: 'name', filters: [['project_id', projectId]] }, founderToken);
  assert.equal(founderList.data.length, 2);
});

test('files: refused uploads (type, traversal, wrong owner, declared size, missing file, quota)', async () => {
  const bad = await uploadBytes(aToken, newPath(aId, projectId), Buffer.from('MZ'), 'application/x-msdownload');
  assert.equal(bad.status, 415);
  assert.equal((await uploadBytes(aToken, `${aId}/../../x.png`, PNG)).status, 400);
  assert.equal((await uploadBytes(aToken, newPath(bId, projectId), PNG)).status, 403);
  assert.equal((await declaredUpload(aToken, newPath(aId, projectId), 'image/png', 10 * 1024 * 1024 + 1)).status, 413);
  const ghost = await recordFile(aToken, { project_id: projectId, owner_user_id: aId, name: 'ghost.png', mime_type: 'image/png', storage_path: newPath(aId, projectId) });
  assert.equal(ghost.status, 400);
  // Test limit is 64 KB and the account already holds 1 KB: one 40 KB file fits, a second does not.
  const first = newPath(aId, projectId);
  const big = Buffer.alloc(40 * 1024, 1);
  assert.equal((await uploadBytes(aToken, first, big)).status, 200);
  assert.equal((await recordFile(aToken, { project_id: projectId, owner_user_id: aId, name: 'big1.png', mime_type: 'image/png', storage_path: first })).status, 200);
  const over = await uploadBytes(aToken, newPath(aId, projectId), big);
  assert.equal(over.status, 413);
  assert.match(over.body.error.message, /Storage limit reached/);
});

test('links: an expired link or an altered link is refused', async () => {
  const secret = fs.readFileSync(path.join(dir, 'signing.key'));
  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
  };
  const expired = sign({ p: logoPath, d: 'logo.png', e: Math.floor(Date.now() / 1000) - 5 });
  assert.equal((await fetch(`${base}/api/files/${expired}`)).status, 403);
  const link = (await rpc('storage/sign', { path: logoPath }, aToken)).data.signedUrl;
  const [body, sig] = link.split('/api/files/')[1].split('.');
  const moved = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), p: internalPath })).toString('base64url');
  assert.equal((await fetch(`${base}/api/files/${moved}.${sig}`)).status, 403, 'a link cannot be pointed at another file');
});

test('deleting a project removes its stored files; the client loses access', async () => {
  const del = await rpc('rest/projects', { op: 'delete', filters: [['id', projectId]], ret: true, select: 'id' }, founderToken);
  assert.equal(del.status, 200);
  assert.equal(del.data.length, 1);
  assert.equal(fs.existsSync(path.join(dir, 'files', ...logoPath.split('/'))), false);
  assert.equal(fs.existsSync(path.join(dir, 'files', ...internalPath.split('/'))), false);
  assert.deepEqual((await rpc('rest/projects', { op: 'select', select: 'id', filters: [['id', projectId]] }, aToken)).data, []);
});

test('inquiries: a valid request is saved, a blank one is refused, and visitors cannot read them', async () => {
  const ok = await rpc('rest/service_requests', { op: 'insert', payload: { full_name: 'Jo Visitor', email: 'jo@example.test', business_name: null, service_type: 'Logo Maker', message: 'Hello', status: 'new' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data, null);
  const blank = await rpc('rest/service_requests', { op: 'insert', payload: { full_name: '   ', email: 'jo@example.test', service_type: 'Logo Maker' } });
  assert.equal(blank.status, 400);
  const badEmail = await rpc('rest/service_requests', { op: 'insert', payload: { full_name: 'Jo', email: 'not-an-email', service_type: 'Logo' } });
  assert.equal(badEmail.status, 400);
  assert.deepEqual((await rpc('rest/service_requests', { op: 'select', select: 'id' })).data, []);
  const read = await rpc('rest/service_requests', { op: 'select', select: 'full_name' }, founderToken);
  assert.equal(read.data.length, 1);
});

test('password reset by email is not offered, and repeated wrong passwords are slowed', async () => {
  const reset = await rpc('auth/reset', { email: CLIENT_A.email });
  assert.equal(reset.status, 400);
  assert.match(reset.error.message, /Ask the Founder/);
  const victim = { email: 'victim@test.example', password: 'nope-nope-1' };
  for (let i = 0; i < 10; i += 1) assert.equal((await rpc('auth/token', victim)).status, 400);
  assert.equal((await rpc('auth/token', victim)).status, 429);
});

test('website: public pages and the workspace are served; booking pages and private paths are not', async () => {
  for (const p of ['/', '/app/app.html', '/app/js/backend/http-client.js', '/privacy.html', '/supabase-config.js']) {
    assert.equal((await fetch(base + p)).status, 200, p);
  }
  for (const p of ['/booking-admin.js', '/portal.html', '/server/server.mjs', '/server/data/signing.key', '/.git/config', '/app/../server/db.mjs']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
});
