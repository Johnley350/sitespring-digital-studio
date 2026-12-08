// Brand Kit: colour scales, type pairing, voice and usage notes, exported as a brand guide page and a tokens file.
import { contrastRatio, escapeHtml, hexOr, mixHex, multiline, text as cleanText, wcagLevel } from './shared.mjs';
import { FONTS } from './website-design.core.mjs';

export const DEFAULTS = {
  name: 'Your Business',
  tagline: '',
  voice: 'Friendly, clear, confident',
  primary: '#2563eb',
  secondary: '#0f172a',
  accent: '#f59e0b',
  neutral: '#64748b',
  headingFont: 'Georgia',
  bodyFont: 'Arial',
  logoNotes: '',
  doNots: '',
};

const STEPS = [['50', 0.92], ['100', 0.8], ['200', 0.62], ['300', 0.42], ['400', 0.22], ['500', 0], ['600', -0.16], ['700', -0.32], ['800', -0.48], ['900', -0.64]];

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  return {
    name: cleanText(d.name, 60) || DEFAULTS.name,
    tagline: cleanText(d.tagline, 120),
    voice: multiline(d.voice, 300),
    primary: hexOr(d.primary, DEFAULTS.primary),
    secondary: hexOr(d.secondary, DEFAULTS.secondary),
    accent: hexOr(d.accent, DEFAULTS.accent),
    neutral: hexOr(d.neutral, DEFAULTS.neutral),
    headingFont: FONTS.includes(d.headingFont) ? d.headingFont : DEFAULTS.headingFont,
    bodyFont: FONTS.includes(d.bodyFont) ? d.bodyFont : DEFAULTS.bodyFont,
    logoNotes: multiline(d.logoNotes, 600),
    doNots: multiline(d.doNots, 600),
  };
}

// Ten steps from very light (50) to very dark (900). The 500 step is the colour itself.
export function scale(hex) {
  const base = hexOr(hex, '#000000');
  return STEPS.map(([name, t]) => ({
    name,
    hex: t >= 0 ? mixHex(base, '#ffffff', t) : mixHex(base, '#000000', -t),
  }));
}

export function palette(input) {
  const d = normalize(input);
  return {
    primary: scale(d.primary),
    secondary: scale(d.secondary),
    accent: scale(d.accent),
    neutral: scale(d.neutral),
  };
}

export function brandTokens(input) {
  const d = normalize(input);
  const p = palette(d);
  const colours = {};
  for (const role of ['primary', 'secondary', 'accent', 'neutral']) {
    colours[role] = Object.fromEntries(p[role].map((s) => [s.name, s.hex]));
  }
  return {
    name: d.name,
    tagline: d.tagline,
    voice: d.voice.split(/[,\n]/).map((w) => w.trim()).filter(Boolean),
    colors: colours,
    fonts: { heading: d.headingFont, body: d.bodyFont },
  };
}

export function brandJson(input) {
  return JSON.stringify(brandTokens(input), null, 2) + '\n';
}

export function brandGuideHtml(input) {
  const d = normalize(input);
  const p = palette(d);
  const swatch = (role, label, hex) => {
    const onWhite = contrastRatio(hex, '#ffffff');
    const onInk = contrastRatio(hex, '#0f172a');
    return `<div class="swatch"><div class="chip" style="background:${escapeHtml(hex)}"></div><b>${escapeHtml(label)}</b> <code>${escapeHtml(hex)}</code><br><small>On white ${onWhite.toFixed(1)}:1 (${escapeHtml(wcagLevel(onWhite))}); on dark ${onInk.toFixed(1)}:1</small></div>`;
  };
  const roles = [['Primary', d.primary], ['Secondary', d.secondary], ['Accent', d.accent], ['Neutral', d.neutral]];
  const shadesRows = Object.entries(p).map(([role, steps]) =>
    `<div class="scale"><h3>${escapeHtml(role)}</h3>${steps.map((s) => `<span class="step" title="${escapeHtml(s.name)} ${escapeHtml(s.hex)}" style="background:${escapeHtml(s.hex)}"></span>`).join('')}</div>`).join('');
  const list = (value) => value.split(/\n|,/).map((x) => x.trim()).filter(Boolean);
  const voice = list(d.voice).map((w) => `<li>${escapeHtml(w)}</li>`).join('');
  const doNots = list(d.doNots).map((w) => `<li>${escapeHtml(w)}</li>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(d.name)} brand guide</title>
<style>
body{margin:0;font-family:${escapeHtml(d.bodyFont)},sans-serif;color:#0f172a;background:#ffffff;line-height:1.6}
.wrap{max-width:900px;margin:0 auto;padding:32px 20px}
h1,h2{font-family:${escapeHtml(d.headingFont)},serif;margin:0 0 12px}
h1{font-size:2.4rem;color:${escapeHtml(d.primary)}}h2{font-size:1.4rem;border-bottom:2px solid ${escapeHtml(d.accent)};padding-bottom:6px;margin-top:36px}
.swatches{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}
.chip{height:90px;border-radius:12px;border:1px solid rgba(0,0,0,.1);margin-bottom:8px}
.scale{margin-top:18px}.scale h3{margin:0 0 6px;font-size:1rem}
.step{display:inline-block;width:48px;height:36px;margin-right:2px}
ul{padding-left:20px}
</style></head><body><div class="wrap">
<h1>${escapeHtml(d.name)}</h1>
<p>${escapeHtml(d.tagline)}</p>
<h2>Colour</h2>
<div class="swatches">${roles.map(([label, hex]) => swatch(label, label, hex)).join('')}</div>
${shadesRows}
<h2>Typography</h2>
<p><b style="font-family:${escapeHtml(d.headingFont)}, serif">Heading: ${escapeHtml(d.headingFont)}</b></p>
<p style="font-family:${escapeHtml(d.bodyFont)}, sans-serif">Body: ${escapeHtml(d.bodyFont)}. Short paragraphs, clear sentences, plenty of space.</p>
<h2>Voice</h2>
<ul>${voice || '<li>Add the words that describe how the brand sounds.</li>'}</ul>
<h2>Logo use</h2>
<p>${escapeHtml(d.logoNotes).replace(/\n/g, '<br>') || 'Add notes on clear space, minimum size and placement.'}</p>
<h2>Do not</h2>
<ul>${doNots || '<li>Add the things the brand should never do.</li>'}</ul>
</div></body></html>
`;
}
