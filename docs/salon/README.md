# Lumen & Lace Salon demo (fictional)
Location: `demo/salon/` (index.html, styles.css, script.js). Open at `/demo/salon/index.html` once deployed. Built with plain HTML/CSS/JS: no framework, no external fonts, scripts or images, no tracking, no cost.

## What really works
Responsive layout (checked at 320/390/768/1280 px), mobile menu, service category tabs (keyboard accessible; all categories stay visible without JavaScript), gallery with accessible enlarge dialog, client-side form validation (required fields, email format, no past dates), skip link, landmarks, focus styles, reduced-motion support, sticky call-to-action on phones, SEO basics (title, description, Open Graph, structured data), strict Content-Security-Policy.

## Demo-only (NOT real)
- **The appointment form sends nothing.** It validates, then shows a message saying no request was sent and no appointment was made. There is no booking calendar, email delivery, SMS, or database behind it.
- Business name, address, phone, email, hours, prices and services are fictional samples (example.com email, 555-01xx phone).
- Gallery images are drawn illustrations, not photos.
- No reviews or testimonials are shown on purpose (invented reviews would be misleading).
- `noindex` is set so this fictional business does not appear in search results.

## To turn it into a real client site
1. Replace all sample text, prices, hours, address, phone with the client's real details; remove the demo bar and "(Demo)" labels.
2. Replace illustrations with the client's own photos (with alt text); add real, client-approved reviews only.
3. Connect the form to a real destination. Free options to choose from per client: a form-to-email service on its free tier (check current limits and privacy terms), or the client's existing booking tool linked by button. Add a privacy note describing what is collected. Do not claim "booked" unless a real booking system confirms it.
4. Remove `noindex`, set a real canonical URL and real structured-data details (or remove the JSON-LD block).
5. Re-run the checks (mobile, form, accessibility, links) before launch.
