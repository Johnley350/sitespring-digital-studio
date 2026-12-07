// Supabase Edge Function entry (Deno): booking deposits with PayPal. NOT DEPLOYED. Needs the Founder's approval and PayPal SANDBOX credentials first.
// Secrets are set in Supabase (Edge Functions > Secrets) by the Founder, never in git or chat:
//   PAYPAL_ENV = sandbox            (live additionally needs PAYPAL_LIVE_CONFIRM = YES_I_APPROVE_LIVE_PAYMENTS: a separate, explicit go-live decision)
//   SITE_URL   = https://johnley350.github.io/sitespring-digital-studio
//   PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID            (the default PayPal account)
//   PAYPAL_CLIENT_ID__SALONB, PAYPAL_CLIENT_SECRET__SALONB, PAYPAL_WEBHOOK_ID__SALONB   (one set per business that uses its own PayPal account; name = bk_pay_settings.pay_account upper-cased)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically. Deploy with verify_jwt = false (customers and PayPal send no Supabase JWT;
// every route validates itself, and /refund verifies the signed-in user itself).
// Webhook URLs:  .../functions/v1/bk-payments/webhook            (default account)   .../functions/v1/bk-payments/webhook/<account>   (other accounts)
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createHandler } from "./core.mjs";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const must = <T>(r: { data: T; error: any }) => { if (r.error) throw new Error(r.error.message); return r.data; };
const fn = async (name: string, args: Record<string, unknown>) => must(await sb.rpc(name, args));

const db = {
  pay: (t: string) => fn("bk_pay_get", { p_token: t }),
  orderCreated: (t: string, o: string) => fn("bk_pay_order_created", { p_token: t, p_order_id: o }),
  order: (o: string) => fn("bk_pay_order", { p_order_id: o }),
  fail: (o: string, n: string) => fn("bk_pay_fail", { p_order_id: o, p_note: n }),
  record: (o: string, c: string, cents: number, cur: string) => fn("bk_pay_record", { p_order_id: o, p_capture_id: c, p_amount_cents: cents, p_currency: cur }),
  canRefund: (u: string, a: boolean, p: string) => fn("bk_pay_can_refund", { p_user: u, p_is_admin: a, p_payment: p }),
  refundReserve: (p: string, c: number | null) => fn("bk_pay_refund_reserve", { p_payment: p, p_amount_cents: c }),
  refundRecorded: (cap: string, rid: string, c: number) => fn("bk_pay_refund_recorded", { p_capture_id: cap, p_refund_id: rid, p_amount_cents: c }),
  refundRelease: (p: string, c: number) => fn("bk_pay_refund_release", { p_payment: p, p_amount_cents: c }),
  // true = process it. A redelivery of an event that previously FAILED or never finished is processed again (every step is idempotent).
  insertEvent: async (e: any) => {
    const r = await sb.from("bk_paypal_events").insert(e);
    if (!r.error) return true;
    if (r.error.code !== "23505") throw new Error(r.error.message);
    const ex = must(await sb.from("bk_paypal_events").select("status").eq("event_id", e.event_id).maybeSingle());
    if (ex && ["failed", "received"].includes(ex.status)) { must(await sb.from("bk_paypal_events").update({ status: "received", note: "retry" }).eq("event_id", e.event_id)); return true; }
    return false;
  },
  updateEvent: async (id: string, p: any) => { must(await sb.from("bk_paypal_events").update({ ...p, processed_at: new Date().toISOString() }).eq("event_id", id)); },
};
// The signed-in user is verified by Supabase Auth itself (never decoded by hand). Admin = app_metadata.role === 'admin', like public.is_admin().
const auth = {
  getUser: async (jwt: string) => {
    const r = await sb.auth.getUser(jwt);
    if (r.error || !r.data?.user) return null;
    return { id: r.data.user.id, isAdmin: (r.data.user.app_metadata as any)?.role === "admin" };
  },
};
const keys = ["PAYPAL_ENV", "SITE_URL", "PAYPAL_LIVE_CONFIRM"];
const env: Record<string, string | undefined> = Object.fromEntries(keys.map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(Deno.env.toObject())) if (/^PAYPAL_(CLIENT_ID|CLIENT_SECRET|WEBHOOK_ID)(__[A-Z0-9]{1,24})?$/.test(k)) env[k] = v;
const app = createHandler({ env, fetch, db, auth });

let origin = ""; try { origin = new URL(env.SITE_URL || "").origin; } catch { /* not configured */ }
const cors = { "Access-Control-Allow-Origin": origin || "null", "Access-Control-Allow-Headers": "content-type, authorization", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Vary": "Origin" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const u = new URL(req.url);
  const parts = u.pathname.split("/").filter(Boolean); const i = parts.lastIndexOf("bk-payments");
  const route = parts[i + 1] || ""; const account = parts[i + 2];
  const headers: Record<string, string> = {}; req.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  const out = await app.handle({ method: req.method, route, account, query: Object.fromEntries(u.searchParams), headers, rawBody: req.method === "POST" ? await req.text() : "" });
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
