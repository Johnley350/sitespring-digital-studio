# Launch checklist: every approval and manual step, in order

Nothing below has been done. Each numbered item that changes the live database, the live site, an account or a setting needs the Founder's separate "yes". Free tools only; none of these steps requires paying for anything unless noted.

## A. Before the database changes
1. **Host the login library yourself** (supply-chain safety). On your computer: `node scripts/vendor-supabase-js.mjs`, then `node scripts/vendor-supabase-js.mjs --check`, commit the result to `salon-booking`. Steps: `docs/booking/SUPPLY_CHAIN.md`. Needs npm access, which my sandbox does not have.
2. **Check the Supabase plan.** Free projects can pause after a period of inactivity, which would take every client's booking form offline. Decide whether that is acceptable before selling this. (I could not read the plan from here.)
3. **Take a backup.** Admin > Backup (downloads your CRM data) and, in Supabase, note the current migration list.

## B. Database (Founder approval for EACH)
4. **Apply `supabase/migrations/20261208_booking_multitenant.sql`** (creates the booking tables, Lumen & Lace demo business). Additive. It touches no CRM/invoice/payment/PayPal object (proven by the fingerprint test).
5. **Apply `supabase/migrations/20261209_booking_phase2.sql`** (always AFTER step 4, never the reverse; phase 1 now refuses to run over phase 2). Additive. Replaces three phase-1 functions (public catalog, request, slot calculation) and adds the Founder overview function and two indexes.
6. **Live isolation test** with throwaway data: create two test businesses and two test users, confirm A cannot see B's bookings, then remove the test data. (I will run this with you; it needs 4 and 5 first.)
7. **Rollback if needed:** `supabase/rollback/` (phase 2 only, or everything). Both permanently delete booking data: export first once real clients exist.

## C. Accounts and security settings (Supabase dashboard, Founder only)
8. **Turn OFF public sign-ups** (Authentication > Providers/Settings). Owners are created by you; invitation codes handle staff.
9. **Create the first owner's account** (Authentication > Users > Add user). Never give anyone the admin role except yourself.
10. **Turn ON multi-factor (TOTP)** if offered on your plan, then each owner enables it in the portal under Account security. Also enable the strongest password rules your plan allows. (Portal 2-step screens are untested against live Supabase.)
11. **Consider requiring 2-step for the Founder login** (optional database rule; ask me to prepare it).

## D. Site (Founder approval)
12. **Merge `salon-booking` into `main`.** GitHub Pages then deploys it. The salon demo and portal go live. Do this only after 4 to 6 so the form has a database behind it.
13. **After deploying**: submit one ZZ_TEST booking on the demo, approve it in the portal, confirm, delete it.

## E. Email (optional but expected by clients; see `NOTIFICATIONS.md`)
14. Choose a free provider (Resend or Brevo), create the account yourself, verify a sending address or domain.
15. Add the secrets in Supabase (Edge Functions > Secrets): provider, API key, from address, a cron secret. Never paste them into chat.
16. Deploy the `bk-send-notifications` function, then schedule it (every 5 minutes) with the steps in the notifications guide.
17. Run it once in dry-run mode, then switch one business's "Queue email notifications" on, and send yourself a test booking.

## F. Per client
18. Founder > Businesses > New business (one form). Give the client the one-time owner code.
19. **Privacy gate (enforced by the database):** a business that asks customers to agree to a privacy notice stays CLOSED to the public (form shows 'not available', requests are refused) until it has an https privacy notice link. This includes the demo salon (`lumen-lace`): set its link in Manage business, Settings, or it will show as closed. The Founder 'All businesses' overview lists 'no privacy notice link' as a setup gap.
19b. The client sets: privacy notice link, terms link, their notification email, hours, services and prices (Manage business).
20. Paste the embed snippet on their site. Test with a ZZ_TEST request. See `ONBOARD_CLIENT.md`.
21. **Client decisions I cannot make for them (OWNER DECISION):** privacy notice text, terms, how long to keep records (they can erase from Privacy tools), who may be staff.

## G. What I recommend before selling widely
- Email verification of the customer's address and a CAPTCHA (Cloudflare Turnstile has a free plan). Both need external accounts and a small follow-up build.
- A written agreement with each client about data responsibility (they are the data owner; SiteSpring hosts it). Have a lawyer review.


## Launch-prep documents (7 Dec 2026)
Read in this order: `FINAL_LAUNCH_REPORT.md`, `PRODUCTION_APPLY_RUNBOOK.md`, `SUPABASE_SECURITY_CHECKLIST.md`, `BUSINESS_LEGAL_INFO_REQUIRED.md`, `EMAIL_PROVIDER_REQUIREMENTS.md`, `MERGE_AND_DEPLOY_CHECKLIST.md`.
New owner tools: change password (Security tab) and one-customer data download (Privacy tab). After the merge the demo salon is wired to the real database and stays closed until a real privacy link is set.
