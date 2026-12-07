// Supabase Edge Function: bk-send-notifications.  NOT DEPLOYED. Deploying it and choosing an email provider need the Founder's approval.
// Drains the booking email queue (public.bk_outbox) through one provider. Required secrets (Supabase > Edge Functions > Secrets):
//   BK_EMAIL_PROVIDER = resend | brevo     BK_EMAIL_API_KEY     BK_EMAIL_FROM  (a sender address you have verified with the provider)
//   BK_CRON_SECRET    = a long random string; the scheduler must send it as the x-cron-secret header
// Optional: BK_EMAIL_FROM_NAME, BK_EMAIL_DAILY_CAP (default 90, keeps you inside free plans), BK_EMAIL_DRY_RUN=true (send nothing)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically; the service role key never leaves the function.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { runBatch, senderFromEnv } from './core.mjs';

// Compare the secrets by their SHA-256 digests, byte by byte without early exit, so response time does not leak how much matched.
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('BK_CRON_SECRET');
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (!secret || secret.length < 24 || !(await sameSecret(req.headers.get('x-cron-secret') || '', secret))) return new Response('forbidden', { status: 403 });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const dryRun = Deno.env.get('BK_EMAIL_DRY_RUN') === 'true';
  let send;
  try { send = dryRun ? async () => {} : senderFromEnv(Deno.env.toObject()); } catch { return new Response(JSON.stringify({ error: 'email provider is not configured' }), { status: 503 }); }
  const result = await runBatch({
    dryRun, dailyCap: Number(Deno.env.get('BK_EMAIL_DAILY_CAP') || 90), send,
    peek: async (n: number) => { const r = await sb.rpc('bk_outbox_peek', { p_limit: n }); if (r.error) throw new Error(r.error.message); return r.data || []; },
    claim: async (n: number) => { const r = await sb.rpc('bk_outbox_claim', { p_limit: n }); if (r.error) throw new Error(r.error.message); return r.data || []; },
    mark: async (id: string, ok: boolean, err?: string) => { await sb.rpc('bk_outbox_mark', { p_id: id, p_ok: ok, p_error: err ?? null }); },
    sentLast24h: async () => { const r = await sb.from('bk_outbox').select('id', { count: 'exact', head: true }).gte('sent_at', new Date(Date.now() - 864e5).toISOString()); return r.count || 0; },
  });
  return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } });   // counts only, never message content
});
