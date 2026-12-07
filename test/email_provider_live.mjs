// REAL email check, run by YOU on YOUR computer. It sends exactly ONE test message through the provider you chose, to an address YOU name.
// It sends nothing unless you pass --send. It never reads the booking database and never touches customers.
//
//   BK_EMAIL_PROVIDER=resend BK_EMAIL_API_KEY=... BK_EMAIL_FROM="Bookings <bookings@yourdomain.com>" \
//     node test/email_provider_live.mjs you@yourmailbox.com            (shows what it WOULD send, sends nothing)
//   ... node test/email_provider_live.mjs you@yourmailbox.com --send   (sends one real test email)
//
// For Resend you may also use the provider's own test addresses: delivered@resend.dev, bounced@resend.dev, complained@resend.dev.
// "Accepted by the provider" is NOT "delivered to an inbox": open your mailbox and look (and check the spam folder). The key is read from the environment and never printed.
import { senderFromEnv } from '../supabase/functions/bk-send-notifications/core.mjs';

export async function run({ env, argv, fetchFn = fetch, log = console.log }) {
  const to = argv.find((a) => !a.startsWith('--')); const send = argv.includes('--send');
  if (!to || !/^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"']{2,}$/.test(to)) { log('Give ONE recipient address, e.g.: node test/email_provider_live.mjs you@example.com [--send]'); return false; }
  let sender; try { sender = senderFromEnv(env, fetchFn); } catch { log('Not configured: set BK_EMAIL_PROVIDER (resend or brevo), BK_EMAIL_API_KEY and BK_EMAIL_FROM in your environment first.'); return false; }
  const msg = { id: 'live-test-' + Date.now(), to, subject: 'SiteSpring booking email test', text: 'This is a one-off test from SiteSpring\'s booking email sender.\nIf you can read this in your inbox (not spam), sending works end to end for this address.\nNo customer data is in this message.' };
  log(`Provider: ${env.BK_EMAIL_PROVIDER}   From: ${env.BK_EMAIL_FROM}   To: ${to}`);
  if (!send) { log('DRY RUN: nothing was sent. Add --send to send this one test message.'); return true; }
  try { await sender(msg); log('The provider ACCEPTED the message. That is not delivery: now check the mailbox (and spam) for "' + msg.subject + '".'); return true; }
  catch (e) { log('The provider REFUSED the message (' + String(e.message).slice(0, 100) + '). Common causes: wrong key, sender address/domain not verified yet, or a recipient not allowed on a trial plan.'); return false; }
}
if (import.meta.url === `file://${process.argv[1]}`) process.exit((await run({ env: process.env, argv: process.argv.slice(2) })) ? 0 : 1);
