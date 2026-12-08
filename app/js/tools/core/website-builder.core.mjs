// Website Builder: turns the page content into one self-contained, responsive HTML file. No scripts, and every user value is escaped.
import { escapeHtml, hexOr, multiline, text as cleanText } from './shared.mjs';

export const LIMITS = { business: 80, headline: 120, subheadline: 240, button: 30, about: 1200, serviceTitle: 80, serviceText: 300, services: 6, email: 120, phone: 30, address: 160 };

export const DEFAULTS = {
  business: 'Your Business',
  headline: 'Professional service, clearly explained',
  subheadline: 'Tell visitors what you do, who it is for, and how to reach you.',
  button: 'Contact us',
  about: '',
  services: [{ title: 'Service one', text: 'Describe what you offer and who it helps.' }],
  email: '',
  phone: '',
  address: '',
  primary: '#2563eb',
  ink: '#111827',
  background: '#ffffff',
};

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
    email: cleanText(d.email, LIMITS.email),
    phone: cleanText(d.phone, LIMITS.phone),
    address: multiline(d.address, LIMITS.address),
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

export function buildSiteHtml(input) {
  const d = normalize(input);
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
  const aboutBlock = d.about
    ? `<section><div class="wrap"><h2>About</h2><p>${escapeHtml(d.about).replace(/\n/g, '<br>')}</p></div></section>`
    : '';
  const servicesBlock = d.services.length
    ? `<section><div class="wrap"><h2>Services</h2><div class="grid">${d.services.map((s) =>
        `<article class="card"><h3>${escapeHtml(s.title)}</h3><p>${escapeHtml(s.text).replace(/\n/g, '<br>')}</p></article>`).join('')}</div></div></section>`
    : '';
  const contactBlock = `<section id="contact"><div class="wrap"><h2>Contact</h2>${
    contact.length ? `<p>${contact.join('<br>')}</p>` : '<p>Add your contact details to this page.</p>'}</div></section>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${business}</title>
<style>
:root{--primary:${d.primary};--ink:${d.ink};--bg:${d.background}}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:var(--bg);line-height:1.55}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}
header{padding:18px 0;border-bottom:1px solid rgba(0,0,0,.1)}
.brand{font-weight:800;color:var(--primary)}
.hero{padding:64px 0 48px}
.hero h1{font-size:clamp(2rem,5vw,3rem);line-height:1.15;margin:0 0 14px}
.hero p{font-size:1.1rem;max-width:44rem;margin:0 0 24px;opacity:.85}
.btn{display:inline-block;background:var(--primary);color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700}
section{padding:40px 0}
section h2{font-size:1.5rem;margin:0 0 12px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.card{border:1px solid rgba(0,0,0,.12);border-radius:12px;padding:18px}
.card h3{margin:0 0 6px;font-size:1.05rem}
.card p{margin:0}
a{color:var(--primary)}
footer{padding:28px 0;border-top:1px solid rgba(0,0,0,.1);font-size:.9rem;opacity:.85}
</style>
</head>
<body>
<header><div class="wrap brand">${business}</div></header>
<main>
<section class="hero"><div class="wrap">
<h1>${escapeHtml(d.headline)}</h1>
<p>${escapeHtml(d.subheadline)}</p>
<a class="btn" href="#contact">${escapeHtml(d.button)}</a>
</div></section>
${aboutBlock}
${servicesBlock}
${contactBlock}
</main>
<footer><div class="wrap">${business}</div></footer>
</body>
</html>
`;
}
