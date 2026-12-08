// Storyboard tiles: one small picture per scene (the photo or clip, cover-fitted, with the scene number and title on it).
// Browser only: it draws onto a canvas the storyboard shows.

// source: an image, a video frame or a canvas (or null, for a scene with no media yet). color: the brand colour behind it.
export function drawThumb(ctx, w, h, { source, color, number, title }) {
  ctx.fillStyle = color || '#3f3f46';
  ctx.fillRect(0, 0, w, h);
  const sw = source ? (source.videoWidth || source.naturalWidth || source.width || 0) : 0;
  const sh = source ? (source.videoHeight || source.naturalHeight || source.height || 0) : 0;
  if (sw && sh) {
    const scale = Math.max(w / sw, h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  // A soft shade at the bottom keeps the title readable on any photo.
  const shade = ctx.createLinearGradient(0, h * 0.45, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.65)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  const size = Math.max(10, Math.round(h * 0.1));
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${Math.round(size * 1.25)}px system-ui, sans-serif`;
  ctx.fillText(String(number), Math.round(w * 0.06), Math.round(h * 0.16));
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const label = String(title || '');
  const max = Math.max(8, Math.floor(w / (size * 0.55)));
  ctx.fillText(label.length > max ? `${label.slice(0, max - 1)}…` : label, Math.round(w * 0.06), Math.round(h * 0.93));
}
