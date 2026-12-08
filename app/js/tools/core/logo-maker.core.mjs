// Logo Maker: builds an SVG logo from a name, a mark shape, two colours and a font from a fixed list.
import { escapeHtml, hexOr, text as cleanText } from './shared.mjs';

export const SHAPES = ['rounded', 'circle', 'shield', 'hexagon', 'none'];
export const FONTS = ['Georgia', 'Arial', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Courier New'];
export const LAYOUTS = ['horizontal', 'stacked'];

export const DEFAULTS = {
  name: 'Your Business',
  tagline: '',
  initials: '',
  shape: 'rounded',
  primary: '#2563eb',
  accent: '#f59e0b',
  font: 'Georgia',
  layout: 'horizontal',
};

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  return {
    name: cleanText(d.name, 60) || DEFAULTS.name,
    tagline: cleanText(d.tagline, 80),
    initials: cleanText(d.initials, 3).toUpperCase(),
    shape: SHAPES.includes(d.shape) ? d.shape : DEFAULTS.shape,
    primary: hexOr(d.primary, DEFAULTS.primary),
    accent: hexOr(d.accent, DEFAULTS.accent),
    font: FONTS.includes(d.font) ? d.font : DEFAULTS.font,
    layout: LAYOUTS.includes(d.layout) ? d.layout : DEFAULTS.layout,
  };
}

// Two letters from the name: first and last word, or the first two letters of one word.
export function initialsOf(name, override) {
  const typed = cleanText(override, 3).toUpperCase();
  if (typed) return typed;
  const words = cleanText(name, 60).split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return 'SS';
}

function shapeMarkup(shape, cx, cy, s, fill) {
  const x0 = cx - s / 2;
  const y0 = cy - s / 2;
  if (shape === 'circle') return `<circle cx="${cx}" cy="${cy}" r="${s / 2}" fill="${fill}"/>`;
  if (shape === 'rounded') return `<rect x="${x0}" y="${y0}" width="${s}" height="${s}" rx="${s * 0.22}" fill="${fill}"/>`;
  if (shape === 'shield') {
    return `<path d="M${x0} ${y0} L${x0 + s} ${y0} L${x0 + s} ${y0 + s * 0.55} Q${x0 + s} ${y0 + s * 0.95} ${cx} ${y0 + s} Q${x0} ${y0 + s * 0.95} ${x0} ${y0 + s * 0.55} Z" fill="${fill}"/>`;
  }
  if (shape === 'hexagon') {
    const pts = [];
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      pts.push(`${(cx + (s / 2) * Math.cos(a)).toFixed(1)},${(cy + (s / 2) * Math.sin(a)).toFixed(1)}`);
    }
    return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`;
  }
  return '';
}

export function buildLogoSvg(input) {
  const d = normalize(input);
  const stacked = d.layout === 'stacked';
  const W = stacked ? 480 : 760;
  const H = stacked ? 380 : 240;
  const s = 120;
  const cx = stacked ? W / 2 : 120;
  const cy = stacked ? 130 : H / 2;
  const initials = initialsOf(d.name, d.initials);
  const mark = d.shape === 'none'
    ? ''
    : shapeMarkup(d.shape, cx, cy, s, d.primary) + `<text x="${cx}" y="${cy + s * 0.14}" font-family="${escapeHtml(d.font)}" font-size="${s * 0.38}" font-weight="700" text-anchor="middle" fill="#ffffff">${escapeHtml(initials)}</text>`;
  const nameY = stacked ? 290 : 128;
  const nameX = stacked ? W / 2 : 220;
  const anchor = stacked ? 'middle' : 'start';
  const nameSize = stacked ? 40 : 46;
  const tagline = d.tagline
    ? `<text x="${nameX}" y="${nameY + (stacked ? 42 : 40)}" font-family="${escapeHtml(d.font)}" font-size="20" text-anchor="${anchor}" fill="${d.accent}">${escapeHtml(d.tagline)}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(d.name)} logo">` +
    mark +
    `<text x="${nameX}" y="${nameY}" font-family="${escapeHtml(d.font)}" font-size="${nameSize}" font-weight="700" text-anchor="${anchor}" fill="${d.primary}">${escapeHtml(d.name)}</text>` +
    tagline +
    `</svg>`;
}
