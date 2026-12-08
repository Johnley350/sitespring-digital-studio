// SiteSpring server: accounts, the table API, file storage and the website files. Node built-ins only, nothing to install.
// Run:  node --disable-warning=ExperimentalWarning server/server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import * as db from './db.mjs';
import { hashPassword, verifyPassword, hashToken } from './auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PUBLIC_PAGES = new Set(['index.html', 'privacy.html', 'terms.html']);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DUMMY_HASH = hashPassword('no-account-uses-this-password');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const hits = new Map();

// Simple sliding-window counters, kept in memory: a failed sign-in or a burst of form posts is slowed down.
function limited(key, max, windowMs) {
  const cutoff = Date.now() - windowMs;
  const list = (hits.get(key) || []).filter((t) => t > cutoff);
  hits.set(key, list);
  return list.length >= max;
}
function hit(key) {
  const list = hits.get(key) || [];
  list.push(Date.now());
  hits.set(key, list);
}

function loadSecret(dataDir) {
  const file = path.join(dataDir, 'signing.key');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32), { mode: 0o600 });
  return fs.readFileSync(file);
}

// Download links carry their own expiry and are signed with the server's secret, so they cannot be made or extended by a browser.
const b64 = (text) => Buffer.from(text).toString('base64url');
function signLink(payload, secret) {
  const body = b64(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function openLink(token, secret) {
  const parts = String(token).split('.');
  if (parts.length !== 2) return null;
  const want = crypto.createHmac('sha256', secret).update(parts[0]).digest();
  const got = Buffer.from(parts[1], 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
function json(res, status, payload) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(payload), { 'Cache-Control': 'no-store' });
}
function fail(res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof db.ApiError) {
    json(res, error.status, { data: null, error: { message: error.message, code: error.code || '' } });
    return;
  }
  console.error('[sitespring]', error);
  json(res, 500, { data: null, error: { message: 'Something went wrong on the server. Try again.', code: '' } });
}

async function readJson(req, limit = 1 << 20) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new db.ApiError('The request is too large.', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new db.ApiError('The request is not valid JSON.', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new db.ApiError('The request is not valid.', 400);
  return body;
}

function emailFrom(value) {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new db.ApiError('Enter a valid email address.');
  return s;
}
function passwordFrom(value) {
  if (typeof value !== 'string' || value.length < 8) throw new db.ApiError('Password should be at least 8 characters.');
  if (value.length > 200) throw new db.ApiError('Password must be 200 characters or fewer.');
  return value;
}

const bearerToken = (req) => {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  return m ? m[1] : null;
};
const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  aud: 'authenticated',
  app_metadata: { role: u.role || '' },
  user_metadata: { full_name: u.full_name || '' },
});
const sessionFor = (created, user) => ({ access_token: created.token, token_type: 'bearer', expires_at: created.expires_at, user: publicUser(user) });

// ---------- accounts ----------

async function signUp(req, res, ip) {
  if (limited(`signup:${ip}`, 20, HOUR)) throw new db.ApiError('Too many sign-ups from this network. Try again later.', 429);
  const body = await readJson(req);
  const email = emailFrom(body.email);
  const password = passwordFrom(body.password);
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 120) : '';
  hit(`signup:${ip}`);
  if (db.findUserByEmail(email)) throw new db.ApiError('User already registered', 422, 'user_exists');
  const id = db.createUser({ email, passwordHash: hashPassword(password), fullName });
  const created = db.createSession(id);
  const user = db.sessionUser(created.token);
  json(res, 200, { data: { session: sessionFor(created, user), user: publicUser(user) }, error: null });
}

async function signIn(req, res, ip) {
  const body = await readJson(req);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const loginKey = `login:${email}`;
  const ipKey = `ip:${ip}`;
  if (limited(loginKey, 10, 15 * MINUTE) || limited(ipKey, 100, 15 * MINUTE)) {
    throw new db.ApiError('Too many sign-in attempts. Wait 15 minutes, then try again.', 429);
  }
  const u = email ? db.findUserByEmail(email) : null;
  const ok = verifyPassword(String(body.password || ''), u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok) {
    hit(loginKey);
    hit(ipKey);
    throw new db.ApiError('Invalid login credentials', 400, 'invalid_credentials');
  }
  hits.delete(loginKey);
  const created = db.createSession(u.id);
  json(res, 200, { data: { session: sessionFor(created, u), user: publicUser(u) }, error: null });
}

// ---------- table API ----------

async function rest(req, res, table, user, ip) {
  const body = await readJson(req);
  if (table === 'service_requests' && body.op === 'insert') {
    if (limited(`inquiry:${ip}`, 20, HOUR)) throw new db.ApiError('Too many inquiries from this network. Please try again later.', 429);
    hit(`inquiry:${ip}`);
  }
  json(res, 200, { data: db.rest(table, body, user), error: null });
}

// ---------- file storage ----------

async function upload(req, res, url, user) {
  res.setHeader('Connection', 'close');
  if (!user) throw new db.ApiError('Sign in first.', 401);
  const storagePath = url.searchParams.get('path') || '';
  const m = db.STORAGE_PATH.exec(storagePath);
  if (!m) throw new db.ApiError('The file path is not valid.', 400);
  const [, owner, projectId] = m;
  const project = db.projectOwner(projectId);
  if (!project) throw new db.ApiError('The project for this file was not found.', 400);
  const allowed = user.role === 'admin'
    ? owner === project.owner_user_id || owner === user.id
    : owner === user.id && project.owner_user_id === user.id;
  if (!allowed) throw new db.ApiError('You cannot add files to this project.', 403, '42501');
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!db.ALLOWED_TYPES.includes(type)) throw new db.ApiError(`This file type is not allowed (${type || 'unknown'}).`, 415);
  const limit = db.sizeLimitFor(type);
  const declared = Number(req.headers['content-length']);
  if (!(declared > 0)) throw new db.ApiError('The upload must include its size.', 411);
  if (declared > limit) {
    throw new db.ApiError(limit === db.MAX_MEDIA_BYTES ? 'Video and audio files can be up to 50 MB.' : 'Files can be up to 10 MB.', 413);
  }
  db.checkQuota(owner, declared);
  if (db.blobExists(storagePath)) throw new db.ApiError('The resource already exists', 409);
  const dest = db.blobFile(storagePath);
  fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const tmp = `${dest}.part-${crypto.randomUUID()}`;
  let received = 0;
  const counter = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.length;
      done(received > declared ? new db.ApiError('The upload is larger than its declared size.', 400) : null, chunk);
    },
  });
  try {
    await pipeline(req, counter, fs.createWriteStream(tmp, { flags: 'wx' }));
    if (received !== declared) throw new db.ApiError('The upload did not arrive in full. Try again.', 400);
    fs.renameSync(tmp, dest);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
  json(res, 200, { data: { path: storagePath }, error: null });
}

async function remove(req, res, user) {
  if (!user) throw new db.ApiError('Sign in first.', 401);
  const body = await readJson(req);
  const paths = Array.isArray(body.paths) ? body.paths : [];
  if (paths.length > 100) throw new db.ApiError('Remove up to 100 files at a time.', 400);
  for (const p of paths) {
    if (typeof p !== 'string' || !db.STORAGE_PATH.test(p)) throw new db.ApiError('The file path is not valid.', 400);
    const record = db.fileRecord(p);
    const mayRemove = user.role === 'admin' || (record ? record.owner_user_id === user.id : p.startsWith(`${user.id}/`));
    if (!mayRemove) throw new db.ApiError('You cannot remove this file.', 403, '42501');
  }
  for (const p of paths) db.removeBlob(p);
  json(res, 200, { data: paths.map((name) => ({ name })), error: null });
}

async function sign(req, res, user, secret) {
  if (!user) throw new db.ApiError('Sign in first.', 401);
  const body = await readJson(req);
  const p = body.path;
  if (typeof p !== 'string' || !db.STORAGE_PATH.test(p)) throw new db.ApiError('The file path is not valid.', 400);
  const record = db.fileRecord(p);
  // Someone who may not see the file gets the same answer as for a file that does not exist.
  if (!record || (user.role !== 'admin' && record.owner_user_id !== user.id) || !db.blobExists(p)) {
    throw new db.ApiError('Object not found', 404);
  }
  const ttl = Math.min(3600, Math.max(1, Math.round(Number(body.expiresIn) || 300)));
  const download = typeof body.download === 'string' && body.download.trim() ? body.download.trim().slice(0, 180) : record.name;
  const token = signLink({ p, d: download, e: Math.floor(Date.now() / 1000) + ttl }, secret);
  json(res, 200, { data: { signedUrl: `/api/files/${token}` }, error: null });
}

function disposition(name) {
  const ascii = name.replace(/[^\x20-\x7e]|["\\;]/g, '_');
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

function serveFile(req, res, token, secret) {
  const claim = openLink(token, secret);
  if (!claim || typeof claim.p !== 'string' || !(claim.e * 1000 > Date.now())) {
    send(res, 403, 'text/plain; charset=utf-8', 'This link has expired. Open the file again from its project.');
    return;
  }
  const record = db.fileRecord(claim.p);
  if (!record || !db.blobExists(claim.p)) {
    send(res, 404, 'text/plain; charset=utf-8', 'File not found.');
    return;
  }
  const file = db.blobFile(claim.p);
  const size = fs.statSync(file).size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (req.headers.range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!m || (m[1] === '' && m[2] === '')) {
      send(res, 416, 'text/plain; charset=utf-8', '', { 'Content-Range': `bytes */${size}` });
      return;
    }
    if (m[1] === '') start = Math.max(0, size - Number(m[2]));
    else {
      start = Number(m[1]);
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (start > end || start >= size) {
      send(res, 416, 'text/plain; charset=utf-8', '', { 'Content-Range': `bytes */${size}` });
      return;
    }
    status = 206;
  }
  const headers = {
    'Content-Type': record.mime_type,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': disposition(claim.d || record.name),
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

// ---------- website files ----------

function staticFile(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed.');
  let rel;
  try {
    rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  } catch {
    return send(res, 400, 'text/plain; charset=utf-8', 'Bad request.');
  }
  const parts = rel.split('/');
  const inApp = parts[0] === 'app' && parts.length > 1;
  if (parts.some((s) => s === '' || s.startsWith('.')) || !(PUBLIC_PAGES.has(rel) || inApp)) {
    return send(res, 404, 'text/plain; charset=utf-8', 'Not found.');
  }
  const file = path.join(ROOT, rel);
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return send(res, 404, 'text/plain; charset=utf-8', 'Not found.');
  }
  if (!st.isFile()) return send(res, 404, 'text/plain; charset=utf-8', 'Not found.');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---------- routing ----------

// Behind a reverse proxy (TRUST_PROXY=1) every visitor arrives from the proxy's address, so the visitor's address is the last
// entry the proxy added to X-Forwarded-For. Without that setting, a visitor could send its own header, so only the socket address is used.
export function clientIp(req, trustProxy) {
  const socketIp = req.socket.remoteAddress || 'unknown';
  if (!trustProxy) return socketIp;
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim().slice(0, 64)).filter(Boolean);
  return forwarded.length ? forwarded[forwarded.length - 1] : socketIp;
}

async function route(req, res, secret, trustProxy = false) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/')) {
    if (url.pathname === '/supabase-config.js') {
      return send(res, 200, 'text/javascript; charset=utf-8',
        'window.SITESPRING_SUPABASE_CONFIG = {"url":"/api","anonKey":"local-server"};', { 'Cache-Control': 'no-cache' });
    }
    return staticFile(req, res, url);
  }
  const name = url.pathname.slice(5);
  if (req.method === 'GET' && name.startsWith('files/')) return serveFile(req, res, name.slice(6), secret);
  if (req.method !== 'POST') return json(res, 405, { data: null, error: { message: 'Method not allowed.', code: '' } });
  const ip = clientIp(req, trustProxy);
  const token = bearerToken(req);
  const user = db.sessionUser(token);

  if (name === 'auth/signup') return signUp(req, res, ip);
  if (name === 'auth/token') return signIn(req, res, ip);
  if (name === 'auth/user') {
    if (!user) throw new db.ApiError('Your session has ended. Sign in again.', 401);
    return json(res, 200, { data: { user: publicUser(user) }, error: null });
  }
  if (name === 'auth/logout') {
    if (user) db.endSession(token);
    return json(res, 200, { data: {}, error: null });
  }
  if (name === 'auth/password') {
    if (!user) throw new db.ApiError('Your session has ended. Sign in again.', 401);
    const body = await readJson(req);
    db.setPassword(user.id, hashPassword(passwordFrom(body.password)), user.tokenHash);
    return json(res, 200, { data: { user: publicUser(user) }, error: null });
  }
  if (name === 'auth/reset') {
    throw new db.ApiError('Password reset by email is not set up on this server. Ask the Founder to reset your password.', 400);
  }
  if (name.startsWith('rest/')) return rest(req, res, name.slice(5), user, ip);
  if (name === 'storage/upload') return upload(req, res, url, user);
  if (name === 'storage/remove') return remove(req, res, user);
  if (name === 'storage/sign') return sign(req, res, user, secret);
  return json(res, 404, { data: null, error: { message: 'Not found.', code: '' } });
}

export async function start({ port = 8080, host = '127.0.0.1', dataDir = path.join(HERE, 'data'), quotaBytes, trustProxy = false } = {}) {
  db.open(dataDir, { quotaBytes });
  const secret = loadSecret(dataDir);
  const server = http.createServer((req, res) => {
    route(req, res, secret, trustProxy).catch((error) => fail(res, error));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return { server, url: `http://${host}:${server.address().port}`, dataDir };
}

// Run directly: node server/server.mjs
// PORT, HOST, SITESPRING_DATA_DIR and TRUST_PROXY (1 when a reverse proxy such as Caddy forwards the visitors) may be set in the environment.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.HOST || '127.0.0.1';
  const dataDir = process.env.SITESPRING_DATA_DIR || path.join(HERE, 'data');
  const trustProxy = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
  start({ port, host, dataDir, trustProxy }).then(({ server, url }) => {
    console.log(`SiteSpring is running at ${url}${trustProxy ? ' (behind a proxy: visitor addresses come from X-Forwarded-For)' : ''}`);
    // On a restart, finish the uploads and page loads in progress (up to 10 seconds), then close the database.
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      const forced = setTimeout(() => server.closeAllConnections(), 10_000);
      server.close(() => {
        clearTimeout(forced);
        db.close();
        process.exit(0);
      });
    };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }, (error) => {
    console.error('SiteSpring could not start:', error.message);
    process.exitCode = 1;
  });
}
