# Lumen & Lace booking (demo)

The salon demo's booking form is now the first client of the SiteSpring multi-client booking platform (business slug `lumen-lace`).
See **docs/booking/MULTI_TENANT.md** for architecture, isolation and test evidence, and **docs/booking/ONBOARD_CLIENT.md** for adding new clients.

Customer flow, honest-failure behavior (no confirmation unless the server returns a reference code), and limits (no email/SMS, demo-data privacy, fixed sample hours) are unchanged. Status: **migration not applied, nothing deployed**: until it is, the form says "Online booking is not available right now. Nothing was submitted."
