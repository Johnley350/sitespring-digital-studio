# Lumen & Lace booking system (demo): how it works and what is needed

## Status
Code is written and tested locally. **The database migration is NOT applied and nothing is deployed to production yet.** Until the migration is applied, the salon form tells visitors "Online booking is not available right now. Nothing was submitted." and the admin hides the Salon bookings page. Nothing fake is ever shown as submitted.

## Customer flow (demo/salon/index.html)
1. Services and prices are listed on the page and in the booking form.
2. Visitor picks a service and a date. The page asks the server which start times are open (30-minute grid, Tue-Fri 9-7, Sat 8-4, 2 appointments at a time, 60-minute lead time, up to 60 days ahead).
3. Visitor chooses a time and enters name, phone and email (notes optional) and submits.
4. The server re-checks everything and saves a **pending** request. The confirmation on screen is shown only if the server returns a reference code, and it says clearly that the appointment is **not confirmed yet**.

## Admin flow (admin.html > Salon bookings)
Lists all requests with customer name, phone, email, service, date, time, notes and status. Filter by status. Actions: Approve, Reject, Reschedule (shows only open times, ignores the appointment itself), Complete, Cancel. Statuses: pending, approved, rescheduled, rejected, cancelled, completed. Rejected/cancelled/completed are final.

## Security design
- Visitors (anon) cannot read or write the appointments table. They can call only `salon_available_slots` (returns times, no personal data) and `salon_request_appointment` (validates and inserts a pending request).
- Admin actions go through `salon_admin_set_status` and `salon_admin_reschedule`, which check the admin role on the server. Direct table edits are not granted.
- Server-side validation: name, email, phone, notes length, active service, open day/hours, 30-minute grid, no past dates, no double booking (serialized with a lock), at most 3 pending requests per email, at most 100 pending in total (spam ceiling), honeypot field on the form.
- No secrets in the page: it uses only the public project URL and anon key already in `supabase-config.js`.

## Not included / limits (honest list)
- **No automatic emails or texts.** Customers are not notified of approval, rejection or rescheduling; the admin must contact them by phone/email. Adding automatic email needs a mail service (free tiers exist but need setup and your approval).
- Anyone can submit requests, so the pending cap and per-email limit are the only spam defense (no CAPTCHA). Because this is a public demo that stores visitor contact details, the page tells visitors to use sample details. Decide a retention rule and delete old requests regularly (admin can delete rows; OWNER DECISION).
- Hours, capacity and durations are fixed in the migration (edit the SQL or the salon_hours / salon_services tables to change them).
- This is a demo for a fictional salon. A real client would need its own database/project or a separate configuration, real hours/services, and a notification method.

## Apply and deploy (needs your approval at each step)
1. Review `supabase/migrations/20261208_salon_booking.sql`.
2. Approve applying it to project jyzogizsoobgoipsuxkm (additive: 3 tables, 4 functions; no existing data touched).
3. Approve merging branch `salon-booking` into `main` (GitHub Pages deploys it).
4. Test with a ZZ_TEST booking on the live site, approve/reschedule it in Admin, then delete the test row.
