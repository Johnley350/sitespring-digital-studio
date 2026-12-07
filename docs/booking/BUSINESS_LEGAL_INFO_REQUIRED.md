# What each business owner must provide before real bookings (OWNER DECISION worksheet)

I am not a lawyer and none of this is legal advice. I cannot write or approve any business's privacy notice or terms, and I will not put placeholder legal text on a live customer-facing page. **A business with consent turned on stays CLOSED to the public until it has a real https privacy-notice link** (enforced by the database, tested). Fill one copy of this sheet per business.

## 0. Things to know first
- **SiteSpring's own `privacy.html` and `terms.html` must not be used as a client's booking privacy link.** Both are drafts for SiteSpring's own inquiry form: the privacy page says in its own text that it is "Draft for final owner review", not reviewed by a lawyer, with several OWNER APPROVAL items open, and it does not mention booking customers at all.
- The **demo salon (Lumen & Lace) has no privacy link** as the migration creates it, so it is closed. The preview I showed you was open only because I put a fake placeholder address in the preview's pretend data; it was never a real or approved link.
- The system **checks only the shape** of a link (https, no spaces, 300 characters at most). It cannot tell whether the page behind it is real, approved or lawful. That is the owner's responsibility.

## 1. Required for the business to open
| # | Item | Who provides | Exact format the system needs |
|---|---|---|---|
| 1 | **Privacy notice**, published on the business's own website | Business owner (reviewed by their lawyer where they operate) | A public page whose address starts with `https://` (up to 300 characters, no spaces). Entered in Manage business, Settings, "Privacy notice link". Not a PDF download behind a login. |
| 2 | **Notice version** | Business owner | Short text (up to 20 characters), for example `2026-12`. Change it whenever the notice changes; it is stored with every request as proof of what the customer agreed to |
| 3 | **Decision to ask for consent** | Business owner | The box "Ask customers to agree to the privacy notice" is ON by default. Turning it OFF removes the gate: that is the business's legal choice, not mine. Do not advise turning it off |

## 2. What the privacy notice has to cover (so it matches what the system really does)
Each point is a fact about the software. The business adds the legal wording and anything its location requires.
| Topic | What the system actually does |
|---|---|
| Data collected | Name, email, phone, service, date and time, optional note (500 characters), plus the date/time and notice version of the customer's agreement |
| Purpose | Receiving and answering the appointment request and managing the schedule. Anything more (reminders, marketing) must be added by the owner and is not built |
| Who can see it | The business's owners and staff (portal) and the SiteSpring Founder (administrator). Other businesses cannot (tested) |
| Processors to name | SiteSpring Digital Studio (operates the booking system); Supabase (database hosting); GitHub Pages (hosts the website files); an email provider **only if** email notifications are switched on; Google Fonts / CDN only if the host page uses them |
| Visitor addresses | Raw IP addresses are not stored; a one-way code is used to count requests for an hour (limits spam) |
| Retention | **Owner decision.** The software keeps appointments until the owner erases them. Tools exist: erase one customer's data, and erase personal data from old finished appointments (Manage business, Privacy tools). Only finished appointments can be erased this way. Queued emails older than 30 days are removed by the housekeeping job once it is scheduled |
| Customer rights | The owner must say how a customer asks what is held, or asks for correction or erasure (an email address or form) and who answers. Manage business, Privacy tools has **Download one customer's data** (a JSON file for that email address in that business, to hand to the customer) and **Erase**. The download is not recorded in the activity log, so note access requests yourself |
| Emails | Only if enabled; says "request received", never "confirmed". Wording is in `NOTIFICATIONS.md` |

## 3. Required for the booking page to be usable
| Item | Notes |
|---|---|
| **Business legal name and contact email/phone** | Shown in the notice, not in the software |
| **Terms link** (optional but recommended) | https. Cancellation and no-show rules, that a request is not a booking until approved, any deposit or fee (the system takes no payment) |
| **Services and prices** | Owner enters; prices are text shown to customers, so the owner is responsible for accuracy |
| **Opening hours, capacity, slot length, minimum notice, booking window** | Owner enters (Manage business) |
| **Notification email** | Where "new request" alerts go (only used once email is connected) |
| **Time zone** | Business's local zone |
| **Owner account holder** | Name and email of the person who will own the account; a second person is recommended |
| **Staff list and who is allowed** | Staff can handle bookings but not settings, team or the on/off switch |

## 4. Agreement between SiteSpring and each business
Recommended in writing, reviewed by a lawyer (**OWNER DECISION**): the business owns its customers' data; SiteSpring hosts and operates the software; what happens on cancellation (export and deletion); breach notification; sub-processors (Supabase, email provider); uptime expectations (a free Supabase project can pause); liability. I have not drafted it.

## 5. Possible laws that may apply (for the lawyer; I am not saying which do)
Depends on where the business and its customers are: state privacy statutes, GDPR/UK GDPR if EU or UK customers, CAN-SPAM for commercial email (the system sends transactional messages only), TCPA if text messages are ever added (not built), and any rules for health or minors' data if the business serves them.

## 6. Sign-off before opening a business
- [ ] Privacy notice reviewed by the owner (and their lawyer) and published at an https address
- [ ] Link and notice version entered in Settings; the booking page no longer shows "unavailable"
- [ ] Retention period decided and written in the notice
- [ ] Customer-request contact (access / erase) named
- [ ] Terms link entered or consciously skipped
- [ ] Test request `ZZ_TEST` submitted, approved, then erased with the privacy tool
