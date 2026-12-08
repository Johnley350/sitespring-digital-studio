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

// What the editor gives the services: the project's photos, and their data for a page that embeds one.
// Outside an editor (for example in tests) every lookup is empty.
const NO_CONTEXT = {
  photos: async () => [], image: () => '', loadImage: async () => '', logo: () => null, redraw: () => {}, onPhotosChanged: () => {},
};

// The owner's Logo Maker logo, drawn for a brand guide: the full logo and its reversed version for dark backgrounds.
function brandLogos(ctx) {
  const logo = ctx.logo();
  return logo ? { logo: logoSvg(logo.data), logoReversed: logoSvg({ ...logo.data, variant: 'reversed' }) } : {};
}
const countText = (value, max) => `${String(value ?? '').length} / ${max}`;

// One field of a form. The change is reported with set(name, value). A field with a length limit shows a counter.
export function fieldEl(f, value, set) {
  const id = `fld-${f.name}`;
  const counter = f.max ? h('small', { class: 'count', text: countText(value, f.max) }) : null;
  const onText = (e) => {
    set(e.target.value);
    if (counter) counter.textContent = countText(e.target.value, f.max);
  };
  let input;
  if (f.type === 'textarea') {
    input = h('textarea', { id, rows: f.rows || 3, maxlength: f.max, value: value ?? '', oninput: onText });
  } else if (f.type === 'color') {
    input = h('input', { id, type: 'color', value: hexFor(value, f.fallback), oninput: (e) => set(e.target.value) });
  } else if (f.type === 'select') {
    input = h('select', { id, value: value ?? f.fallback, onchange: (e) => set(e.target.value) },
      f.options.map(([v, label]) => h('option', { value: v, text: label })));
  } else if (f.type === 'number') {
    input = h('input', { id, type: 'number', min: f.min, max: f.max, step: f.step || 1, value: value ?? f.fallback,
      oninput: (e) => set(Number(e.target.value)) });
  } else {
    input = h('input', { id, type: 'text', maxlength: f.max, value: value ?? '', oninput: onText });
  }
  return h('div', { class: 'field' }, h('label', { for: id, text: f.label }), input, counter);
}

// A photo from the project's own files, for a page that shows it. Empty means no photo.
function photoField(f, value, set, ctx) {
  const id = `fld-${f.name}`;
  const note = h('small', { class: 'muted', text: 'Upload a photo under Project files, then choose it here.' });
  const select = h('select', { id, onchange: (e) => set(e.target.value || null) }, h('option', { value: '', text: 'No photo' }));
  // Reads the project's photos again, so a photo uploaded or removed under Project files shows up here at once.
  const fill = () => Promise.resolve()
    .then(() => ctx.photos())
    .then((files) => {
      select.replaceChildren(h('option', { value: '', text: 'No photo' }),
        ...files.map((file) => h('option', { value: file.id, text: file.name })));
      if (value && !files.some((file) => file.id === value)) {
        select.append(h('option', { value, text: 'Photo removed from project files' }));
      }
      select.value = value || '';
    })
    .catch((err) => { note.textContent = `The photos could not be loaded: ${err.message}`; });
  fill();
  ctx.onPhotosChanged(fill);
  return h('div', { class: 'field' }, h('label', { for: id, text: f.label }), select, note);
}

// A photo as a small JPEG data URL (longest side at most max pixels), so a page that embeds it stays light.
export async function photoDataUrl(blob, max = 1600) {
  // from-image applies the photo's EXIF rotation, so a phone photo keeps its upright orientation in the export.
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.84);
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

// The form for a service's fields. A field's group, when it starts a new one, gets a heading above it.
export function formFields(service, data, set, ctx = NO_CONTEXT) {
  const out = [];
  let group = null;
  for (const f of service.fields) {
    if (f.group && f.group !== group) out.push(h('h3', { class: 'form-group', text: f.group }));
    group = f.group || null;
    const change = (v) => set(f.name, v);
    if (f.type === 'services') out.push(servicesField(f, data[f.name], change));
    else if (f.type === 'photo') out.push(photoField(f, data[f.name], change, ctx));
    else out.push(fieldEl(f, data[f.name], change));
  }
  return out;
}

// ---------- previews ----------

// Shows generated site HTML inside a shadow root. The page's own CSP forbids inline <style>, so the
// stylesheet is applied with a constructed stylesheet (not blocked) and the page's selectors are mapped to the host.
export function sitePreview(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  // The page's selectors are mapped to the host. url(...) is left alone, so an embedded photo's data is never altered.
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    .replace(/url\([^)]*\)|:root\b|\bbody\b/g, (m) => (m.startsWith('url(') ? m : m === ':root' ? ':host' : '.sp-page'));
  const host = h('div', { class: 'site-preview' });
  const root = host.attachShadow({ mode: 'open' });
  // Browsers without constructed stylesheets (Safari before 16.4) show the page's text without its styles, instead of failing.
  if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in ShadowRoot.prototype) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  }
  const page = h('div', { class: 'sp-page' });
  page.append(...[...doc.body.childNodes].map((n) => document.importNode(n, true)));
  // A link in the preview only shows the page: it must not open a new page or move the app to another screen.
  page.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a')) e.preventDefault(); });
  root.append(page);
  return host;
}

// The width of a line of text in a font, as the browser measures it: measure(text, size, weight) in px.
function measurer(family = 'Arial, Helvetica, sans-serif') {
  const ctx = document.createElement('canvas').getContext('2d');
  return (text, size, weight) => {
    ctx.font = `${weight} ${size}px ${family}`;
    return ctx.measureText(text).width;
  };
}

// A logo is fitted with the browser's measure of its own font, so its text fits in the font it is drawn in.
// The same fit is used by the preview, the exports and the brand guide.
const logoMeasure = (data) => measurer(LM.fontStack(LM.normalize(data).font));
const logoSvg = (data) => LM.buildLogoSvg(data, logoMeasure(data));

function drawPost(canvas, post, photo = null) {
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
  if (photo && post.photo) {
    // The photo fills the frame, cropped from its middle, and is darkened so the text stays readable on it.
    const scale = Math.max(canvas.width / photo.naturalWidth, canvas.height / photo.naturalHeight);
    const w = photo.naturalWidth * scale;
    const hgt = photo.naturalHeight * scale;
    ctx.drawImage(photo, (canvas.width - w) / 2, (canvas.height - hgt) / 2, w, hgt);
    ctx.fillStyle = `rgba(0, 0, 0, ${post.overlay})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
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
  video: true,
  defaults: () => clone(WB.DEFAULTS),
  fields: [
    { name: 'business', label: 'Business name', type: 'text', max: WB.LIMITS.business, group: 'Front page' },
    { name: 'headline', label: 'Headline', type: 'text', max: WB.LIMITS.headline },
    { name: 'subheadline', label: 'Supporting line', type: 'textarea', max: WB.LIMITS.subheadline, rows: 2 },
    { name: 'button', label: 'Button text', type: 'text', max: WB.LIMITS.button },
    { name: 'heroPhoto', label: 'Front-page photo (optional)', type: 'photo' },
    { name: 'services', label: 'Services', type: 'services', group: 'Services' },
    { name: 'about', label: 'About the business', type: 'textarea', max: WB.LIMITS.about, rows: 4, group: 'About' },
    { name: 'email', label: 'Contact email', type: 'text', max: WB.LIMITS.email, group: 'Contact' },
    { name: 'phone', label: 'Phone', type: 'text', max: WB.LIMITS.phone },
    { name: 'address', label: 'Address', type: 'textarea', max: WB.LIMITS.address, rows: 2 },
    { name: 'hours', label: 'Opening hours (optional, one line per day)', type: 'textarea', max: WB.LIMITS.hours, rows: 3 },
    { name: 'description', label: 'Search description (shown in Google results)', type: 'textarea', max: WB.LIMITS.description,
      rows: 2, group: 'Search and sharing' },
    { name: 'primary', label: 'Accent colour', type: 'color', fallback: WB.DEFAULTS.primary, group: 'Look' },
    { name: 'ink', label: 'Text colour', type: 'color', fallback: WB.DEFAULTS.ink },
    { name: 'background', label: 'Background colour', type: 'color', fallback: WB.DEFAULTS.background },
  ],
  // The hero photo loads through the editor's image context: a page shows it once the file is read.
  preview: (data, ctx = NO_CONTEXT) => sitePreview(WB.buildSiteHtml(data, { heroImage: ctx.image(data.heroPhoto) })),
  outputs: (data, ctx = NO_CONTEXT) => {
    const make = async () => WB.buildSiteHtml(data, { heroImage: await ctx.loadImage(data.heroPhoto) });
    return [
      { label: 'Website file (.html)', name: `${fileBase(data.business)}.html`, type: 'text/html', make, download: true, save: false },
      { label: 'Save website source to files', name: `${fileBase(data.business)}-website.txt`, type: 'text/plain', make, download: false, save: true },
    ];
  },
};

const logoMaker = {
  key: 'logo-maker',
  label: 'Logo Maker',
  summary: 'A simple wordmark-and-badge logo in SVG and PNG.',
  video: true,
  defaults: () => clone(LM.DEFAULTS),
  fields: [
    { name: 'name', label: 'Business name', type: 'text', max: 60 },
    { name: 'tagline', label: 'Tagline (optional)', type: 'text', max: 80 },
    { name: 'initials', label: 'Initials in the badge (leave empty to use the name)', type: 'text', max: 4 },
    { name: 'shape', label: 'Badge shape', type: 'select', fallback: LM.DEFAULTS.shape,
      options: LM.SHAPES.map((s) => [s, { rounded: 'Rounded square', circle: 'Circle', shield: 'Shield', hexagon: 'Hexagon', none: 'No badge' }[s]]) },
    { name: 'layout', label: 'Layout', type: 'select', fallback: LM.DEFAULTS.layout,
      options: [['horizontal', 'Side by side'], ['stacked', 'Stacked']] },
    { name: 'variant', label: 'Version', type: 'select', fallback: LM.DEFAULTS.variant,
      options: [['color', 'Full colour'], ['mono', 'One colour'], ['reversed', 'Reversed (for dark backgrounds)'], ['mark', 'Icon only']] },
    { name: 'font', label: 'Font', type: 'select', fallback: LM.DEFAULTS.font, options: LM.FONTS.map((f) => [f, f]) },
    { name: 'primary', label: 'Main colour', type: 'color', fallback: LM.DEFAULTS.primary },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: LM.DEFAULTS.accent },
  ],
  preview: (data) => {
    const wrap = h('div', { class: 'preview-box' });
    wrap.append(svgPreview(logoSvg(data), `${data.name || 'Logo'} logo preview`));
    const fit = LM.logoText(data, logoMeasure(data));
    const cut = [fit.name.cut && 'name', fit.tagline.cut && 'tagline'].filter(Boolean);
    if (cut.length && LM.normalize(data).variant !== 'mark') {
      wrap.append(h('p', { class: 'muted small', text: `The ${cut.join(' and ')} is too long for the logo, so the end is shown as “…”. Shorten the ${cut.join(' and ')} to show all of it.` }));
    }
    wrap.append(...LM.logoChecks(data).map((c) => h('div', { class: 'check' },
      h('span', { text: c.label }),
      h('span', { class: `pill ${c.level === 'Fails' ? 'bad' : 'ok'}`, text: `${c.ratio}:1 · ${c.level}` }))));
    return wrap;
  },
  outputs: (data) => [
    { label: 'Logo (SVG)', name: `${fileBase(data.name)}-logo.svg`, type: 'image/svg+xml',
      make: () => logoSvg(data), download: true, save: true },
    { label: 'Logo (PNG, 2×)', name: `${fileBase(data.name)}-logo.png`, type: 'image/png',
      make: () => svgToPng(logoSvg(data)), download: true, save: true },
    { label: 'Reversed logo for dark backgrounds (SVG)', name: `${fileBase(data.name)}-logo-reversed.svg`, type: 'image/svg+xml',
      make: () => logoSvg({ ...data, variant: 'reversed' }), download: true, save: true },
    { label: 'Icon (PNG, 512 px)', name: `${fileBase(data.name)}-icon.png`, type: 'image/png',
      make: () => svgToPng(logoSvg({ ...data, variant: 'mark' }), 1), download: true, save: true },
  ],
};

const websiteDesign = {
  key: 'website-design',
  label: 'Website Design',
  summary: 'Colours, type, spacing and a contrast check, ready as CSS tokens and a style guide.',
  video: true,
  defaults: () => clone(WD.DEFAULTS),
  fields: [
    { name: 'primary', label: 'Primary colour', type: 'color', fallback: WD.DEFAULTS.primary, group: 'Colours' },
    { name: 'secondary', label: 'Secondary colour', type: 'color', fallback: WD.DEFAULTS.secondary },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: WD.DEFAULTS.accent },
    { name: 'background', label: 'Page background', type: 'color', fallback: WD.DEFAULTS.background },
    { name: 'surface', label: 'Card surface', type: 'color', fallback: WD.DEFAULTS.surface },
    { name: 'ink', label: 'Text colour', type: 'color', fallback: WD.DEFAULTS.ink },
    { name: 'darkBackground', label: 'Dark theme background', type: 'color', fallback: WD.DEFAULTS.darkBackground, group: 'Dark theme' },
    { name: 'darkInk', label: 'Dark theme text', type: 'color', fallback: WD.DEFAULTS.darkInk },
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
    const swatches = ['primary', 'secondary', 'accent', 'background', 'surface', 'ink', 'darkBackground', 'darkInk'].map((k) => {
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
  video: true,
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
  preview: (data, ctx = NO_CONTEXT) => {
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
    const logo = ctx.logo();
    box.append(h('h3', { text: 'Logo' }), logo
      ? h('div', null, h('p', { class: 'muted small', text: `From your Logo Maker project “${logo.name}”.` }), svgPreview(logoSvg(logo.data), 'Brand logo'))
      : h('p', { class: 'muted small', text: 'No logo yet. Make one in the Logo Maker and it will appear in this guide.' }));
    return box;
  },
  outputs: (data, ctx = NO_CONTEXT) => [
    { label: 'Brand guide (HTML)', name: `${fileBase(data.name)}-brand-guide.html`, type: 'text/html',
      make: () => BK.brandGuideHtml(data, brandLogos(ctx)), download: true, save: false },
    { label: 'Brand data (JSON)', name: `${fileBase(data.name)}-brand.json`, type: 'application/json',
      make: () => BK.brandJson(data), download: true, save: true },
  ],
};

// How the page's title and description read in a search result. The domain is a placeholder, not the owner's site.
function serpCard(serp) {
  const card = h('div', { class: 'serp-card', 'aria-label': 'Search result preview' });
  card.style.background = '#ffffff';
  card.style.border = '1px solid #dadce0';
  card.style.borderRadius = '12px';
  card.style.padding = '14px 16px';
  card.style.fontFamily = 'Arial, Helvetica, sans-serif';
  const site = h('div', { text: 'yoursite.com' });
  site.style.color = '#4d5156';
  site.style.fontSize = '13px';
  const title = h('div', { text: serp.title });
  title.style.color = '#1a0dab';
  title.style.fontSize = '20px';
  title.style.margin = '4px 0';
  const desc = h('div', { text: serp.description });
  desc.style.color = '#4d5156';
  desc.style.fontSize = '14px';
  desc.style.lineHeight = '1.5';
  card.append(site, title, desc);
  return h('div', null, h('p', { class: 'muted small', text: 'How the page may appear in search results.' }), card);
}

const seoTools = {
  key: 'seo-tools',
  label: 'SEO Tools',
  summary: 'A page check for title, description, headings, keyword use and sharing tags, with a report.',
  video: true,
  defaults: () => ({ keyword: '', title: '', description: '', h1: '', html: '' }),
  fields: [
    { name: 'keyword', label: 'Main keyword (optional)', type: 'text', max: 80 },
    { name: 'title', label: 'Page title', type: 'text', max: 200 },
    { name: 'description', label: 'Meta description', type: 'textarea', max: 400, rows: 2 },
    { name: 'h1', label: 'Main heading (H1)', type: 'text', max: 200 },
    { name: 'html', label: 'Paste the page HTML for a full check (optional)', type: 'textarea', max: 60000, rows: 5 },
  ],
  preview: (data) => {
    const result = SEO.auditPage(data);
    const box = h('div', { class: 'preview-box' });
    box.append(
      serpCard(result.serp),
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
  video: true,
  defaults: () => clone(SM.DEFAULTS),
  fields: [
    { name: 'format', label: 'Size', type: 'select', fallback: SM.DEFAULTS.format,
      options: Object.entries(SM.FORMATS).map(([k, f]) => [k, f.label]) },
    { name: 'headline', label: 'Headline', type: 'textarea', max: 140, rows: 2 },
    { name: 'body', label: 'Supporting text', type: 'textarea', max: 240, rows: 3 },
    { name: 'handle', label: 'Handle or website', type: 'text', max: 40 },
    { name: 'background', label: 'Background', type: 'select', fallback: SM.DEFAULTS.background,
      options: [['gradient', 'Gradient'], ['solid', 'Solid colour']] },
    { name: 'photo', label: 'Background photo (optional, replaces the colours)', type: 'photo' },
    { name: 'color1', label: 'Background colour 1', type: 'color', fallback: SM.DEFAULTS.color1 },
    { name: 'color2', label: 'Background colour 2 (gradient)', type: 'color', fallback: SM.DEFAULTS.color2 },
    { name: 'textColor', label: 'Text colour', type: 'color', fallback: SM.DEFAULTS.textColor },
    { name: 'accent', label: 'Accent colour', type: 'color', fallback: SM.DEFAULTS.accent },
  ],
  preview: (data, ctx = NO_CONTEXT) => {
    const post = SM.layoutPost(data, measurer());
    const canvas = postCanvas(data, true, photoImage(ctx.image(post.photo), ctx));
    canvas.setAttribute('aria-label', 'Social post preview');
    const { ratio, level } = post.contrast;
    const weak = level === 'Fails';
    const over = ratio === null;
    const box = h('div', { class: 'preview-box' }, canvas,
      h('div', { class: 'check' },
        h('span', { text: 'Text contrast' }),
        h('span', { class: `pill ${weak ? 'bad' : 'ok'}`, text: over ? 'Over the photo' : `${ratio}:1 · ${level}` }),
        h('small', { text: over ? 'The photo is darkened behind the text, so light text stays readable.'
          : weak ? 'Hard to read on this background. Pick a darker or lighter text colour.' : 'Easy to read at this size.' })));
    if (post.fit.truncated) {
      box.append(h('p', { class: 'alert', role: 'status', text: 'Some text was shortened to fit. Shorten the headline or supporting text to keep every word.' }));
    }
    if (post.safeZone) {
      box.append(h('p', { class: 'muted small', text: 'The shaded bands are where Instagram and Facebook show their own controls. Keep text out of them.' }));
    }
    return box;
  },
  outputs: (data, ctx = NO_CONTEXT) => {
    const d = SM.normalize(data);
    return [{ label: 'Post image (PNG)', name: `${fileBase(d.handle || d.headline)}-${d.format}.png`, type: 'image/png',
      make: async () => canvasToPng(postCanvas(data, false, await decodedPhoto(await ctx.loadImage(d.photo)))), download: true, save: true }];
  },
};

// The preview's copy of a photo. Its first load draws the preview again; until then the gradient shows.
const PHOTO_CACHE = new Map();
function photoImage(url, ctx) {
  if (!url) return null;
  let img = PHOTO_CACHE.get(url);
  if (!img) {
    img = new Image();
    img.onload = () => ctx.redraw();
    img.src = url;
    PHOTO_CACHE.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

// A photo from its data URL, fully decoded and ready to draw. Null when there is no usable photo.
async function decodedPhoto(url) {
  if (!url) return null;
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

// The post as a canvas. With guides, the bands a story's app controls cover are shaded (preview only, never in the PNG).
function postCanvas(data, guides = false, photo = null) {
  const post = SM.layoutPost(data, measurer());
  const canvas = document.createElement('canvas');
  canvas.width = post.width;
  canvas.height = post.height;
  drawPost(canvas, post, photo);
  if (guides && post.safeZone) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.fillRect(0, 0, post.width, post.safeZone.top);
    ctx.fillRect(0, post.height - post.safeZone.bottom, post.width, post.safeZone.bottom);
  }
  return canvas;
}

export const SERVICES = [websiteBuilder, logoMaker, websiteDesign, brandKit, seoTools, socialMedia];

export function serviceByKey(key) {
  return SERVICES.find((s) => s.key === key) || null;
}
