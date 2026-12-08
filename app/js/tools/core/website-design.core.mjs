// Website Design: a style system for a site (colours, type, radius, spacing). Produces CSS variables, a checked colour set and a style-guide page.
import { clampNumber, contrastRatio, escapeHtml, hexOr, wcagLevel } from './shared.mjs';

export const FONTS = ['Georgia', 'Arial', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Courier New'];
export const SPACING = { compact: 4, comfortable: 6, roomy: 8 };

export const DEFAULTS = {
  primary: '#2563eb',
  secondary: '#7c3aed',
  accent: '#f59e0b',
  background: '#ffffff',
  surface: '#f1f5f9',
  ink: '#0f172a',
  headingFont: 'Georgia',
  bodyFont: 'Arial',
  baseSize: 16,
  radius: 8,
  spacing: 'comfortable',
};

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  return {
    primary: hexOr(d.primary, DEFAULTS.primary),
    secondary: hexOr(d.secondary, DEFAULTS.secondary),
    accent: hexOr(d.accent, DEFAULTS.accent),
    background: hexOr(d.background, DEFAULTS.background),
    surface: hexOr(d.surface, DEFAULTS.surface),
    ink: hexOr(d.ink, DEFAULTS.ink),
    headingFont: FONTS.includes(d.headingFont) ? d.headingFont : DEFAULTS.headingFont,
    bodyFont: FONTS.includes(d.bodyFont) ? d.bodyFont : DEFAULTS.bodyFont,
    baseSize: Math.round(clampNumber(d.baseSize, 14, 20, DEFAULTS.baseSize)),
    radius: Math.round(clampNumber(d.radius, 0, 24, DEFAULTS.radius)),
    spacing: Object.keys(SPACING).includes(d.spacing) ? d.spacing : DEFAULTS.spacing,
  };
}

// Pairs that must stay readable. Body text needs 4.5:1; large text and interface parts need 3:1.
export function contrastPairs(input) {
  const d = normalize(input);
  const pairs = [
    { name: 'Body text on background', fg: d.ink, bg: d.background, min: 4.5 },
    { name: 'Body text on surface', fg: d.ink, bg: d.surface, min: 4.5 },
    { name: 'White text on primary button', fg: '#ffffff', bg: d.primary, min: 4.5 },
    { name: 'Primary on background (links, headings)', fg: d.primary, bg: d.background, min: 3 },
    { name: 'Accent on background', fg: d.accent, bg: d.background, min: 3 },
  ];
  return pairs.map((p) => {
    const ratio = contrastRatio(p.fg, p.bg);
    return { ...p, ratio: Math.round(ratio * 100) / 100, level: wcagLevel(ratio), pass: ratio >= p.min };
  });
}

function stack(font) {
  return font === 'Georgia' || font === 'Times New Roman' ? `"${font}", serif` : `"${font}", sans-serif`;
}

export function tokensCss(input) {
  const d = normalize(input);
  const unit = SPACING[d.spacing];
  return `:root {
  --color-primary: ${d.primary};
  --color-secondary: ${d.secondary};
  --color-accent: ${d.accent};
  --color-background: ${d.background};
  --color-surface: ${d.surface};
  --color-ink: ${d.ink};
  --font-heading: ${stack(d.headingFont)};
  --font-body: ${stack(d.bodyFont)};
  --font-size-base: ${d.baseSize}px;
  --radius: ${d.radius}px;
  --space-unit: ${unit}px;
}
`;
}

export function styleGuideHtml(input) {
  const d = normalize(input);
  const pairs = contrastPairs(d);
  const rows = pairs.map((p) => `<tr><td>${escapeHtml(p.name)}</td><td>${p.ratio}:1</td><td>${escapeHtml(p.level)}</td><td>${p.pass ? 'Meets target' : 'Needs a darker or lighter colour'}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Style guide</title>
<style>
${tokensCss(d).replace(/^/gm, '')}
body{margin:0;background:var(--color-background);color:var(--color-ink);font-family:var(--font-body);font-size:var(--font-size-base);line-height:1.6}
.wrap{max-width:900px;margin:0 auto;padding:calc(var(--space-unit)*4) 20px}
h1,h2{font-family:var(--font-heading);line-height:1.2;margin:0 0 calc(var(--space-unit)*2)}
h1{font-size:2.25rem}h2{font-size:1.5rem}
.surface{background:var(--color-surface);border-radius:var(--radius);padding:calc(var(--space-unit)*3);margin:calc(var(--space-unit)*3) 0}
.btn{display:inline-block;background:var(--color-primary);color:#fff;border:0;border-radius:var(--radius);padding:calc(var(--space-unit)*2) calc(var(--space-unit)*3);font:inherit;font-weight:700}
a{color:var(--color-primary)}
.accent{color:var(--color-accent);font-weight:700}
table{border-collapse:collapse;width:100%;margin-top:12px}td,th{border-bottom:1px solid #0002;padding:8px;text-align:left}
</style></head>
<body><div class="wrap">
<h1>Style guide</h1>
<p>Body text sits on the background colour. <a href="#">This link</a> uses the primary colour. <span class="accent">Accent text</span> highlights key points.</p>
<h2>Heading level two</h2>
<div class="surface"><p>A surface panel for cards, notes and sidebars.</p><button class="btn" type="button">Primary button</button></div>
<h2>Colour contrast</h2>
<table><thead><tr><th>Pair</th><th>Ratio</th><th>Level</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>
</div></body></html>
`;
}
