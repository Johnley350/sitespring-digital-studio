// Website Design: a style system for a site (colours, type scale, radius, spacing, shadow and focus, light and dark).
// Produces CSS variables, a checked colour set and a style-guide page.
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
  darkBackground: '#0f172a',
  darkInk: '#f1f5f9',
  headingFont: 'Georgia',
  bodyFont: 'Arial',
  baseSize: 16,
  radius: 8,
  spacing: 'comfortable',
};

// Used for the dark theme's surface and for text on a light colour. Both are fixed so the tokens stay predictable.
const DARK_SURFACE = '#1e293b';
const DARK_TEXT_ON_LIGHT = '#0f172a';

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  return {
    primary: hexOr(d.primary, DEFAULTS.primary),
    secondary: hexOr(d.secondary, DEFAULTS.secondary),
    accent: hexOr(d.accent, DEFAULTS.accent),
    background: hexOr(d.background, DEFAULTS.background),
    surface: hexOr(d.surface, DEFAULTS.surface),
    ink: hexOr(d.ink, DEFAULTS.ink),
    darkBackground: hexOr(d.darkBackground, DEFAULTS.darkBackground),
    darkInk: hexOr(d.darkInk, DEFAULTS.darkInk),
    headingFont: FONTS.includes(d.headingFont) ? d.headingFont : DEFAULTS.headingFont,
    bodyFont: FONTS.includes(d.bodyFont) ? d.bodyFont : DEFAULTS.bodyFont,
    baseSize: Math.round(clampNumber(d.baseSize, 14, 20, DEFAULTS.baseSize)),
    radius: Math.round(clampNumber(d.radius, 0, 24, DEFAULTS.radius)),
    spacing: Object.keys(SPACING).includes(d.spacing) ? d.spacing : DEFAULTS.spacing,
  };
}

// The readable text colour on a solid colour: white, or the dark text colour, whichever contrasts more.
export function onColor(bg) {
  return contrastRatio('#ffffff', bg) >= contrastRatio(DARK_TEXT_ON_LIGHT, bg) ? '#ffffff' : DARK_TEXT_ON_LIGHT;
}

// Pairs that must stay readable. Body text needs 4.5:1; large text and interface parts need 3:1.
export function contrastPairs(input) {
  const d = normalize(input);
  const pairs = [
    { name: 'Body text on background', fg: d.ink, bg: d.background, min: 4.5 },
    { name: 'Body text on surface', fg: d.ink, bg: d.surface, min: 4.5 },
    { name: 'Button text on primary', fg: onColor(d.primary), bg: d.primary, min: 4.5 },
    { name: 'Primary on background (links, headings)', fg: d.primary, bg: d.background, min: 3 },
    { name: 'Accent on background', fg: d.accent, bg: d.background, min: 3 },
    { name: 'Dark mode text on dark background', fg: d.darkInk, bg: d.darkBackground, min: 4.5 },
    { name: 'Primary on dark background', fg: d.primary, bg: d.darkBackground, min: 3 },
  ];
  return pairs.map((p) => {
    const ratio = contrastRatio(p.fg, p.bg);
    return { ...p, ratio: Math.round(ratio * 100) / 100, level: wcagLevel(ratio), pass: ratio >= p.min };
  });
}

function stack(font) {
  return font === 'Georgia' || font === 'Times New Roman' ? `"${font}", serif` : `"${font}", sans-serif`;
}

// A type scale in steps of 1.2 from the base size: sm is one step down, lg, xl, 2xl and 3xl are up.
export function typeScale(baseSize) {
  const step = (n) => Math.round(baseSize * 1.2 ** n * 100) / 100;
  return { sm: step(-1), lg: step(1), xl: step(2), '2xl': step(3), '3xl': step(4) };
}

export function tokensCss(input) {
  const d = normalize(input);
  const unit = SPACING[d.spacing];
  const t = typeScale(d.baseSize);
  const dark = [
    `--color-background: ${d.darkBackground};`,
    `--color-surface: ${DARK_SURFACE};`,
    `--color-ink: ${d.darkInk};`,
    '--shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 4px 14px rgba(0, 0, 0, 0.35);',
    'color-scheme: dark;',
  ].map((line) => `    ${line}`).join('\n');
  return `:root {
  --color-primary: ${d.primary};
  --color-on-primary: ${onColor(d.primary)};
  --color-secondary: ${d.secondary};
  --color-accent: ${d.accent};
  --color-background: ${d.background};
  --color-surface: ${d.surface};
  --color-ink: ${d.ink};
  --font-heading: ${stack(d.headingFont)};
  --font-body: ${stack(d.bodyFont)};
  --font-size-base: ${d.baseSize}px;
  --text-sm: ${t.sm}px;
  --text-lg: ${t.lg}px;
  --text-xl: ${t.xl}px;
  --text-2xl: ${t['2xl']}px;
  --text-3xl: ${t['3xl']}px;
  --line-height-body: 1.6;
  --line-height-heading: 1.2;
  --radius: ${d.radius}px;
  --space-unit: ${unit}px;
  --shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 4px 14px rgba(15, 23, 42, 0.08);
  --focus-ring: 0 0 0 3px ${d.primary}66;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
${dark}
  }
}
:root[data-theme="dark"] {
${dark}
}
`;
}

export function styleGuideHtml(input) {
  const d = normalize(input);
  const pairs = contrastPairs(d);
  const rows = pairs.map((p) => `<tr><td>${escapeHtml(p.name)}</td><td>${p.ratio}:1</td><td>${escapeHtml(p.level)}</td><td>${p.pass ? 'Meets target' : 'Needs a darker or lighter colour'}</td></tr>`).join('');
  const swatches = [
    ['Primary', d.primary], ['Secondary', d.secondary], ['Accent', d.accent], ['Background', d.background],
    ['Surface', d.surface], ['Text', d.ink], ['Dark background', d.darkBackground], ['Dark text', d.darkInk],
  ].map(([name, hex]) => `<div class="sw"><span class="chip" style="--sw:${escapeHtml(hex)}"></span><b>${escapeHtml(name)}</b><code>${escapeHtml(hex)}</code></div>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Style guide</title>
<style>
${tokensCss(d)}
body{margin:0;background:var(--color-background);color:var(--color-ink);font-family:var(--font-body);font-size:var(--font-size-base);line-height:var(--line-height-body)}
.wrap{max-width:900px;margin:0 auto;padding:calc(var(--space-unit)*4) 20px}
h1,h2,h3{font-family:var(--font-heading);line-height:var(--line-height-heading);margin:0 0 calc(var(--space-unit)*2)}
h1{font-size:var(--text-3xl)}h2{font-size:var(--text-2xl);margin-top:calc(var(--space-unit)*4)}h3{font-size:var(--text-xl)}
.lead{font-size:var(--text-lg)}.small{font-size:var(--text-sm)}
.swatches{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.sw{border:1px solid rgba(0,0,0,.1);border-radius:var(--radius);padding:8px;background:var(--color-background)}
.chip{display:block;height:48px;border-radius:calc(var(--radius) - 2px);background:var(--sw);margin-bottom:6px}
.sw b{display:block;font-size:var(--text-sm)}.sw code{font-size:12px;opacity:.75}
.surface{background:var(--color-surface);border-radius:var(--radius);box-shadow:var(--shadow);padding:calc(var(--space-unit)*3);margin:calc(var(--space-unit)*3) 0}
.btn{display:inline-block;background:var(--color-primary);color:var(--color-on-primary);border:2px solid var(--color-primary);border-radius:var(--radius);padding:calc(var(--space-unit)*2) calc(var(--space-unit)*3);font:inherit;font-weight:700;margin-right:8px}
.btn.outline{background:transparent;color:var(--color-primary)}
.btn:focus-visible,.field:focus-visible,a:focus-visible{outline:none;box-shadow:var(--focus-ring)}
.field{font:inherit;border:1px solid rgba(0,0,0,.25);border-radius:var(--radius);padding:calc(var(--space-unit)*1.5) calc(var(--space-unit)*2);background:var(--color-background);color:var(--color-ink);width:min(100%,320px)}
a{color:var(--color-primary)}
.accent{color:var(--color-accent);font-weight:700}
.dark-demo{background:${d.darkBackground};color:${d.darkInk};border-radius:var(--radius);padding:calc(var(--space-unit)*3);margin:calc(var(--space-unit)*3) 0;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.dark-demo .btn{background:${d.primary};border-color:${d.primary};color:${onColor(d.primary)}}
table{border-collapse:collapse;width:100%;margin-top:12px}td,th{border-bottom:1px solid rgba(0,0,0,.12);padding:8px;text-align:left;vertical-align:top}
pre{background:var(--color-surface);border-radius:var(--radius);padding:calc(var(--space-unit)*2);overflow:auto;font-size:var(--text-sm)}
</style></head>
<body><div class="wrap">
<h1>Style guide</h1>
<p class="lead">The colours, type and spacing for this site. Every value below is a CSS token, so the page follows the same rules everywhere.</p>
<h2>Colours</h2>
<div class="swatches">${swatches}</div>
<h2>Type</h2>
<h1>Heading level one</h1>
<h2>Heading level two</h2>
<h3>Heading level three</h3>
<p>Body text sits on the background colour and uses the body font, size and line height. <a href="#">This link</a> uses the primary colour. <span class="accent">Accent text</span> highlights key points.</p>
<p class="small">Small text is used for captions, labels and fine print.</p>
<h2>Buttons and fields</h2>
<p><a class="btn" href="#">Primary button</a><a class="btn outline" href="#">Secondary button</a></p>
<p><input class="field" type="text" placeholder="Focus me to see the focus ring" aria-label="Example field"></p>
<h2>Cards</h2>
<div class="surface"><h3>Card title</h3><p>A surface panel with a radius and a soft shadow, for cards, notes and sidebars.</p></div>
<h2>Dark theme</h2>
<p>The page switches to these values when the viewer prefers a dark theme, or when the site sets <code>data-theme="dark"</code>.</p>
<div class="dark-demo"><h3>Dark panel</h3><p>Text on the dark background.</p><a class="btn" href="#">Primary button</a></div>
<h2>Colour contrast</h2>
<table><thead><tr><th>Pair</th><th>Ratio</th><th>Level</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>
<h2>CSS tokens</h2>
<pre><code>${escapeHtml(tokensCss(d))}</code></pre>
</div></body></html>
`;
}
