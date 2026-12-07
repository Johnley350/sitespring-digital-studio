#!/usr/bin/env node
// Builds a business's booking PRIVACY NOTICE and BOOKING TERMS pages from facts the business owner supplies in legal/<slug>.json.
// It writes FACTS about how the booking system works (these are true of the code) and prints the owner's own words (rights, refunds, cancellations,
// governing law) VERBATIM, escaped. It writes no legal conclusions of its own. It is not legal advice and a qualified lawyer should review the result.
//
//   node scripts/build_business_legal.mjs legal/<slug>.json            builds legal/<slug>/privacy.html and terms.html ONLY if every required fact is present AND "approved": true
//   node scripts/build_business_legal.mjs legal/<slug>.json --draft    builds clearly marked DRAFT pages into legal/_drafts/ (noindex) for review; never link a draft
//   node scripts/build_business_legal.mjs --check-example              prints the list of required facts
//
// "approved" is set to true by the OWNER of the business (a legal decision), with "approved_by" and "approved_on" filled in. This script never sets it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED = {
  slug: 'web name of the business in the booking system (3 to 40 lowercase letters, digits, hyphens)',
  business_name: 'name shown to customers',
  legal_name: 'the legal name of the business that decides how the information is used',
  contact_email: 'where customers send privacy and booking questions',
  contact_address: 'postal address or other way to reach the business',
  retention_text: 'OWNER DECISION: how long booking records are kept, in the owner\'s words',
  rights_text: 'OWNER/LAWYER TEXT: the rights customers have where the business operates, in the owner\'s words (printed verbatim)',
  governing_law_text: 'OWNER/LAWYER TEXT: which law and courts apply (printed verbatim)',
  cancellation_policy: 'OWNER DECISION: the business\'s cancellation / no-show policy, in the owner\'s words',
  uses_email_notifications: 'true/false: will the booking system email customers or the business?',
  takes_deposits: 'true/false: will customers pay a deposit with PayPal?',
  version: 'short version label, for example 1',
  reviewed_by: 'who reviewed these words (a lawyer or the owner), by name',
  reviewed_on: 'date of that review, YYYY-MM-DD',
  approved: 'true only when the OWNER has approved publishing these pages',
  approved_by: 'name of the owner who approved',
  approved_on: 'date of approval, YYYY-MM-DD',
};
const CONDITIONAL = { email_provider_name: ['uses_email_notifications', 'name of the email service used (for example Resend or Brevo)'], refund_policy: ['takes_deposits', 'OWNER DECISION: refund policy for deposits, in the owner\'s words'] };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const para = (s) => String(s).split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');

export function validate(f) {
  const miss = [];
  for (const k of Object.keys(REQUIRED)) { const v = f?.[k]; if (v === undefined || v === null || v === '' || (typeof v === 'string' && /^\s*$/.test(v)) || (typeof v === 'string' && /\[(owner|fill|todo)/i.test(v))) miss.push(k); }
  for (const [k, [dep]] of Object.entries(CONDITIONAL)) if (f?.[dep] === true && !String(f?.[k] || '').trim()) miss.push(k);
  if (typeof f?.slug === 'string' && !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(f.slug)) miss.push('slug (invalid)');
  if (f?.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(f.contact_email)) miss.push('contact_email (invalid)');
  for (const k of ['uses_email_notifications', 'takes_deposits']) if (f?.[k] !== undefined && typeof f[k] !== 'boolean') miss.push(k + ' (must be true or false)');
  for (const k of ['reviewed_on', 'approved_on']) if (f?.[k] && !/^\d{4}-\d{2}-\d{2}$/.test(f[k])) miss.push(k + ' (use YYYY-MM-DD)');
  for (const k of Object.keys({ ...REQUIRED, email_provider_name: 1, refund_policy: 1 })) if (typeof f?.[k] === 'string' && f[k].length > 3000) miss.push(k + ' (too long)');
  return [...new Set(miss)];
}

const CSS = 'body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:1rem 16px 3rem;color:#0f172a;background:#fff}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:1.6rem}.draft{background:#fef3c7;border:2px solid #b45309;padding:.8rem 1rem;border-radius:8px;font-weight:600}.fine{color:#475569;font-size:.9rem}@media(prefers-color-scheme:dark){body{background:#0f172a;color:#e2e8f0}.fine{color:#94a3b8}.draft{color:#0f172a}}';
const page = (title, body, draft) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${draft ? '<meta name="robots" content="noindex,nofollow">' : ''}<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${esc(title)}</title><style>${CSS}</style></head><body>${draft ? '<p class="draft">DRAFT: NOT APPROVED. This page is for review only and must not be linked from a booking form.</p>' : ''}${body}</body></html>\n`;

export function privacyHtml(f, draft = false) {
  const dep = f.takes_deposits === true, mail = f.uses_email_notifications === true;
  const procs = ['SiteSpring Digital Studio, which provides and runs the booking system for us', 'Supabase, the database service where booking records are stored'].concat(mail ? [`${f.email_provider_name}, the email service used to send booking emails`] : []).concat(dep ? ['PayPal, which handles deposit payments'] : []);
  return page(`Privacy notice - ${f.business_name}`, `<h1>Privacy notice: ${esc(f.business_name)}</h1><p class="fine">Version ${esc(f.version)}${draft ? ' (draft)' : ` &middot; approved ${esc(f.approved_on)}`}</p>
<h2>Who we are</h2><p>${esc(f.legal_name)} (&ldquo;${esc(f.business_name)}&rdquo;) decides how the information in your appointment request is used.</p>${para(f.contact_address)}<p>Contact: ${esc(f.contact_email)}</p>
<h2>What we collect when you request an appointment</h2><p>Your name, phone number and email address; the service, date and time you chose; and any note you type. We also keep a record that you agreed to this notice (the date and the version of this notice).${dep ? ' If the service needs a deposit, we also keep whether the deposit was paid and its amount, and PayPal\'s reference numbers for the payment. We never see or store your card or bank details: you enter those at PayPal.' : ''}</p>
<h2>Why we use it</h2><p>To receive and answer your request, to contact you about it, and to manage our schedule.${dep ? ' For deposits, to record payments and refunds.' : ''}</p>
<h2>Who handles it for us</h2><ul>${procs.map((p) => `<li>${esc(p)}</li>`).join('')}</ul><p>Our staff who deal with bookings can see your request. Nobody else sees it unless the law requires.</p>
<h2>How long we keep it</h2>${para(f.retention_text)}<p>The booking system has tools that let us erase or anonymise a customer's records.</p>
<h2>Your rights and choices</h2>${para(f.rights_text)}<p>To ask what we hold, to correct it or to have it erased, contact us at ${esc(f.contact_email)}.</p>
<h2>Security</h2><p>The booking records are in a protected database; only our staff and the booking system's administrators can open them. Requests to the booking form are limited to prevent abuse; for that we keep a one-way code, not your internet address.</p>
<h2>Changes</h2><p>If this notice changes, we publish the new version here and update the version number above.</p>`, draft);
}

export function termsHtml(f, draft = false) {
  const dep = f.takes_deposits === true;
  return page(`Booking terms - ${f.business_name}`, `<h1>Booking terms: ${esc(f.business_name)}</h1><p class="fine">Version ${esc(f.version)}${draft ? ' (draft)' : ` &middot; approved ${esc(f.approved_on)}`}</p>
<h2>Requests</h2><p>Sending the form is a <b>request</b>. Your appointment is not confirmed until ${esc(f.business_name)} approves it. They will contact you.</p>
${dep ? '<h2>Deposits</h2><p>Some services need a deposit. The amount is shown before you book. You pay it through PayPal. A deposit counts as paid only after PayPal has confirmed it to us. A request whose deposit is not paid within a short time is released.</p>' : ''}
<h2>Cancellations and no-shows</h2>${para(f.cancellation_policy)}
${dep ? `<h2>Refunds of deposits</h2>${para(f.refund_policy)}` : ''}
<h2>Governing law</h2>${para(f.governing_law_text)}
<h2>Contact</h2><p>${esc(f.contact_email)}</p>${para(f.contact_address)}<p class="fine">See also our <a href="privacy.html">privacy notice</a>.</p>`, draft);
}

export function build(f, { root, draft = false }) {
  const miss = validate(f);
  if (draft) { const bad = miss.filter((m) => /invalid|too long|must be/.test(m)); if (bad.length) return { ok: false, missing: bad }; }
  else { if (miss.length) return { ok: false, missing: miss }; if (f.approved !== true) return { ok: false, missing: ['approved (must be true: the OWNER approves)'] }; }
  const dir = draft ? path.join(root, 'legal', '_drafts') : path.join(root, 'legal', f.slug); fs.mkdirSync(dir, { recursive: true });
  const names = draft ? [`${f.slug || 'business'}-privacy.html`, `${f.slug || 'business'}-terms.html`] : ['privacy.html', 'terms.html'];
  const view = draft ? { ...f, business_name: f.business_name || '[business name]', legal_name: f.legal_name || '[legal name]', contact_email: f.contact_email || '[email]', contact_address: f.contact_address || '[address]', retention_text: f.retention_text || '[OWNER DECISION: retention]', rights_text: f.rights_text || '[OWNER/LAWYER TEXT: rights]', governing_law_text: f.governing_law_text || '[OWNER/LAWYER TEXT: governing law]', cancellation_policy: f.cancellation_policy || '[OWNER DECISION: cancellation policy]', refund_policy: f.refund_policy || '[OWNER DECISION: refund policy]', version: f.version || '?' } : f;
  fs.writeFileSync(path.join(dir, names[0]), privacyHtml(view, draft)); fs.writeFileSync(path.join(dir, names[1]), termsHtml(view, draft));
  return { ok: true, files: names.map((n) => path.join(dir, n)), missing: draft ? miss : [] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  if (a.includes('--check-example')) { for (const [k, v] of Object.entries(REQUIRED)) console.log(`${k.padEnd(26)} ${v}`); for (const [k, [d, v]] of Object.entries(CONDITIONAL)) console.log(`${k.padEnd(26)} (if ${d} is true) ${v}`); process.exit(0); }
  const root0 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const ii = a.indexOf('--init');   // node scripts/build_business_legal.mjs --init <slug>  -> creates legal/<slug>.json from the blank template (never overwrites)
  if (ii >= 0) { const slug = a[ii + 1] || ''; const err = validate({ slug }).find((m) => /slug/.test(m)); if (err) { console.error('Give a valid web name, e.g. --init bella-barbers (3-40 lowercase letters, digits, hyphens)'); process.exit(1); }
    const dest = path.join(root0, 'legal', slug + '.json'); if (fs.existsSync(dest)) { console.error(dest + ' already exists; not overwritten.'); process.exit(1); }
    const t = JSON.parse(fs.readFileSync(path.join(root0, 'legal', 'example-business.EXAMPLE.json'), 'utf8')); delete t._note; t.slug = slug; for (const k of Object.keys(t)) if (typeof t[k] === 'string' && t[k].startsWith('[')) t[k] = '';
    fs.writeFileSync(dest, JSON.stringify(t, null, 2) + '\n'); console.log('Created ' + path.relative(root0, dest) + '. Fill it in WITH the business owner, then run: node scripts/build_business_legal.mjs legal/' + slug + '.json --draft'); process.exit(0); }
  const file = a.find((x) => !x.startsWith('--')); if (!file) { console.error('usage: node scripts/build_business_legal.mjs legal/<slug>.json [--draft]'); process.exit(1); }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); let f;
  try { f = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error('Cannot read the facts file: ' + e.message); process.exit(1); }
  const r = build(f, { root, draft: a.includes('--draft') });
  if (!r.ok) { console.error('NOT BUILT. Missing or invalid facts:\n  - ' + r.missing.join('\n  - ')); process.exit(2); }
  console.log((a.includes('--draft') ? 'DRAFT written (not approved; do not link):\n' : 'Built (owner-approved):\n') + r.files.map((x) => '  ' + path.relative(root, x)).join('\n'));
  if (r.missing.length) console.log('Still missing for a real build:\n  - ' + r.missing.join('\n  - '));
  if (!a.includes('--draft')) console.log(`\nAfter this is merged and deployed, enter these in the business's Settings:\n  Privacy notice link: https://johnley350.github.io/sitespring-digital-studio/legal/${f.slug}/privacy.html\n  Terms link:          https://johnley350.github.io/sitespring-digital-studio/legal/${f.slug}/terms.html`);
}
