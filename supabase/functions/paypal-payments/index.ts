// Supabase Edge Function entry (Deno). NOT DEPLOYED. Secrets are set with `supabase secrets set` (never in git):
// PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_WEBHOOK_ID, PAYPAL_ENV (sandbox|live), SITE_URL, PAYPAL_LIVE_CONFIRM (live only)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by Supabase to Edge Functions.
// Deploy with verify_jwt = false (PayPal and customers do not send a Supabase JWT); every route validates itself.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { createHandler } from "./core.mjs";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const must = <T>(r: { data: T; error: any }) => { if (r.error) throw new Error(r.error.message); return r.data; };

const db = {
  getInvoiceByToken: async (t: string) => must(await sb.from("invoices").select("id,invoice_number,amount,status,kind").eq("pay_token", t).maybeSingle()),
  getOrder: async (id: string) => must(await sb.from("paypal_orders").select("*").eq("order_id", id).maybeSingle()),
  insertOrder: async (o: any) => { must(await sb.from("paypal_orders").insert(o)); },
  updateOrder: async (id: string, status: string) => { must(await sb.from("paypal_orders").update({ status, updated_at: new Date().toISOString() }).eq("order_id", id)); },
  // true = process it. A redelivery of an event that previously FAILED or never finished is processed again
  // (record_online_payment is idempotent); a finished event is skipped.
  insertEvent: async (e: any) => {
    const r = await sb.from("paypal_webhook_events").insert(e);
    if (!r.error) return true;
    if (r.error.code !== "23505") throw new Error(r.error.message);
    const ex = must(await sb.from("paypal_webhook_events").select("status").eq("event_id", e.event_id).maybeSingle());
    if (ex && ["failed", "received"].includes(ex.status)) { must(await sb.from("paypal_webhook_events").update({ status: "received", note: "retry" }).eq("event_id", e.event_id)); return true; }
    return false;
  },
  updateEvent: async (id: string, p: any) => { must(await sb.from("paypal_webhook_events").update({ ...p, processed_at: new Date().toISOString() }).eq("event_id", id)); },
  recordOnlinePayment: async (a: any) => must(await sb.rpc("record_online_payment", { p_invoice_id: a.invoice_id, p_order_id: a.order_id, p_capture_id: a.capture_id, p_amount: a.amount, p_currency: a.currency, p_event_id: a.event_id })),
};
const env = Object.fromEntries(["PAYPAL_CLIENT_ID","PAYPAL_CLIENT_SECRET","PAYPAL_WEBHOOK_ID","PAYPAL_ENV","SITE_URL","PAYPAL_LIVE_CONFIRM"].map((k) => [k, Deno.env.get(k)]));
const app = createHandler({ env, fetch, db });
// Browsers send Origin WITHOUT a path, so reduce SITE_URL (which has the /sitespring-digital-studio path) to its origin.
let origin = ""; try { origin = new URL(env.SITE_URL || "").origin; } catch { /* not configured */ }
const cors = { "Access-Control-Allow-Origin": origin || "null", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Vary": "Origin" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const u = new URL(req.url);
  const route = u.pathname.split("/").filter(Boolean).pop() || "";
  const headers: Record<string, string> = {}; req.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
  const out = await app.handle({ method: req.method, route, query: Object.fromEntries(u.searchParams), headers, rawBody: req.method === "POST" ? await req.text() : "" });
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
