# SiteSpring roadmap (active)

Last updated: 2026-12-07. This replaces any earlier plan that covered PayPal or the booking module.

## Scope

SiteSpring offers six services, and this roadmap covers only those:

1. Website Builder
2. Logo Maker
3. Website Design
4. Brand Kit
5. SEO Tools
6. Social Media Design

One shared system serves all six: one account system, one dashboard, shared projects, shared files, one design system, and reusable JavaScript components. No separate application is built per service.

## Out of scope

- **PayPal: withdrawn 2026-12-07.** Nothing is developed, debugged, integrated or tested for PayPal. See `docs/PAYPAL_WITHDRAWAL.md` for the dependency register.
- **Booking module: frozen.** It is not one of the six services. Its code stays in the repository and its non-PayPal tests stay in the regression run. No new booking work is planned. Its deposit path depended on PayPal, so it is withdrawn with PayPal.
- **Other payment providers: none.** Adding one needs the Founder's approval first.

## Approvals the Founder must give (nothing below is done without them)

- Applying any migration to production. Only the eight recorded migrations are applied, and the pre-history baseline is recorded but not run.
- Applying the six-service catalog migration (deactivates the other services in the catalog; no rows deleted).
- Deploying anything, including the website.
- Any paid service, or any change to the Supabase plan.
- Enabling leaked-password protection in Supabase Auth (a dashboard setting).

## Milestones

| # | Milestone | Status |
|---|-----------|--------|
| A | Repository and database audit | Done. Recorded migrations verified byte-for-byte; scratch rebuild matches production fingerprint. |
| B | Backend fixes | RLS performance fix prepared and tested (`20261212000000`, not applied). PayPal withdrawn. |
| C | Six services built and integrated | In progress (see the commit history on `salon-booking`). |
| D | Shared dashboard, accounts, project workflow | Not started. Existing Founder dashboard (`admin.html`) is the base. |
| E | Website design and responsive experience | Not started for the six-service pages. |
| F | Tests for each service and together | Regression run: 24 active suites (PayPal suites withdrawn). |
| G | Launch checklist | Not started. |
