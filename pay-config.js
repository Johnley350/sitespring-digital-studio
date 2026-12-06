// Public, non-secret setting. Leave apiBase empty until the PayPal backend (Supabase Edge Function) is deployed.
// Example after deployment: "https://jyzogizsoobgoipsuxkm.supabase.co/functions/v1/paypal-payments"
// NEVER put a PayPal client secret, webhook id or any key in this file: it is public.
window.SITESPRING_PAYMENTS_CONFIG = { apiBase: "" };
