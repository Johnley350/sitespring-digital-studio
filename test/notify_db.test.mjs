// Offline integration: the REAL sender logic against the REAL queue functions on a scratch PostgreSQL, with a FAKE provider HTTP client.
// Proves: queue content, dry runs leave the queue untouched, a send marks the row, failures retry then stop, the daily cap, no secrets in rows.
// Does NOT prove that Resend/Brevo accept the request (needs a live account). Skipped when no scratch PostgreSQL is configured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runBatch, senderFromEnv } from '../supabase/functions/bk-send-notifications/core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const have = !!process.env.PGHOST && !!process.env.PGPORT;
const DB = 'bk_notify';
const psql = (args, db = DB) => execFileSync('psql', ['-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db, ...args], { encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c client_min_messages=warning' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sql = (q, db) => psql(['-c', q], db);
const svc = (q) => sql(`set role service_role; ${q}`).split('\n').filter((l) => l && l !== 'SET').join('\n');
const jrows = (q) => JSON.parse(svc(`select coalesce(json_agg(r), '[]') from (${q}) r`) || '[]');

test('notification queue + sender (dry run, retries, cap) against scratch PostgreSQL', { skip: !have && 'no scratch PostgreSQL (PGHOST/PGPORT)' }, async (t) => {
  sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB}`, 'postgres');
  psql(['-f', path.join(here, 'sql/bootstrap.sql')]);
  psql(['-f', path.join(here, '../supabase/migrations/20261208_booking_multitenant.sql')]);
  psql(['-f', path.join(here, '../supabase/migrations/20261209_booking_phase2.sql')]);
  // On Supabase the service_role already holds table privileges through the platform's default grants; the mock role has none.
  sql('grant select on public.bk_outbox to service_role'); sql('alter role service_role bypassrls');
  t.after(() => { try { sql(`drop database if exists ${DB}`, 'postgres'); } catch {} });
  sql(`insert into public.bk_businesses(slug,name,notifications_enabled,notify_email,require_consent,capacity,lead_minutes,horizon_days) values ('nd-shop','Nd Shop',true,'owner@nd.test',false,5,0,60);
       insert into public.bk_hours(business_id,dow,open_time,close_time) select id,g,'09:00','17:00' from public.bk_businesses, generate_series(0,6) g where slug='nd-shop';
       insert into public.bk_services(business_id,name,category,price_text,duration_min) select id,'Cut','Hair','$10',30 from public.bk_businesses where slug='nd-shop';`);
  const day = sql(`select (now() at time zone 'UTC')::date + 3`);
  // six genuine customer requests through the public function (as the anonymous role)
  for (let i = 1; i <= 6; i++) sql(`set role anon; set request.headers = '{"cf-connecting-ip":"203.0.113.${i}"}'; select public.bk_request_appointment('nd-shop','Cut','${day}','${String(8 + i).padStart(2, '0')}:00','Cust ${i}','c${i}@nd.test','40755501${String(i).padStart(2, '0')}','private note ${i}',true)`);
  const q = () => jrows('select id, to_email, subject, body, attempts, sent_at, last_error from public.bk_outbox order by created_at, to_email');
  let rows = q();
  assert.equal(rows.length, 12, 'one customer email + one owner email per request');
  assert.ok(rows.every((r) => !/private note/.test(r.body + r.subject)), 'customer notes never appear in email text');
  assert.ok(rows.every((r) => !/[\r\n]/.test(r.subject)));
  const env = { BK_EMAIL_PROVIDER: 'resend', BK_EMAIL_API_KEY: 'test-key-not-real', BK_EMAIL_FROM: 'bookings@example.test' };
  const calls = []; const okFetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200 }; };
  const wiring = (send, extra = {}) => ({
    send, ...extra,
    peek: async (n) => jrows(`select * from public.bk_outbox_peek(${n})`),
    claim: async (n) => jrows(`select * from public.bk_outbox_claim(${n})`),
    mark: async (id, ok, err) => { svc(`select public.bk_outbox_mark('${id}', ${ok}, ${err ? `'${err.replace(/'/g, "''")}'` : 'null'})`); },
    sentLast24h: async () => Number(svc(`select count(*) from public.bk_outbox where sent_at > now() - interval '24 hours'`)),
  });
  // 1. dry runs: many of them must leave attempts and sent_at untouched (the earlier claim-based dry run burned attempts)
  for (let i = 0; i < 7; i++) { const r = await runBatch(wiring(async () => { throw new Error('must not send'); }, { dryRun: true })); assert.equal(r.sent, 0); }
  rows = q(); assert.ok(rows.every((r) => r.attempts === 0 && !r.sent_at), 'seven dry runs changed nothing');
  assert.equal(calls.length, 0);
  // 2. real send through the provider shape, with a fake HTTP client; daily cap of 5 stops the batch
  const r1 = await runBatch(wiring(senderFromEnv(env, okFetch), { dailyCap: 5, batch: 20 }));
  assert.deepEqual([r1.sent, r1.failed], [5, 0]); assert.equal(calls.length, 5);
  assert.equal(calls[0].url, 'https://api.resend.com/emails'); assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key-not-real');
  const body0 = JSON.parse(calls[0].init.body); assert.deepEqual(Object.keys(body0).sort(), ['from', 'subject', 'text', 'to']); assert.ok(Array.isArray(body0.to) && body0.to.length === 1);
  const r2 = await runBatch(wiring(senderFromEnv(env, okFetch), { dailyCap: 5 })); assert.equal(r2.capped, true); assert.equal(calls.length, 5, 'cap holds across runs');
  // 3. provider outage: failures are recorded, retried, and stop after 5 attempts; nothing sensitive stored in last_error
  const down = senderFromEnv(env, async () => ({ ok: false, status: 503 }));
  for (let i = 0; i < 6; i++) { sql(`update public.bk_outbox set locked_until = null where sent_at is null`); await runBatch(wiring(down, { dailyCap: 1000 })); }
  rows = q(); const left = rows.filter((r) => !r.sent_at);
  assert.equal(left.length, 7); assert.ok(left.every((r) => r.attempts === 5 && r.last_error === 'resend 503'), JSON.stringify(left[0]));
  assert.ok(!JSON.stringify(rows).includes('test-key-not-real'));
  // 4. a sender with no configuration refuses to start, so nothing is claimed
  assert.throws(() => senderFromEnv({ BK_EMAIL_PROVIDER: 'resend' }), /NOT_CONFIGURED/);
  // 5. the sender functions are not callable by anon or signed-in users
  for (const role of ['anon', 'authenticated']) for (const f of ['bk_outbox_peek(5)', 'bk_outbox_claim(5)']) {
    let denied = false; try { sql(`set role ${role}; select * from public.${f}`); } catch { denied = true; } assert.ok(denied, `${role} must not call ${f}`);
  }
});
