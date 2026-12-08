// The six SiteSpring services. Each one describes its form fields, how to preview the saved data, and which outputs
// can be downloaded or saved to the project's file library. All the logic lives in the tested core modules.
import { h } from './dom.js';
import * as WB from './tools/core/website-builder.core.mjs';
import * as LM from './tools/core/logo-maker.core.mjs';
import * as WD from './tools/core/website-design.core.mjs';
import * as BK from './tools/core/brand-kit.core.mjs';
import * as SEO from './tools/core/seo-tools.core.mjs';
import * as SM from './tools/core/social-media-design.core.mjs';
import { slugify } from './tools/core/shared.mjs';

const clone = (value) => JSON.parse(JSON.stringify(value));
const HEX = /^#[0-9a-fA-F]{6}$/;
const hexFor = (value, fallback) => (typeof value === 'string' && HEX.test(value) ? value : fallback);
const fileBase = (name) => slugify(name || '') || 'file';
const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// ---------- form fields ----------

// One field of a form. The change is reported with set(name, value).
export function fieldEl(f, value, set) {
  const id = `fld-${f.name}`;
  let input;
  if (f.type === 'textarea') {
    input = h('textarea', { id, rows: f.rows || 3, maxlength: f.max, value: value ?? '', oninput: (e) => set(e.target.value) });
  } else if (f.type === 'color') {
    input = h('input', { id, type: 'color', value: hexFor(value, f.fallback), oninput: (e) => set(e.target.value) });
  } else if (f.type === 'select') {
    input = h('select', { id, value: value ?? f.fallback, onchange: (e) => set(e.target.value) },
      f.options.map(([v, label]) => h('option', { value: v, text: label })));
  } else if (f.type === 'number') {
    input = h('input', { id, type: 'number', min: f.min, max: f.max, step: f.step || 1, value: value ?? f.fallback,
      oninput: (e) => set(Number(e.target.value)) });
  } else {
    input = h('input', { id, type: 'text', maxlength: f.max, value: value ?? '', oninput: (e) => set(e.target.value) });
  }
  return h('div', { class: 'field' }, h('label', { for: id, text: f.label }), input);
}

// Repeating list of services for the Website Builder (up to six).
function servicesField(f, value, set) {
  const items = Array.isArray(value) ? value.map((s) => ({ title: String(s.title ?? ''), text: String(s.text ?? '') })) : [];
  const wrap = h('div', { class: 'repeat' });
  const commit = () => set(items.map((i) => ({ ...i })));
  const draw = () => {
    const full = items.length >= WB.LIMITS.services;
    wrap.replaceChildren(
      ...items.map((item, i) => h('div', { class: 'repeat-item' },
        h('div', { class: 'field' },
          h('label', { for: `svc-${i}-t`, text: `Service ${i + 1} title` }),
          h('input', { id: `svc-${i}-t`, type: 'text', maxlength: WB.LIMITS.serviceTitle, value: item.title,
            oninput: (e) => { item.title = e.target.value; commit(); } })),
        h('div', { class: 'field' },
          h('label', { for: `svc-${i}-x`, text: 'What it includes' }),
          h('textarea', { id: `svc-${i}-x`, rows: 2, maxlength: WB.LIMITS.serviceText, value: item.text,
            oninput: (e) => { item.text = e.target.value; commit(); } })),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'ghost small', text: 'Remove service',
            onclick: () => { items.splice(i, 1); commit(); draw(); } }))
      )),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'ghost small', disabled: full,
          text: `Add service (${items.length} of ${WB.LIMITS.services})`,
          onclick: () => { items.push({ title: '', text: '' }); commit(); draw(); } })));
  };
  draw();
  return h('div', { class: 'field' }, h('span', { text: f.label }), wrap);
}

export function formFields(service, data, set) {
  return service.fields.map((f) => (f.type === 'services'
    ? servicesField(f, data[f.name], (v) => set(f.name, v))
    : fieldEl(f, data[f.name], (v) => set(f.name, v))));
}

// ---------- previews ----------

// Shows generated site HTML inside a shadow root. The page's own CSP forbids inline <style>, so the
// stylesheet is applied with a constructed stylesheet (not blocked) and the page's selectors are mapped to the host.
export function sitePreview(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    .replace(/:root\b/g, ':host')
    .replace(/\bbody\b/g, '.sp-page');
  const host = h('div', { class: 'site-preview' });
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];
  const page = h('div', { class: 'sp-page' });
  page.append(...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  root.append(page);
  return host;
}

function measurer() {
  const ctx = document.createElement('canvas').getContext('2d');
  return (text, size, weight) => {
    ctx.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
    return ctx.measureText(text).width;
  };
}

function drawPost(canvas, post) {
  const ctx = canvas.getContext('2d');
  const bg = post.background;
  if (bg.kind === 'gradient') {
    const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    g.addColorStop(0, bg.from);
    g.addColorStop(1, bg.to);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = bg.color;
  }
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const item of post.items) {
    if (item.kind === 'rect') {
      ctx.fillStyle = item.color;
      ctx.fillRect(item.x, item.y, item.w, item.h);
    } else {
      ctx.font = `${item.weight} ${item.size}px Arial, Helvetica, sans-serif`;
      ctx.fillStyle = item.color;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(item.text, item.x, item.y);
    }
  }
}

function canvasToPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be created.'))), 'image/png');
  });
}

async function svgToPng(svg, scale = 2) {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('The logo could not be turned into a PNG.'));
    img.src = svgUrl(svg);
  });
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth * scale;
  canvas.height = img.naturalHeight * scale;
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvasToPng(canvas);
}

function svgPreview(svg, alt) {
  return h('img', { src: svgUrl(svg), alt, width: '100%' });
}

// ---------- services ----------

const websiteBuilder = {
  key: 'website-builder',
  label: 'Website Builder',
  summary: 'A one-page business website with services and a contact section.',
  defaults: () => clone(WB.DEFAULTS),
  fields: [
    { name: 'business', label: 'Business name', type: 'text', max: WB.LIMITS.business },
    { name: 'headline', label: 'Headline', type: 'text', max: WB.LIMITS.headline },
    { name: 'subheadline', label: 'Supporting line', type: 'textarea', max: WB.LIMITS.subheadline, rows: 2 },
    { name: 'button', label: 'Button text', type: 'text', max: WB.LIMITS.button },
    { name: 'services', label: 'Services', type: 'services' },
    { name: 'about', label: 'About the business', type: 'textarea', max: WB.LIMITS.about, rows: 4 },
    { name: 'email', label: 'Contact email', type: 'text', max: WB.LIMITS.email },
    { name: 'phone', label: 'Phone', type: 'text', max: WB.LIMITS.phone },
    { name: 'address', label: 'Address', type: 'text', max: WB.LIMITS.address },
    { name: 'primary', label: 'Accent colour', type: 'color', fallback: WB.DEFAULTS.primary },
    { name: 'ink', label: 'Text colour', type: 'color', fallback: WB.DEFAULTS.ink },
    { name: 'background', label: 'Background colour', type: 'color', fallback: WB.DEFAULTS.background },
  ],
  preview: (data) => sitePreview(WB.buildSiteHtml(data)),
  outputs: (data) => [
    { label: 'Website file (.html)', name: `${fileBase(data.business)}.html`, type: 'text/html',
      make: () => WB.buildSiteHtml(data), download: true, save: false },
    { label: 'Save website source to files', name: `${fileBase(data.business)}-website.txt`, type: 'text/plain',
      make: () => WB.buildSiteHtml(data), download: false, save: true },
  ],
};

const logoMaker = {
  key: 'logo-maker',
  label: 'Logo Maker',
  summary: 'A simple wordmark-and-badge logo in SVG and PNG.',
  defaults: () => clone(LM.DEFAULTS),
  fields: [
    { name: 'name', label: 'Business name', type: 'text', max: 60 },
    { name: 'tagline', label: 'Tagline (optional)', type: 'text', max: 80 },
    { name: 'initials', label: 'Initials in the badge (leave empty to use the name)', type: 'text', max: 4 },
    { name: 'shape', label: 'Badge shape', type: 'select', fallback: LM.DEFAULTS.shape,
      options: LM.SHAPES.map((s) => [s, { rounded: 'Rounded square', circle: 'Circle', shield: 'Shield', hexagon: 'Hexagon', none: 'No badge' }[s]]) },
    { name: 'layout', label: 'Layout', type: 'select', fallback: LM.DEFAULTS.layout,
      options: [['horizontal', 'Side by side'], ['stacked', 'Stacked']] },
    { name: 'font', label: 'Font', type: 'select', fallback: LM.DEFAULTS.font, options: LM.FONTS.map((f) => [f, f]) },
    { name: 'primary', label: 'Main colour', type: 'color', fallback: LM.DEFAULTS.primary },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: LM.DEFAULTS.accent },
  ],
  preview: (data) => {
    const wrap = h('div', { class: 'preview-box' });
    wrap.append(svgPreview(LM.buildLogoSvg(data), `${data.name || 'Logo'} logo preview`));
    return wrap;
  },
  outputs: (data) => [
    { label: 'Logo (SVG)', name: `${fileBase(data.name)}-logo.svg`, type: 'image/svg+xml',
      make: () => LM.buildLogoSvg(data), download: true, save: true },
    { label: 'Logo (PNG, 2×)', name: `${fileBase(data.name)}-logo.png`, type: 'image/png',
      make: () => svgToPng(LM.buildLogoSvg(data)), download: true, save: true },
  ],
};

const websiteDesign = {
  key: 'website-design',
  label: 'Website Design',
  summary: 'Colours, type, spacing and a contrast check, ready as CSS tokens and a style guide.',
  defaults: () => clone(WD.DEFAULTS),
  fields: [
    { name: 'primary', label: 'Primary colour', type: 'color', fallback: WD.DEFAULTS.primary },
    { name: 'secondary', label: 'Secondary colour', type: 'color', fallback: WD.DEFAULTS.secondary },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: WD.DEFAULTS.accent },
    { name: 'background', label: 'Page background', type: 'color', fallback: WD.DEFAULTS.background },
    { name: 'surface', label: 'Card surface', type: 'color', fallback: WD.DEFAULTS.surface },
    { name: 'ink', label: 'Text colour', type: 'color', fallback: WD.DEFAULTS.ink },
    { name: 'headingFont', label: 'Heading font', type: 'select', fallback: WD.DEFAULTS.headingFont, options: WD.FONTS.map((f) => [f, f]) },
    { name: 'bodyFont', label: 'Body font', type: 'select', fallback: WD.DEFAULTS.bodyFont, options: WD.FONTS.map((f) => [f, f]) },
    { name: 'baseSize', label: 'Base text size (px)', type: 'number', min: 12, max: 24, fallback: WD.DEFAULTS.baseSize },
    { name: 'radius', label: 'Corner radius (px)', type: 'number', min: 0, max: 32, fallback: WD.DEFAULTS.radius },
    { name: 'spacing', label: 'Spacing', type: 'select', fallback: WD.DEFAULTS.spacing,
      options: [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['roomy', 'Roomy']] },
  ],
  preview: (data) => {
    const d = WD.normalize(data);
    const box = h('div', { class: 'preview-box' });
    const swatches = ['primary', 'secondary', 'accent', 'background', 'surface', 'ink'].map((k) => {
      const el = h('div', { class: 'swatch', title: k, text: k });
      el.style.background = d[k];
      return el;
    });
    const sample = h('div', { class: 'card' });
    const heading = h('h2', { text: 'Sample heading' });
    heading.style.fontFamily = `"${d.headingFont}", serif`;
    heading.style.color = d.primary;
    const body = h('p', { text: 'Body text uses the body font, size and spacing you chose. Links and buttons follow the primary colour.' });
    body.style.fontFamily = `"${d.bodyFont}", sans-serif`;
    body.style.fontSize = `${d.baseSize}px`;
    body.style.color = d.ink;
    sample.style.background = d.surface;
    sample.style.borderRadius = `${d.radius}px`;
    sample.append(heading, body);
    const pairs = WD.contrastPairs(data).map((p) => h('div', { class: 'check' },
      h('span', { text: p.name }),
      h('span', { class: `pill ${p.pass ? 'ok' : 'bad'}`, text: `${p.ratio}:1 · ${p.level}` }),
      h('small', { text: `Needs at least ${p.min}:1.` })));
    box.append(h('div', { class: 'swatches' }, swatches), sample, h('h3', { text: 'Colour contrast' }), ...pairs);
    return box;
  },
  outputs: (data) => [
    { label: 'Design tokens (CSS)', name: `${fileBase('site')}-tokens.css`, type: 'text/plain',
      make: () => WD.tokensCss(data), download: true, save: true },
    { label: 'Style guide (HTML)', name: 'style-guide.html', type: 'text/html',
      make: () => WD.styleGuideHtml(data), download: true, save: false },
  ],
};

const brandKit = {
  key: 'brand-kit',
  label: 'Brand Kit',
  summary: 'Brand colours in full scales, fonts, voice and a shareable brand guide.',
  defaults: () => clone(BK.DEFAULTS),
  fields: [
    { name: 'name', label: 'Business name', type: 'text', max: 60 },
    { name: 'tagline', label: 'Tagline', type: 'text', max: 120 },
    { name: 'voice', label: 'Brand voice (comma or new-line separated)', type: 'textarea', max: 300, rows: 2 },
    { name: 'primary', label: 'Primary colour', type: 'color', fallback: BK.DEFAULTS.primary },
    { name: 'secondary', label: 'Secondary colour', type: 'color', fallback: BK.DEFAULTS.secondary },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: BK.DEFAULTS.accent },
    { name: 'neutral', label: 'Neutral colour', type: 'color', fallback: BK.DEFAULTS.neutral },
    { name: 'headingFont', label: 'Heading font', type: 'select', fallback: BK.DEFAULTS.headingFont, options: WD.FONTS.map((f) => [f, f]) },
    { name: 'bodyFont', label: 'Body font', type: 'select', fallback: BK.DEFAULTS.bodyFont, options: WD.FONTS.map((f) => [f, f]) },
    { name: 'logoNotes', label: 'Logo usage notes', type: 'textarea', max: 400, rows: 2 },
    { name: 'doNots', label: 'Things to avoid', type: 'textarea', max: 400, rows: 2 },
  ],
  preview: (data) => {
    const box = h('div', { class: 'preview-box' });
    const p = BK.palette(data);
    for (const role of ['primary', 'secondary', 'accent', 'neutral']) {
      box.append(h('h3', { text: role[0].toUpperCase() + role.slice(1) }));
      box.append(h('div', { class: 'scale-row' }, p[role].map((s) => {
        const cell = h('span', { text: s.name });
        cell.style.background = s.hex;
        return cell;
      })));
    }
    const voice = BK.brandTokens(data).voice;
    box.append(h('h3', { text: 'Voice' }), h('p', { text: voice.length ? voice.join(' · ') : 'Add a few words that describe how you sound.' }));
    return box;
  },
  outputs: (data) => [
    { label: 'Brand guide (HTML)', name: `${fileBase(data.name)}-brand-guide.html`, type: 'text/html',
      make: () => BK.brandGuideHtml(data), download: true, save: false },
    { label: 'Brand data (JSON)', name: `${fileBase(data.name)}-brand.json`, type: 'application/json',
      make: () => BK.brandJson(data), download: true, save: true },
  ],
};

const seoTools = {
  key: 'seo-tools',
  label: 'SEO Tools',
  summary: 'A page check for title, description, headings, keyword use and sharing tags, with a report.',
  defaults: () => ({ keyword: '', title: '', description: '', h1: '', html: '' }),
  fields: [
    { name: 'keyword', label: 'Main keyword (optional)', type: 'text', max: 80 },
    { name: 'title', label: 'Page title', type: 'text', max: 200 },
    { name: 'description', label: 'Meta description', type: 'textarea', max: 400, rows: 2 },
    { name: 'h1', label: 'Main heading (H1)', type: 'text', max: 200 },
    { name: 'html', label: 'Paste the page HTML for a full check (optional)', type: 'textarea', max: 200000, rows: 5 },
  ],
  preview: (data) => {
    const result = SEO.auditPage(data);
    const box = h('div', { class: 'preview-box' });
    box.append(
      h('div', { class: 'score', text: `${result.score}/100` }),
      h('p', { class: 'muted', text: `${result.summary.pass} passed, ${result.summary.warn} to improve, ${result.summary.fail} to fix. ${result.source === 'html' ? 'Full HTML check.' : 'Checked from the fields only.'}` }),
      ...result.checks.map((c) => h('div', { class: 'check' },
        h('span', { text: c.label }),
        h('span', { class: `pill ${c.status === 'pass' ? 'ok' : c.status === 'warn' ? 'warn' : 'bad'}`,
          text: c.status === 'pass' ? 'Pass' : c.status === 'warn' ? 'Improve' : 'Fix' }),
        h('small', { text: c.advice ? `${c.detail} ${c.advice}` : c.detail }))));
    return box;
  },
  outputs: (data) => [
    { label: 'SEO report (HTML)', name: `${fileBase(data.title || 'page')}-seo-report.html`, type: 'text/html',
      make: () => SEO.reportHtml(SEO.auditPage(data), { name: data.title || '' }), download: true, save: false },
    { label: 'Save results (JSON)', name: `${fileBase(data.title || 'page')}-seo.json`, type: 'application/json',
      make: () => JSON.stringify(SEO.auditPage(data), null, 2), download: true, save: true },
  ],
};

const socialMedia = {
  key: 'social-media-design',
  label: 'Social Media Design',
  summary: 'Square, portrait or story posts with a headline, text and a background, exported as PNG.',
  defaults: () => clone(SM.DEFAULTS),
  fields: [
    { name: 'format', label: 'Size', type: 'select', fallback: SM.DEFAULTS.format,
      options: Object.entries(SM.FORMATS).map(([k, f]) => [k, f.label]) },
    { name: 'headline', label: 'Headline', type: 'textarea', max: 140, rows: 2 },
    { name: 'body', label: 'Supporting text', type: 'textarea', max: 240, rows: 3 },
    { name: 'handle', label: 'Handle or website', type: 'text', max: 40 },
    { name: 'background', label: 'Background', type: 'select', fallback: SM.DEFAULTS.background,
      options: [['gradient', 'Gradient'], ['solid', 'Solid colour']] },
    { name: 'color1', label: 'Background colour 1', type: 'color', fallback: SM.DEFAULTS.color1 },
    { name: 'color2', label: 'Background colour 2 (gradient)', type: 'color', fallback: SM.DEFAULTS.color2 },
    { name: 'textColor', label: 'Text colour', type: 'color', fallback: SM.DEFAULTS.textColor },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: SM.DEFAULTS.accent },
  ],
  preview: (data) => {
    const canvas = postCanvas(data);
    canvas.setAttribute('aria-label', 'Social post preview');
    const box = h('div', { class: 'preview-box' });
    box.append(canvas);
    return box;
  },
  outputs: (data) => {
    const d = SM.normalize(data);
    return [{ label: 'Post image (PNG)', name: `${fileBase(d.handle || d.headline)}-${d.format}.png`, type: 'image/png',
      make: () => canvasToPng(postCanvas(data)), download: true, save: true }];
  },
};

function postCanvas(data) {
  const post = SM.layoutPost(data, measurer());
  const canvas = document.createElement('canvas');
  canvas.width = post.width;
  canvas.height = post.height;
  drawPost(canvas, post);
  return canvas;
}

export const SERVICES = [websiteBuilder, logoMaker, websiteDesign, brandKit, seoTools, socialMedia];

export function serviceByKey(key) {
  return SERVICES.find((s) => s.key === key) || null;
}
