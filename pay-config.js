// Public, non-secret settings. Leave empty until the matching backend (Supabase Edge Function) is deployed and approved.
// apiBase: invoice payments.    Example: "https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/paypal-payments"
// bookingApiBase: booking deposits.  Example: "https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/bk-payments"
// NEVER put a PayPal client secret, webhook id or any key in this file: it is public.
window.SITESPRING_PAYMENTS_CONFIG = { apiBase: "", bookingApiBase: "" };
