# Onboarding a new client to the booking platform

Every step that changes the live database or site needs the Founder's approval first.

1. **Create the owner login** in Supabase (Authentication > Users). Never give the user the admin role.
2. **Create the business and its members (Founder only; owners cannot manage members)**: copy `supabase/templates/onboard_business.sql`, fill in slug, name, timezone, hours, services, owner email, and run it.
3. **Add the widget to the client's site**: copy the form from `docs/booking/widget-example.html`, set `data-bk-business="client-slug"` (remove `data-bk-demo`), load `supabase-config.js` then `booking-widget.js`, and style it (`booking-widget.css` variables). The service list fills itself from the business's own data.
4. **CSP**: the page's Content-Security-Policy must allow `connect-src https://*.supabase.co`.
5. **Give the owner** the portal address (`portal.html`) and their login.
6. **Test with ZZ_TEST data**: submit a request, approve and reschedule it in the portal, confirm another client's account cannot see it, then delete the test row.
7. **Customer communication**: tell the owner customers are not notified automatically.

Pausing a client: set `status = 'paused'` on their business (Founder only) and the public form stops accepting requests immediately.
