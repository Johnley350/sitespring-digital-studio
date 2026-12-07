# Supabase security configuration checklist

STATUS: **not applied.** I have not opened or changed any Supabase setting. Each item needs you to look at the live dashboard (I will not guess), decide, and tell me. "Source" says how much I could confirm: **docs** = stated on Supabase's own documentation pages (read 2026-12-07); **not verified** = I could not confirm the exact menu name or plan requirement, so check the screen yourself.

## A. Your own Supabase account (before anything else)
| # | Setting | Where | Source |
|---|---|---|---|
| A1 | Turn on MFA for **your Supabase account**. If you sign in with GitHub, turn on 2FA on GitHub too | Supabase account preferences / GitHub settings | docs (production checklist) |
| A2 | Add a second owner to the organization (so you cannot be locked out) | Organization, Team | docs |
| A3 | Enforce MFA for all organization members | Organization settings | docs: **needs Pro/Team/Enterprise and organization-owner role** |

## B. Authentication (Dashboard, Authentication)
The platform design: **business owners and staff do not self-register.** You create their accounts; staff join with one-time invitation codes.
| # | Setting | Value | Where | Source |
|---|---|---|---|---|
| B1 | **Allow new users to sign up** | **OFF** | Authentication, Providers (general options) | docs (exact label) |
| B2 | **Confirm Email** | ON | Authentication, Providers, Email | docs |
| B3 | **Allow anonymous sign-ins** | OFF | Authentication, Providers | docs (exact label) |
| B4 | **Allow manual linking** | OFF | Authentication, Providers | docs (exact label) |
| B5 | Minimum password length | 12 or more; also require mixed characters | Authentication, Providers, Email | docs: location confirmed; the portal's own Change password form enforces 12 |
| B6 | Leaked-password protection | ON if offered | same page | docs: **requires Pro plan or above**. On Free it is unavailable: say so rather than assuming it is on |
| B7 | OTP expiry | 3600 seconds or lower | Authentication settings | docs |
| B8 | Test phone numbers | none present | Authentication settings | docs |
| B9 | MFA (TOTP) for app users | Make sure TOTP enrolment is enabled for the project; then every owner and staff member enrols in the portal under Account security | Authentication settings | **not verified** (exact label). The portal's enrol and challenge screens are tested only against a stand-in; the live isolation test must include one real enrol and challenge |
| B10 | **Custom SMTP** for Auth emails | Needed only if you use "Invite user" or password-recovery emails | Authentication, SMTP | docs: the built-in mailer sends **only to your organization's team members, at 2 messages per hour, with no uptime promise**. It cannot reach clients. After custom SMTP, a default of 30 per hour applies |

### How accounts work with B1 switched OFF (important)
1. Create each owner in Authentication, Users, **Add user** (email + a long random temporary password, "Auto Confirm User" ticked). This sends no email, so it works without B10.
2. Give the temporary password to the owner privately (never in chat or a shared document). The owner signs in to the portal and immediately uses **Account security, Change password** (built and tested in this pass).
3. In the Founder dashboard, Businesses, **New business**: it creates the business and a one-time owner invitation code. The owner enters the code in the portal ("Have an invitation code?"). Or use "Founder: add an existing account by email".
4. The portal has no self-service "forgot password" (it says "Contact SiteSpring"). Until you add that (needs B10), resetting a password is done by you in the dashboard. Decide whether that is acceptable for the first clients.

## C. Database and API
| # | Item | How | Source |
|---|---|---|---|
| C1 | Row Level Security on every table | After applying the migrations run `supabase/verify/post_apply_checks.sql` (all 10 rows `ok`). Also look at Database, Tables for any table without RLS | docs + our script |
| C2 | SSL enforcement | Database, Settings, SSL Configuration | docs |
| C3 | Network restrictions | Database, Settings, Network Restrictions. This limits **direct database connections** (port 5432), not the website's API calls. **Confirm the impact before enabling**: it can lock you (and any backup tool) out if your address changes | docs; impact not verified |
| C4 | Security Advisor and Performance Advisor | Dashboard, Advisors: send me the output after step 8 of the apply runbook | not run: needs the live project |
| C5 | API: exposed schemas | Settings, API: only `public` needs to be exposed. The anon key in `supabase-config.js` is meant to be public; it is safe only because RLS is on | docs; setting not verified |
| C6 | Row limit | The REST API returns at most 1000 rows per request by default. The app is written for that (windowed bookings list, bounded dashboard numbers, tested) | design, tested |

## D. Keys and secrets
- The browser files contain only the project URL and the **anon** key. Scan on 2026-12-07: no service-role key, API key or private key in the repository (tracked files).
- The service-role key exists only inside Supabase for the email function. If it was ever pasted anywhere, rotate it (Settings, API keys).
- Never send me a key, a password or a database connection string. Secrets for the email function are entered by you in Edge Functions, Secrets (see `EMAIL_PROVIDER_REQUIREMENTS.md`).

## E. Plan and availability
- Free projects can pause when inactive (I could not confirm the current rule: check Dashboard, Settings, General). A paused project takes every client's booking form offline. Decide whether to move to Pro before selling to clients. **I will not change your plan.**
- Backups: see `PRODUCTION_APPLY_RUNBOOK.md` step 2 to 3.

## F. Known gaps I cannot close from here (be honest with clients)
1. **No CAPTCHA on the public booking form.** Spam is limited by per-email, per-visitor and per-business caps (tested), not blocked. Auth bot protection in Supabase covers sign-in endpoints, not our booking function.
2. **No email verification of the customer's address.** Anyone can type any email; hence the caps and the "request received" wording.
3. **GitHub Pages cannot send HTTP security headers** (for example frame protection). The pages use a Content-Security-Policy meta tag, which does not cover everything a header can. If this matters for a client, put the site behind a host that can set headers.
4. **Two-factor is not enforced by the database.** It is optional per account unless you require it in Supabase.

## G. After you change settings
Tell me which of A to E you did and anything the screen showed that differs from this list. I will update this file with what was actually set and when.
