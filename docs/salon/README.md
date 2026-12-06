# Lumen & Lace Salon demo (fictional)
Location: `demo/salon/` (index.html, styles.css, script.js). Open at `/demo/salon/index.html` once deployed. Built with plain HTML/CSS/JS: no framework, no external fonts, scripts or images, no tracking, no cost.

## What really works
Responsive layout (checked at 320/390/768/1280 px), mobile menu, service category tabs (keyboard accessible; all categories stay visible without JavaScript), gallery with accessible enlarge dialog, client-side form validation (required fields, email format, no past dates), skip link, landmarks, focus styles, reduced-motion support, sticky call-to-action on phones, SEO basics (title, description, Open Graph, structured data), strict Content-Security-Policy.

## Booking system
The appointment form is now a real request system backed by Supabase (see `docs/booking/MULTI_TENANT.md`). **It only works after the booking migration is applied and the site is deployed; until then the form says booking is unavailable and nothing is submitted.** It saves PENDING requests for the admin to approve, reject or reschedule. It does not send emails or texts, and no real salon will act on requests.

## Demo-only (NOT real)
- Business name, address, phone, email, hours, prices and services are fictional samples (example.com email, 555-01xx phone).
- Gallery images are drawn illustrations, not photos.
- No reviews or testimonials are shown on purpose (invented reviews would be misleading).
- `noindex` is set so this fictional business does not appear in search results.

## To turn it into a real client site
1. Replace all sample text, prices, hours, address, phone with the client's real details; remove the demo bar and "(Demo)" labels.
2. Replace illustrations with the client's own photos (with alt text); add real, client-approved reviews only.
3. Point the booking form at the client's own Supabase project (or other real destination), set real hours/services/capacity, and add notification of customers (not included yet). Add a privacy note describing what is collected. Do not claim "booked" unless the salon has actually confirmed it.
4. Remove `noindex`, set a real canonical URL and real structured-data details (or remove the JSON-LD block).
5. Re-run the checks (mobile, form, accessibility, links) before launch.
