// SiteSpring booking email sender: pure logic (no network of its own; the HTTP client, database and clock are injected).
// Reads the queue the database fills (bk_outbox), sends each message through ONE configured email provider, records the result.
// It sends only what the database queued. It never builds recipients or text from request input.
const ADDR = /^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"']{2,}$/;

export function resendSender({ apiKey, from, fetchFn = fetch }) {
  return async ({ id, to, subject, text }) => {
    // Idempotency-Key (Resend keeps it 24 hours): if the message was accepted but our "sent" mark was lost, a retry of the SAME queue row is not sent twice.
    const r = await fetchFn('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(id ? { 'Idempotency-Key': 'bk-outbox-' + String(id).slice(0, 200) } : {}) },
      body: JSON.stringify({ from, to: [to], subject, text }) });
    if (!r.ok) throw new Error(`resend ${r.status}`);
  };
}
export function brevoSender({ apiKey, fromEmail, fromName, fetchFn = fetch }) {
  return async ({ to, subject, text }) => {
    const r = await fetchFn('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email: fromEmail, name: fromName }, to: [{ email: to }], subject, textContent: text }) });
    if (!r.ok) throw new Error(`brevo ${r.status}`);
  };
}
export function senderFromEnv(env, fetchFn = fetch) {
  const p = (env.BK_EMAIL_PROVIDER || '').toLowerCase();
  if (p === 'resend') { if (!env.BK_EMAIL_API_KEY || !env.BK_EMAIL_FROM) throw new Error('NOT_CONFIGURED'); return resendSender({ apiKey: env.BK_EMAIL_API_KEY, from: env.BK_EMAIL_FROM, fetchFn }); }
  if (p === 'brevo') { if (!env.BK_EMAIL_API_KEY || !env.BK_EMAIL_FROM) throw new Error('NOT_CONFIGURED'); return brevoSender({ apiKey: env.BK_EMAIL_API_KEY, fromEmail: env.BK_EMAIL_FROM, fromName: env.BK_EMAIL_FROM_NAME || 'Appointments', fetchFn }); }
  throw new Error('NOT_CONFIGURED');
}

/** One run. claim(limit) -> rows; mark(id, ok, error); send({to,subject,text}); sentLast24h() -> number.
 *  dryRun: nothing is sent and nothing is marked (rows stay queued). dailyCap protects free-plan limits. */
export async function runBatch({ claim, peek, mark, send, sentLast24h, dryRun = false, dailyCap = 90, batch = 20 }) {
  const out = { claimed: 0, sent: 0, failed: 0, skipped: 0, capped: false, dryRun };
  if (dryRun) { if (typeof peek !== 'function') throw new Error('dry run needs a read-only peek (claim would use up send attempts)'); const rows = await peek(batch); out.claimed = rows.length; out.skipped = rows.length; return out; }   
  const used = await sentLast24h(); let room = Math.max(0, dailyCap - used);
  if (room === 0) { out.capped = true; return out; }
  const rows = await claim(Math.min(batch, room)); out.claimed = rows.length;
  for (const m of rows) {
    if (room === 0) { out.capped = true; break; }
    if (typeof m.to_email !== 'string' || !ADDR.test(m.to_email) || /[\r\n]/.test(m.subject || '')) { await mark(m.id, false, 'invalid message'); out.failed++; continue; }
    try { await send({ id: m.id, to: m.to_email, subject: m.subject, text: m.body }); await mark(m.id, true); out.sent++; room--; }
    catch (e) { await mark(m.id, false, String((e && e.message) || e).slice(0, 200)); out.failed++; }
  }
  return out;
}
