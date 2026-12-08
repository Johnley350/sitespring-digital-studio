// Production settings: visitor addresses behind a proxy, a clean stop on SIGTERM, and backups. Run from the project folder:
//   node --disable-warning=ExperimentalWarning --test server/test/production.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as db from '../db.mjs';
import { start, clientIp } from '../server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '..', 'server.mjs');
const fakeReq = (headers, address = '127.0.0.1') => ({ headers, socket: { remoteAddress: address } });

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for the server');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test('visitor address comes from the socket unless a proxy is trusted', () => {
  // Without a trusted proxy a visitor's own X-Forwarded-For header is ignored.
  assert.equal(clientIp(fakeReq({ 'x-forwarded-for': '198.51.100.7' }), false), '127.0.0.1');
  assert.equal(clientIp(fakeReq({}), true), '127.0.0.1');
});

test('behind a trusted proxy the address is the last entry the proxy added', () => {
  // A visitor can send its own X-Forwarded-For; the proxy appends the address it saw at the end.
  assert.equal(clientIp(fakeReq({ 'x-forwarded-for': '10.0.0.1, 198.51.100.7' }), true), '198.51.100.7');
  assert.equal(clientIp(fakeReq({ 'x-forwarded-for': ' , ' }), true), '127.0.0.1');
});

test('backup copies the database, files and signing key into a new folder', async () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'sitespring-backup-'));
  const dataDir = path.join(parent, 'data');
  const dest = path.join(parent, 'backup-1');
  const { server } = await start({ port: 0, host: '127.0.0.1', dataDir });
  try {
    db.createUser({ email: 'founder@sitespring.test', passwordHash: 'not-a-real-hash', fullName: 'Founder', role: 'admin' });
    fs.mkdirSync(path.join(dataDir, 'files', 'owner'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'files', 'owner', 'marker.txt'), 'kept');
    db.backup(dest);
    assert.equal(fs.readFileSync(path.join(dest, 'files', 'owner', 'marker.txt'), 'utf8'), 'kept');
    assert.deepEqual(fs.readFileSync(path.join(dest, 'signing.key')), fs.readFileSync(path.join(dataDir, 'signing.key')));
    const copy = new DatabaseSync(path.join(dest, 'sitespring.sqlite'));
    try {
      const row = copy.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').get('founder@sitespring.test');
      assert.equal(Number(row.n), 1);
    } finally {
      copy.close();
    }
    assert.throws(() => db.backup(dest), /already exists/);
  } finally {
    server.close();
    db.close();
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('SIGTERM stops the server with exit code 0', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitespring-stop-'));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER], {
    env: { ...process.env, PORT: '8797', HOST: '127.0.0.1', SITESPRING_DATA_DIR: dataDir, TRUST_PROXY: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  child.stderr.on('data', (chunk) => { out += chunk; });
  try {
    await waitFor(() => out.includes('SiteSpring is running'), 15000);
    assert.match(out, /X-Forwarded-For/);
    const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
    child.kill('SIGTERM');
    const { code, signal } = await exited;
    assert.equal(code, 0);
    assert.equal(signal, null);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
