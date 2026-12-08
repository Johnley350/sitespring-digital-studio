// Social Media Design: lays out a post (text blocks and background) for a fixed size. The browser draws it on a canvas and exports PNG.
import { hexOr, multiline, text as cleanText } from './shared.mjs';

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
};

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

// Layout for one post. Every item is inside the canvas. measure(str, size, weight) gives the width of str in pixels.
export function layoutPost(input, measure) {
  const d = normalize(input);
  const f = FORMATS[d.format];
  const { width: W, height: H } = f;
  const margin = Math.round(W * 0.09);
  const maxWidth = W - margin * 2;
  const items = [];

  const headSize = Math.round(W * 0.085);
  const headLines = wrapText(d.headline, maxWidth, (s) => measure(s, headSize, 800)).slice(0, 5);
  const bodySize = Math.round(W * 0.038);
  const bodyLines = wrapText(d.body, maxWidth, (s) => measure(s, bodySize, 400)).slice(0, 6);

  const blockHeight = headLines.length * headSize * 1.15 + (bodyLines.length ? bodySize * 1.9 + bodyLines.length * bodySize * 1.4 : 0);
  let y = Math.round((H - blockHeight) / 2 + headSize);

  items.push({ kind: 'rect', x: margin, y: y - headSize - 18, w: Math.round(W * 0.12), h: 10, color: d.accent });
  y += 10;
  for (const line of headLines) {
    items.push({ kind: 'text', text: line, x: margin, y, size: headSize, weight: 800, color: d.textColor });
    y += headSize * 1.15;
  }
  if (bodyLines.length) {
    y += bodySize * 0.9;
    for (const line of bodyLines) {
      items.push({ kind: 'text', text: line, x: margin, y, size: bodySize, weight: 400, color: d.textColor });
      y += bodySize * 1.4;
    }
  }
  if (d.handle) {
    const handleSize = Math.round(W * 0.03);
    items.push({ kind: 'text', text: d.handle, x: margin, y: H - margin, size: handleSize, weight: 700, color: d.accent });
  }

  return {
    width: W,
    height: H,
    format: d.format,
    background: d.background === 'gradient'
      ? { kind: 'gradient', from: d.color1, to: d.color2 }
      : { kind: 'solid', color: d.color1 },
    items,
  };
}
