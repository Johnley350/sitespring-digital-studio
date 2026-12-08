// Social Media Design: lays out a post (text blocks and background) for a fixed size. The browser draws it on a canvas and exports PNG.
// Text is never dropped silently: it shrinks to fit, and only as a last resort is the end of it shortened, with the result reported.
import { contrastRatio, hexOr, multiline, text as cleanText, wcagLevel } from './shared.mjs';

export const FORMATS = {
  square: { label: 'Square post (1080 × 1080)', width: 1080, height: 1080 },
  portrait: { label: 'Portrait post (1080 × 1350)', width: 1080, height: 1350 },
  story: { label: 'Story (1080 × 1920)', width: 1080, height: 1920 },
};

export const DEFAULTS = {
  format: 'square',
  headline: 'Your headline goes here',
  body: 'A short line that supports the headline.',
  handle: '@yourbusiness',
  background: 'gradient',
  color1: '#2563eb',
  color2: '#7c3aed',
  textColor: '#ffffff',
  accent: '#f59e0b',
  photo: null,
};

// Headline sizes tried from largest to smallest, as a share of the post width. The body is a fixed share of the headline.
const HEAD_RATIOS = [0.085, 0.078, 0.071, 0.064, 0.057, 0.05];
const BODY_RATIO = 0.45;
const ACCENT_H = 10;
// A photo behind the text is darkened by this black overlay, so light text stays readable whatever the photo shows.
export const PHOTO_OVERLAY = 0.45;
const FILE_ID = /^[0-9a-zA-Z-]{8,64}$/;

export function normalize(input) {
  const d = { ...DEFAULTS, ...(input || {}) };
  return {
    format: FORMATS[d.format] ? d.format : DEFAULTS.format,
    headline: cleanText(d.headline, 140) || DEFAULTS.headline,
    body: multiline(d.body, 240),
    handle: cleanText(d.handle, 40),
    background: d.background === 'solid' ? 'solid' : 'gradient',
    color1: hexOr(d.color1, DEFAULTS.color1),
    color2: hexOr(d.color2, DEFAULTS.color2),
    textColor: hexOr(d.textColor, DEFAULTS.textColor),
    accent: hexOr(d.accent, DEFAULTS.accent),
    photo: typeof d.photo === 'string' && FILE_ID.test(d.photo) ? d.photo : null,
  };
}

// Greedy word wrap. measure(str) returns the drawn width of str in pixels.
export function wrapText(text, maxWidth, measure) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && measure(candidate) > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Where the text may sit. A story is seen over the app's own top and bottom controls, so its text stays clear of them.
export function insets(format, W, H) {
  const side = Math.round(W * 0.09);
  if (format === 'story') return { side, top: Math.round(H * 0.14), bottom: Math.round(H * 0.2) };
  return { side, top: side, bottom: side };
}

// Places the text lines from the top of the block (y = 0). Returns the items and the block's height.
function place(headLines, bodyLines, headSize, bodySize, side, d, W) {
  const items = [{ kind: 'rect', x: side, y: 0, w: Math.round(W * 0.12), h: ACCENT_H, color: d.accent }];
  let y = ACCENT_H + 18 + headSize * 0.8;
  let lastBaseline = y;
  for (const line of headLines) {
    items.push({ kind: 'text', text: line, x: side, y: Math.round(y), size: headSize, weight: 800, color: d.textColor });
    lastBaseline = y;
    y += headSize * 1.12;
  }
  let bottom = lastBaseline + headSize * 0.25;
  let by = lastBaseline + headSize * 0.35 + bodySize * 1.2;
  for (const line of bodyLines) {
    items.push({ kind: 'text', text: line, x: side, y: Math.round(by), size: bodySize, weight: 400, color: d.textColor });
    bottom = by + bodySize * 0.3;
    by += bodySize * 1.4;
  }
  return { items, height: Math.ceil(bottom) };
}

// Cuts a line so that it, with an ellipsis, fits the width. width(str) gives the drawn width.
function ellipsize(line, width, maxWidth) {
  let s = String(line).trimEnd();
  while (s.length > 1 && width(`${s}…`) > maxWidth) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

// Chooses the largest headline size whose text fits the available height. If none does, the smallest size is used,
// body lines are removed first, then headline lines, and the last line that remains ends with an ellipsis.
function fitText(d, W, avail, side, maxWidth, measure) {
  const widthAt = (size, weight) => (s) => measure(s, size, weight);
  let last = null;
  for (const r of HEAD_RATIOS) {
    const headSize = Math.round(W * r);
    const bodySize = Math.round(headSize * BODY_RATIO);
    const headLines = wrapText(d.headline, maxWidth, widthAt(headSize, 800));
    const bodyLines = wrapText(d.body, maxWidth, widthAt(bodySize, 400));
    const block = place(headLines, bodyLines, headSize, bodySize, side, d, W);
    if (block.height <= avail) return { ...block, headSize, bodySize, truncated: false };
    last = { headSize, bodySize, headLines, bodyLines };
  }
  const { headSize, bodySize } = last;
  let { headLines, bodyLines } = last;
  let cutBody = false;
  let cutHead = false;
  let block = place(headLines, bodyLines, headSize, bodySize, side, d, W);
  while (block.height > avail && bodyLines.length) {
    bodyLines = bodyLines.slice(0, -1);
    cutBody = true;
    block = place(headLines, bodyLines, headSize, bodySize, side, d, W);
  }
  while (block.height > avail && headLines.length > 1) {
    headLines = headLines.slice(0, -1);
    cutHead = true;
    block = place(headLines, bodyLines, headSize, bodySize, side, d, W);
  }
  if (cutBody || cutHead) {
    if (bodyLines.length && !cutHead) {
      bodyLines[bodyLines.length - 1] = ellipsize(bodyLines[bodyLines.length - 1], widthAt(bodySize, 400), maxWidth);
    } else {
      headLines[headLines.length - 1] = ellipsize(headLines[headLines.length - 1], widthAt(headSize, 800), maxWidth);
    }
    block = place(headLines, bodyLines, headSize, bodySize, side, d, W);
  }
  return { ...block, headSize, bodySize, truncated: cutBody || cutHead };
}

// The contrast of the text against the background, using the weaker of the two gradient colours. Over a photo the
// darkening overlay carries the contrast, so no ratio is given there (level 'Photo').
export function textContrast(input) {
  const d = normalize(input);
  if (d.photo) return { ratio: null, level: 'Photo' };
  const against = d.background === 'gradient' ? [d.color1, d.color2] : [d.color1];
  const ratio = Math.round(Math.min(...against.map((bg) => contrastRatio(d.textColor, bg))) * 100) / 100;
  return { ratio, level: wcagLevel(ratio) };
}

// Layout for one post. Every item is inside the canvas. measure(str, size, weight) gives the width of str in pixels.
export function layoutPost(input, measure) {
  const d = normalize(input);
  const f = FORMATS[d.format];
  const { width: W, height: H } = f;
  const ins = insets(d.format, W, H);
  const maxWidth = W - ins.side * 2;
  const handleSize = Math.round(W * 0.03);
  const reserve = d.handle ? handleSize * 2 : 0;
  const avail = H - ins.top - ins.bottom - reserve;

  const fit = fitText(d, W, avail, ins.side, maxWidth, measure);
  const top = ins.top + Math.max(0, (avail - fit.height) / 2);
  const items = fit.items.map((item) => ({ ...item, y: Math.round(top + item.y) }));
  if (d.handle) {
    items.push({ kind: 'text', text: d.handle, x: ins.side, y: H - ins.bottom, size: handleSize, weight: 700, color: d.accent });
  }

  return {
    width: W,
    height: H,
    format: d.format,
    background: d.background === 'gradient'
      ? { kind: 'gradient', from: d.color1, to: d.color2 }
      : { kind: 'solid', color: d.color1 },
    // The owner's photo, drawn cover-fit behind the text when the browser has it; the gradient is the fallback.
    photo: d.photo,
    overlay: d.photo ? PHOTO_OVERLAY : 0,
    // The band the app's own controls cover on a story; the preview shades it so the owner can see where not to put text.
    safeZone: d.format === 'story' ? { top: ins.top, bottom: ins.bottom } : null,
    fit: { headlineSize: fit.headSize, bodySize: fit.bodySize, truncated: fit.truncated },
    contrast: textContrast(d),
    items,
  };
}
