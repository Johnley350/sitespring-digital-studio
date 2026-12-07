# Onboarding a new client to the booking platform (repeatable, about 10 minutes)

Prerequisite: the booking migrations are applied (see `LAUNCH_CHECKLIST.md`). Every change to the live system needs the Founder's approval.

1. **Create the business** in `admin.html` > Businesses > **+ New business**. Enter name, a web name (lowercase letters, numbers, dashes: it can never change), time zone, how many customers they can serve at once, and the services (one per line: `Category | Name | Price | Minutes`). Hours start Monday to Friday 9:00 to 17:00; the owner can change them.
   The screen shows a **one-time owner invitation code** (expires in 14 days). No email is sent.
2. **Create the owner's login** in Supabase (Authentication > Users > Add user). Never give them the admin role. Tell them their address (`portal.html`) and give them the code privately.
3. **The owner signs in** to the portal, enters the code in the box at the bottom of the page, and opens **Manage business** to set: hours, services and prices, a notification email, the privacy notice link, and (recommended) Account security > two-factor.
4. **Give the client a booking link** (works immediately): `book.html?b=their-web-name`. Or **embed the widget** on the client's website: Manage business > Website embed shows the exact snippet for their web name (`docs/booking/README.md` explains the CSP rules). Remove `data-bk-demo` if you copied the demo markup.
5. **Test with ZZ_TEST data**: request an appointment on the client's site, approve and reschedule it in the portal, check another client's account cannot see it, then erase the test record (Privacy tools).
6. **Tell the owner plainly**: requests are not confirmed until they approve; customers are emailed only if email notifications have been set up (`NOTIFICATIONS.md`); they are responsible for their privacy notice (`PRIVACY_NOTICE_TEMPLATE.md`).

Adding staff: owner > Manage business > Team > Create invitation code; the staff member signs in with their own account and enters it. Removing staff: same screen.
Pausing a client: Founder > Businesses > Settings > Status: Paused. The form stops accepting requests immediately.
Alternative for scripted setups: `supabase/templates/onboard_business.sql` (SQL editor), then add the owner by invitation or `bk_add_member`.

## Legal pages step (added)
1. `node scripts/build_business_legal.mjs --init <web-name>` creates `legal/<web-name>.json` (blank, not approved).
2. Fill it in with the owner (every field is explained by `--check-example`).
3. `... legal/<web-name>.json --draft` for review; the owner and their lawyer approve; the owner sets `approved: true`.
4. `... legal/<web-name>.json` builds the final pages (refuses if anything is missing); commit, merge and deploy, then enter the printed links in Manage business, Settings. See `LEGAL_PAGES_AND_APPROVALS.md`.
