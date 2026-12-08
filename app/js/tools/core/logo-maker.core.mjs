// Logo Maker: builds an SVG logo from a name, a mark shape, two colours and a font from a fixed list.
// Four variants: the full-colour logo, a one-colour logo, a reversed logo for dark backgrounds, and the icon on its own.
// Text is fitted with a measure of the logo's font (the app passes the browser's own). A long name is set on up to two
// lines and shrunk only as far as it must be; a tagline is set on up to two lines. Text that still does not fit is cut
// with an ellipsis, and logoText reports it so the preview can say so. Nothing is squeezed or stretched.
import { contrastRatio, escapeHtml, hexOr, text as cleanText, wcagLevel } from './shared.mjs';

export const SHAPES = ['rounded', 'circle', 'shield', 'hexagon', 'none'];
export const FONTS = ['Georgia', 'Arial', 'Verdana', 'Trebuchet MS', 'Times New Roman', 'Courier New'];
// The CSS stack for each font: the font, then a generic family, so a missing font falls back the same way when drawn and when measured.
const STACKS = {
  Georgia: 'Georgia, serif',
  Arial: 'Arial, Helvetica, sans-serif',
  Verdana: 'Verdana, sans-serif',
  'Trebuchet MS': "'Trebuchet MS', sans-serif",
  'Times New Roman': "'Times New Roman', serif",
  'Courier New': "'Courier New', monospace",
};
export const fontStack = (font) => STACKS[FONTS.includes(font) ? font : 'Georgia'];
export const LAYOUTS = ['horizontal', 'stacked'];
export const VARIANTS = ['color', 'mono', 'reversed', 'mark'];

export const DEFAULTS = {
  name: 'Your Business',
  tagline: '',
  initials: '',
  shape: 'rounded',
  primary: '#2563eb',
  accent: '#f59e0b',
  font: 'Georgia',
  layout: 'horizontal',
  variant: 'color',
};

const INK = '#111827';
const WHITE = '#ffffff';
// Average width of a bold letter, as a share of its size. Used only when no measure of the font is given.
const LETTER = 0.62;
// The gap between lines of text, as a multiple of the text size.
const LINE = 1.12;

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
    variant: VARIANTS.includes(d.variant) ? d.variant : DEFAULTS.variant,
  };
}

// The colour of each part for the chosen variant. bg is null when the logo has no background.
export function palette(input) {
  const d = normalize(input);
  if (d.variant === 'mono') return { bg: null, name: INK, mark: INK, initials: WHITE, tagline: INK };
  if (d.variant === 'reversed') return { bg: d.primary, name: WHITE, mark: WHITE, initials: d.primary, tagline: WHITE };
  if (d.variant === 'mark') return { bg: null, name: null, mark: d.primary, initials: WHITE, tagline: null };
  return { bg: null, name: d.primary, mark: d.primary, initials: WHITE, tagline: d.accent };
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

const round = (n) => Math.round(n * 10) / 10;

// How wide a line of text is, in px, at a size and weight. Without a measure of the font, a rough estimate is used.
const estimate = (text, size, weight) => String(text).length * size * (weight >= 700 ? LETTER : 0.55);

// Breaks text into at most maxLines lines, each of which fits (fits(line) is true), breaking at words. A word too wide
// for a line is shortened with an ellipsis, and so is any text that would need more than maxLines. cut says text was left out.
function wrapLines(value, fits, maxLines) {
  const words = value.split(/\s+/).filter(Boolean);
  const lines = [];
  let cut = false;
  const shorten = (s) => {
    if (fits(s)) return s;
    cut = true;
    let t = s;
    while (t.length > 1 && !fits(`${t.trimEnd()}…`)) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  };
  let rest = words;
  while (rest.length && lines.length < maxLines) {
    if (!fits(rest[0])) {
      lines.push(shorten(rest[0]));
      rest = rest.slice(1);
      continue;
    }
    let line = rest[0];
    let used = 1;
    while (used < rest.length && fits(`${line} ${rest[used]}`)) {
      line = `${line} ${rest[used]}`;
      used += 1;
    }
    lines.push(line);
    rest = rest.slice(used);
  }
  if (rest.length) {
    // The text left over joins the last line, which is then shortened to fit.
    cut = true;
    const last = lines.length ? lines.pop() : '';
    lines.push(shorten(`${last} ${rest.join(' ')}`.trim()));
  }
  return { lines, cut };
}

// The size and lines for one piece of text: the largest size from base down to min at which it fits on one line. If it
// does not fit on one line even at min, it is set at min on up to maxLines lines.
function fitText(text, { base, min, maxWidth, maxLines, weight }, measure) {
  const value = String(text ?? '').trim();
  if (!value) return { size: base, lines: [], cut: false };
  for (let size = base; size >= min; size -= 1) {
    if (measure(value, size, weight) <= maxWidth) return { size, lines: [value], cut: false };
  }
  const { lines, cut } = wrapLines(value, (s) => measure(s, min, weight) <= maxWidth, maxLines);
  return { size: min, lines, cut };
}

// The page of a logo: its size, the centre of the mark, where the name starts, and the room the text has.
function geometry(d) {
  if (d.layout === 'stacked') {
    return { stacked: true, W: 480, H: 380, cx: 240, cy: 130, nameX: 240, nameY: 290, anchor: 'middle', maxWidth: 420, tagGap: 42, nameBase: 40 };
  }
  return { stacked: false, W: 760, H: 240, cx: 120, cy: 120, nameX: 220, nameY: 128, anchor: 'start', maxWidth: 510, tagGap: 40, nameBase: 46 };
}

// The name and tagline as they will be drawn: size, lines, and whether any text was cut. The preview reads it to say so.
export function logoText(input, measure = estimate) {
  const d = normalize(input);
  const g = geometry(d);
  return {
    name: fitText(d.name, { base: g.nameBase, min: 22, maxWidth: g.maxWidth, maxLines: 2, weight: 700 }, measure),
    tagline: fitText(d.tagline, { base: 20, min: 14, maxWidth: g.maxWidth, maxLines: 2, weight: 400 }, measure),
  };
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

function svgDoc(W, H, name, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(name)} logo">${body}</svg>`;
}

// One block of text: a single line, or several lines, each a tspan that starts at x and sits gap below the last.
function textEl(lines, { x, y, size, weight, anchor, fill, font, gap }) {
  const attrs = `x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}"`;
  if (lines.length === 1) return `<text ${attrs}>${escapeHtml(lines[0])}</text>`;
  const spans = lines.map((line, i) => `<tspan x="${x}" dy="${i ? gap : 0}">${escapeHtml(line)}</tspan>`).join('');
  return `<text ${attrs}>${spans}</text>`;
}

export function buildLogoSvg(input, measure = estimate) {
  const d = normalize(input);
  const pal = palette(d);
  const font = escapeHtml(fontStack(d.font));
  const initials = initialsOf(d.name, d.initials);
  const initialsText = (cx, cy, s) => `<text x="${cx}" y="${cy + s * 0.14}" font-family="${font}" font-size="${s * 0.38}" font-weight="700" text-anchor="middle" fill="${pal.initials}">${escapeHtml(initials)}</text>`;

  if (d.variant === 'mark') {
    // The icon: the badge alone, centred on a square canvas for app icons and avatars.
    const shape = d.shape === 'none' ? 'rounded' : d.shape;
    return svgDoc(512, 512, d.name, shapeMarkup(shape, 256, 256, 360, pal.mark) + initialsText(256, 256, 360));
  }

  const g = geometry(d);
  const s = 120;
  const mark = d.shape === 'none' ? '' : shapeMarkup(d.shape, g.cx, g.cy, s, pal.mark) + initialsText(g.cx, g.cy, s);
  const { name, tagline } = logoText(d, measure);

  // One name line sits where it always did; a second line moves the block up by half a line, so it stays centred on that place.
  const nameGap = name.size * LINE;
  const nameTop = g.nameY - ((name.lines.length - 1) * nameGap) / 2;
  const nameLast = nameTop + (name.lines.length - 1) * nameGap;
  const nameEl = textEl(name.lines, { x: g.nameX, y: round(nameTop), size: name.size, weight: 700, anchor: g.anchor, fill: pal.name, font, gap: round(nameGap) });
  const tagEl = tagline.lines.length
    ? textEl(tagline.lines, { x: g.nameX, y: round(nameLast + g.tagGap), size: tagline.size, weight: 400, anchor: g.anchor, fill: pal.tagline, font, gap: round(tagline.size * 1.25) })
    : '';
  const bg = pal.bg ? `<rect width="${g.W}" height="${g.H}" fill="${pal.bg}"/>` : '';
  return svgDoc(g.W, g.H, d.name, bg + mark + nameEl + tagEl);
}

// Colour checks for the chosen variant: the name and tagline against the background, and the initials against the badge.
export function logoChecks(input) {
  const d = normalize(input);
  const p = palette(d);
  const behind = p.bg || WHITE;
  const rows = [];
  const add = (label, fg, bg) => {
    if (!fg || !bg) return;
    const ratio = Math.round(contrastRatio(fg, bg) * 100) / 100;
    rows.push({ label, ratio, level: wcagLevel(ratio) });
  };
  add('Name on the background', p.name, behind);
  if (d.tagline) add('Tagline on the background', p.tagline, behind);
  if (d.shape !== 'none' || d.variant === 'mark') add('Initials on the badge', p.initials, p.mark);
  return rows;
}
