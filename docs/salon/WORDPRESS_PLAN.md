# WordPress version of the salon site: implementation plan (free tools only)
Nothing has been purchased or installed. This is a plan; verify each plugin's current free features before use.

## Approach
Build the site once as a reusable **starter** (a free block theme + a small set of free plugins + exported block patterns), then clone it per client. Develop locally with free tools (LocalWP or WordPress Playground in the browser) so no hosting is needed until a client pays for it. The client buys their own domain/hosting (recommended: client-owned accounts); you do not pre-pay anything.

## Stack (all free)
| Need | Free choice (verify) | Notes |
|---|---|---|
| Theme | a free block theme (e.g. Twenty Twenty-Five) customized with Site Editor + `theme.json` | avoids paid page builders |
| Form | a free form plugin (e.g. Contact Form 7, Fluent Forms free, WPForms Lite) | delivers appointment requests by email; add spam protection |
| SEO | a free SEO plugin (e.g. Yoast SEO free, Rank Math free) | titles, descriptions, sitemap |
| Gallery | core Gallery block + lightbox setting | no plugin needed |
| Backups | host backups or a free plugin; keep an export | document restore steps |
| Security | strong passwords, 2FA plugin (free), auto-updates | no "security guaranteed" claims |
| Hosting | client's choice | any cost is the client's; get approval before recommending paid items |

## Design tokens from the HTML demo -> `theme.json`
Colors: ivory #faf5ef (background), paper #fffdf9, plum #3a1f2d (headings), rose #a8566a (accent/buttons), rosegold #c98a7a, sage #6d8272, ink #2a1a22, muted #6b5560. Fonts: serif stack for headings (Iowan Old Style/Palatino/Georgia), system sans for body. Button: pill shape, min height 48px. Keep contrast >= 4.5:1 (verified for these pairs in the demo tests).

## Page/pattern map
| Demo section | WordPress build |
|---|---|
| Header + mobile menu | Header template part, Navigation block (built-in responsive menu), Button block for CTA |
| Hero | Cover/Columns pattern: eyebrow, H1, text, two Buttons, decorative image |
| Services & pricing | Page "Services" with Group + Columns per category; or a custom post type later (not needed for v1) |
| Gallery | Gallery block (client photos, alt text required) |
| About | Media & Text block |
| Visit us + hours | Columns: Details + Table block |
| Appointment request | Form plugin shortcode in a Group; confirmation message text; admin email to the client |
| Footer | Footer template part with privacy link |

## Build steps
1. Create the local site; install theme + 3 plugins; set permalinks.
2. Set colors/fonts in the Site Editor (Styles); create patterns for hero, service list, CTA, hours.
3. Build pages: Home, Services, Gallery, About, Contact/Book. Add menus.
4. Configure the form (required fields, spam protection, email to client); test submission delivery end to end.
5. SEO plugin: titles/descriptions per page, sitemap on; accessibility pass (headings, alt text, labels, contrast, keyboard).
6. Performance: compress images before upload, avoid heavy plugins; test on mobile.
7. Export the starter (Site Editor export + pattern files; or a free migration plugin) and store it outside the client sites.

## Per-client delivery
Clone starter -> replace content/photos -> client domain + hosting (client pays) -> install -> test the form from the live URL -> hand over logins in a secure way -> care plan option. Keep WordPress, theme and plugins updated; this is the main ongoing cost of WordPress versus a static HTML site, so price the Care plan accordingly.

## When to choose WordPress vs the HTML version
HTML/CSS/JS: fastest, cheapest to host, very secure, best when the owner rarely changes content. WordPress: choose when the client wants to edit pages/prices themselves.
