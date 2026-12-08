// DEMO BUILD. This public site runs on sample data kept in each visitor's browser (see app/js/demo/demo-backend.js).
// It is not connected to any Supabase project. The demo backend refuses any address that is not a demo: address.
window.SITESPRING_SUPABASE_CONFIG = {
  url: "demo://sitespring-demo",
  anonKey: "demo-only"
};
