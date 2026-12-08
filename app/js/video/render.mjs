// Video Creator: draws one moment of the timeline onto a canvas. The live preview and the recording both use this function,
// so what the owner sees while editing is what gets exported. Browser only (uses the 2D canvas API).
import { mixHex } from '../tools/core/shared.mjs';
import { wrapText } from '../tools/core/social-media-design.core.mjs';
import { layoutFor, stateAt } from './core.mjs';

const FONT = { sans: 'Arial, Helvetica, sans-serif', serif: 'Georgia, "Times New Roman", serif' };
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const ease = (x) => { const c = clamp01(x); return c * c * (3 - 2 * c); };
const progressOf = (scene, local) => clamp01(local / scene.length);

// src: { media(sceneIndex) -> loaded source | null, logo -> loaded source | null }. A loaded source has el, w and h.
export function drawFrame(ctx, tl, t, src) {
  const { width: W, height: H } = tl.format;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H);
  const st = stateAt(tl, t);
  if (st.type === 'scene') {
    drawScene(ctx, tl, st.scene, st.local, src, 1);
  } else if (st.type === 'transition') {
    drawTransition(ctx, tl, st, src);
  } else if (st.type === 'end-in') {
    drawScene(ctx, tl, st.from, st.fromLocal, src, 1);
    drawEnd(ctx, tl, src, 0, st.p);
  } else {
    drawEnd(ctx, tl, src, st.progress, 1);
  }
  ctx.restore();
}

function drawTransition(ctx, tl, st, src) {
  const { width: W, height: H } = tl.format;
  const p = st.p;
  if (st.transition === 'slide') {
    ctx.save();
    ctx.translate(-p * W, 0);
    drawScene(ctx, tl, st.from, st.fromLocal, src, 1);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect((1 - p) * W, 0, p * W + 1, H);
    ctx.clip();
    ctx.translate((1 - p) * W, 0);
    drawScene(ctx, tl, st.to, st.toLocal, src, 1);
    ctx.restore();
    return;
  }
  if (st.transition === 'zoom') {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(1 + 0.08 * p, 1 + 0.08 * p);
    ctx.translate(-W / 2, -H / 2);
    drawScene(ctx, tl, st.from, st.fromLocal, src, 1);
    ctx.restore();
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(1.08 - 0.08 * p, 1.08 - 0.08 * p);
    ctx.translate(-W / 2, -H / 2);
    drawScene(ctx, tl, st.to, st.toLocal, src, p);
    ctx.restore();
    return;
  }
  drawScene(ctx, tl, st.from, st.fromLocal, src, 1);
  if (st.transition === 'wipe') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, p * W, H);
    ctx.clip();
    drawScene(ctx, tl, st.to, st.toLocal, src, 1);
    ctx.restore();
    return;
  }
  // fade (and any other transition): the incoming scene fades in over the outgoing one
  drawScene(ctx, tl, st.to, st.toLocal, src, p);
}

function drawScene(ctx, tl, index, local, src, alpha) {
  const { width: W, height: H } = tl.format;
  const scene = tl.scenes[index];
  const layout = layoutFor(tl.format);
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  drawMedia(ctx, tl, src.media(index), scene.motion, progressOf(scene, local));
  const shade = ctx.createLinearGradient(0, H * 0.38, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.62)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  const top = ctx.createLinearGradient(0, 0, 0, H * 0.2);
  top.addColorStop(0, 'rgba(0,0,0,0.3)');
  top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, H * 0.2);
  drawBrandCorner(ctx, tl, src, layout);
  drawText(ctx, tl, scene, local, layout);
  ctx.globalAlpha = prevAlpha;
}

// Photo or clip, cover-fitted, with a slow move. The motion is always inside the frame.
function drawMedia(ctx, tl, entry, motion, k) {
  const { width: W, height: H } = tl.format;
  // No picture yet (not loaded, not a picture or clip, or a clip still waiting for its first frame): show the brand colour.
  if (!entry || !entry.el || (entry.kind === 'video' && entry.el.readyState < 2)) {
    const color = tl.video.brand.color;
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, mixHex(color, '#000000', 0.45));
    g.addColorStop(1, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  const cover = Math.max(W / entry.w, H / entry.h);
  let zoom = 1;
  let dx = 0;
  if (motion === 'zoomIn') zoom = 1 + 0.12 * k;
  else if (motion === 'zoomOut') zoom = 1.12 - 0.12 * k;
  else if (motion === 'panLeft') { zoom = 1.08; dx = (0.5 - k) * 0.08 * W; }
  else if (motion === 'panRight') { zoom = 1.08; dx = (k - 0.5) * 0.08 * W; }
  const s = cover * zoom;
  const dw = entry.w * s;
  const dh = entry.h * s;
  ctx.drawImage(entry.el, (W - dw) / 2 + dx, (H - dh) / 2, dw, dh);
}

function drawBrandCorner(ctx, tl, src, layout) {
  const { brand } = tl.video;
  const { margin } = layout;
  if (src.logo) {
    const h = layout.logoHeight;
    const w = src.logo.w * (h / src.logo.h);
    ctx.drawImage(src.logo.el, margin, margin, w, h);
    return;
  }
  if (brand.name) {
    ctx.save();
    ctx.font = `700 ${layout.brandSize}px ${FONT[tl.video.style]}`;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = Math.round(layout.brandSize * 0.3);
    ctx.textBaseline = 'top';
    ctx.fillText(brand.name, margin, margin, tl.format.width * 0.5);
    ctx.restore();
  }
}

// Title and supporting line, bottom-left, with a gentle rise and fade. Timed from the start of the scene.
function drawText(ctx, tl, scene, local, layout) {
  const { title, subtitle } = scene;
  if (!title && !subtitle) return;
  const style = tl.video.style;
  const titleFont = `${style === 'serif' ? 600 : 700} ${layout.titleSize}px ${FONT[style]}`;
  const subFont = `400 ${layout.subtitleSize}px ${FONT[style]}`;
  ctx.font = titleFont;
  const titleLines = title ? wrapText(title, layout.textWidth, (s) => ctx.measureText(s).width) : [];
  ctx.font = subFont;
  const subLines = subtitle ? wrapText(subtitle, layout.textWidth, (s) => ctx.measureText(s).width) : [];
  const titleLH = layout.titleSize * 1.12;
  const subLH = layout.subtitleSize * 1.4;
  const gap = layout.subtitleSize * 0.7;
  const blockH = titleLines.length * titleLH + (subLines.length ? gap + subLines.length * subLH : 0);
  const { height: H } = tl.format;
  const top = H - layout.textBottom - blockH;
  const aTitle = ease((local - 0.3) / 0.7);
  const aSub = ease((local - 0.85) / 0.7);
  const aOut = ease((scene.length - local) / 0.6);
  const base = ctx.globalAlpha;
  ctx.save();
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = Math.round(layout.titleSize * 0.22);
  ctx.shadowOffsetY = 2;
  if (titleLines.length) {
    ctx.globalAlpha = base * aTitle * aOut;
    ctx.fillStyle = tl.video.brand.color;
    ctx.fillRect(layout.textX, top + (1 - aTitle) * 18 - 22, Math.round(layout.titleSize * 1.6), Math.max(6, Math.round(layout.titleSize * 0.08)));
    ctx.fillStyle = '#ffffff';
    ctx.font = titleFont;
    titleLines.forEach((line, i) => {
      ctx.fillText(line, layout.textX, top + (1 - aTitle) * 24 + i * titleLH);
    });
  }
  if (subLines.length) {
    ctx.globalAlpha = base * aSub * aOut;
    ctx.fillStyle = '#ffffff';
    ctx.font = subFont;
    const y0 = top + titleLines.length * titleLH + gap + (1 - aSub) * 14;
    subLines.forEach((line, i) => ctx.fillText(line, layout.textX, y0 + i * subLH));
  }
  ctx.restore();
}

// The end card: brand colour, logo, name and the call to action. progress runs 0 to 1 across the card.
function drawEnd(ctx, tl, src, progress, alpha) {
  const { width: W, height: H } = tl.format;
  const { brand } = tl.video;
  const layout = layoutFor(tl.format);
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, mixHex(brand.color, '#000000', 0.55));
  g.addColorStop(1, brand.color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const appear = ease((progress - 0.1) / 0.5);
  ctx.globalAlpha = prevAlpha * alpha * appear;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = H * 0.4;
  if (src.logo) {
    const h = layout.logoHeight * 1.7;
    const w = src.logo.w * (h / src.logo.h);
    ctx.drawImage(src.logo.el, (W - w) / 2, H * 0.3, w, h);
    y = H * 0.3 + h + layout.titleSize * 0.6;
  }
  if (brand.name) {
    ctx.font = `700 ${Math.round(layout.titleSize * 0.78)}px ${FONT[tl.video.style]}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(brand.name, W / 2, y, W * 0.9);
    y += layout.titleSize * 1.2;
  }
  ctx.font = `600 ${Math.round(layout.subtitleSize * 1.15)}px ${FONT[tl.video.style]}`;
  const label = brand.cta;
  const padX = layout.subtitleSize * 1.4;
  const padY = layout.subtitleSize * 0.7;
  const textW = ctx.measureText(label).width;
  const pillW = textW + padX * 2;
  const pillH = layout.subtitleSize * 1.15 + padY * 2;
  const pillY = y + layout.titleSize * 0.6;
  // The rounded pill is drawn with arcs: ctx.roundRect is missing in older Firefox and Safari.
  const pillLeft = W / 2 - pillW / 2, pillTop = pillY - pillH / 2, pillR = pillH / 2;
  ctx.beginPath();
  ctx.moveTo(pillLeft + pillR, pillTop);
  ctx.arcTo(pillLeft + pillW, pillTop, pillLeft + pillW, pillTop + pillH, pillR);
  ctx.arcTo(pillLeft + pillW, pillTop + pillH, pillLeft, pillTop + pillH, pillR);
  ctx.arcTo(pillLeft, pillTop + pillH, pillLeft, pillTop, pillR);
  ctx.arcTo(pillLeft, pillTop, pillLeft + pillW, pillTop, pillR);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.fillStyle = mixHex(brand.color, '#000000', 0.55);
  ctx.fillText(label, W / 2, pillY);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'top';
  ctx.globalAlpha = prevAlpha;
}
