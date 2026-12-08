// Website Builder: turns the page content into one self-contained, responsive HTML file. No scripts, and every user value is escaped.
// An optional hero photo arrives as a data URL that the caller prepares (services.js), and is checked here before it is used.
import { escapeHtml, hexOr, multiline, text as cleanText } from './shared.mjs';

export const LIMITS = {
  business: 80, headline: 120, subheadline: 240, button: 30, about: 1200, serviceTitle: 80, serviceText: 300, services: 6,
  email: 120, phone: 30, address: 160, description: 160, hours: 300,
};

export const DEFAULTS = {
  business: 'Your Business',
  headline: 'Professional service, clearly explained',
  subheadline: 'Tell visitors what you do, who it is for, and how to reach you.',
  button: 'Contact us',
  about: '',
  services: [{ title: 'Service one', text: 'Describe what you offer and who it helps.' }],
  description: '',
  email: '',
  phone: '',
  address: '',
  hours: '',
  heroPhoto: null,
  primary: '#2563eb',
  ink: '#111827',
  background: '#ffffff',
};

const DATA_IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const FILE_ID = /^[0-9a-zA-Z-]{8,64}$/;

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  const services = (Array.isArray(d.services) ? d.services : [])
    .slice(0, LIMITS.services)
    .map((s) => ({ title: cleanText(s && s.title, LIMITS.serviceTitle), text: multiline(s && s.text, LIMITS.serviceText) }))
    .filter((s) => s.title || s.text);
  return {
    business: cleanText(d.business, LIMITS.business) || DEFAULTS.business,
    headline: cleanText(d.headline, LIMITS.headline),
    subheadline: cleanText(d.subheadline, LIMITS.subheadline),
    button: cleanText(d.button, LIMITS.button) || DEFAULTS.button,
    about: multiline(d.about, LIMITS.about),
    services,
    description: cleanText(d.description, LIMITS.description),
    email: cleanText(d.email, LIMITS.email),
    phone: cleanText(d.phone, LIMITS.phone),
    address: multiline(d.address, LIMITS.address),
    hours: multiline(d.hours, LIMITS.hours),
    heroPhoto: typeof d.heroPhoto === 'string' && FILE_ID.test(d.heroPhoto) ? d.heroPhoto : null,
    primary: hexOr(d.primary, DEFAULTS.primary),
    ink: hexOr(d.ink, DEFAULTS.ink),
    background: hexOr(d.background, DEFAULTS.background),
  };
}

export function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function telHref(phone) {
  return phone.replace(/[^+0-9]/g, '');
}

// Cuts text to max characters, ending with an ellipsis, without splitting a word where it can be helped.
export function cut(value, max) {
  const s = String(value ?? '');
  if (s.length <= max) return s;
  const head = s.slice(0, max - 1);
  const at = head.lastIndexOf(' ');
  return `${(at > max * 0.6 ? head.slice(0, at) : head).trimEnd()}…`;
}

// The title shown in the browser tab and in search results.
export function pageTitle(input) {
  const d = normalize(input);
  return cut(d.headline ? `${d.business} · ${d.headline}` : d.business, 70);
}

// The search-result description: the owner's own line, or the supporting line when none is written.
export function metaDescription(input) {
  const d = normalize(input);
  return cut(d.description || d.subheadline || d.business, 160);
}

// A hero photo is used only when it is a small, well-formed image data URL.
export function safeHeroImage(value) {
  return typeof value === 'string' && DATA_IMAGE.test(value) ? value : '';
}

export function buildSiteHtml(input, options = {}) {
  const d = normalize(input);
  const hero = safeHeroImage(options.heroImage);
  const contact = [];
  if (d.email && isEmail(d.email)) {
    contact.push(`<a href="mailto:${escapeHtml(d.email)}">${escapeHtml(d.email)}</a>`);
  }
  if (d.phone && telHref(d.phone).length >= 3) {
    contact.push(`<a href="tel:${escapeHtml(telHref(d.phone))}">${escapeHtml(d.phone)}</a>`);
  }
  if (d.address) {
    contact.push(`<span>${escapeHtml(d.address).replace(/\n/g, '<br>')}</span>`);
  }
  const business = escapeHtml(d.business);
  const headline = escapeHtml(d.headline || `Welcome to ${d.business}`);
  const title = escapeHtml(pageTitle(d));
  const description = escapeHtml(metaDescription(d));
  const year = new Date().getFullYear();
  const aboutBlock = d.about
    ? `<section id="about"><div class="wrap"><h2>About</h2><p>${escapeHtml(d.about).replace(/\n/g, '<br>')}</p></div></section>`
    : '';
  const servicesBlock = d.services.length
    ? `<section id="services"><div class="wrap"><h2>Services</h2><div class="grid">${d.services.map((s) =>
        `<article class="card"><h3>${escapeHtml(s.title)}</h3><p>${escapeHtml(s.text).replace(/\n/g, '<br>')}</p></article>`).join('')}</div></div></section>`
    : '';
  const hoursBlock = d.hours
    ? `<div class="hours"><h3>Opening hours</h3><p>${escapeHtml(d.hours).replace(/\n/g, '<br>')}</p></div>`
    : '';
  const contactBlock = `<section id="contact"><div class="wrap"><h2>Contact</h2>${
    contact.length ? `<p class="contact">${contact.join('<br>')}</p>` : '<p>Add your contact details to this page.</p>'}${hoursBlock}</div></section>`;
  const heroClass = hero ? 'hero photo' : 'hero';
  const heroCss = hero
    ? `.hero.photo{color:#ffffff;background-image:linear-gradient(rgba(0,0,0,.5),rgba(0,0,0,.5)),url(${hero});background-size:cover;background-position:center}.hero.photo p{opacity:.95}.hero.photo .btn{background:#ffffff;color:var(--ink)}`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<style>
:root{--primary:${d.primary};--ink:${d.ink};--bg:${d.background}}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;-webkit-font-smoothing:antialiased}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid rgba(0,0,0,.08)}
header .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:64px}
.brand{font-weight:800;font-size:1.1rem;color:var(--primary);overflow-wrap:anywhere}
.hero{padding:72px 0 56px}
.hero h1{font-size:clamp(2rem,5vw,3.2rem);line-height:1.12;margin:0 0 14px;letter-spacing:-.01em}
.hero p{font-size:1.1rem;max-width:44rem;margin:0 0 26px;opacity:.85}
.btn{display:inline-block;background:var(--primary);color:#ffffff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,.12)}
.btn.small{padding:9px 16px;font-size:.95rem;box-shadow:none}
${heroCss}
section{padding:48px 0}
section h2{font-size:1.6rem;margin:0 0 16px;letter-spacing:-.01em}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.card{border:1px solid rgba(0,0,0,.1);border-radius:14px;padding:20px;background:var(--bg)}
.card h3{margin:0 0 8px;font-size:1.08rem}
.card p{margin:0}
.hours{margin-top:24px}
.hours h3{margin:0 0 6px;font-size:1rem}
.hours p{margin:0}
a{color:var(--primary)}
a:focus-visible,.btn:focus-visible{outline:3px solid var(--primary);outline-offset:3px}
footer{padding:28px 0;border-top:1px solid rgba(0,0,0,.08);font-size:.9rem;opacity:.85}
@media (max-width:640px){.hero{padding:48px 0 40px}section{padding:36px 0}header .wrap{min-height:56px}}
</style>
</head>
<body>
<header><div class="wrap"><span class="brand">${business}</span><a class="btn small" href="#contact">${escapeHtml(d.button)}</a></div></header>
<main>
<section class="${heroClass}"><div class="wrap">
<h1>${headline}</h1>
<p>${escapeHtml(d.subheadline)}</p>
<a class="btn" href="#contact">${escapeHtml(d.button)}</a>
</div></section>
${aboutBlock}
${servicesBlock}
${contactBlock}
</main>
<footer><div class="wrap">© ${year} ${business}</div></footer>
</body>
</html>
`;
}
