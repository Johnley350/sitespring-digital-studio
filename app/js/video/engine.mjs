// Video Creator engine: loads the owner's photos and clips, plays the timeline, makes the music, and records the result with the
// browser's own encoder (MediaRecorder). Nothing is sent to a server to render. Browser only.
import { buildTimeline, FPS, LIMITS, pickRecorderType } from './core.mjs';
import { drawFrame } from './render.mjs';
import { drawThumb } from './thumbs.mjs';

const AudioCtx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// linkFor(file) -> a short-lived URL for the file. fileById(id) -> the project file row, or null.
// onChange() runs when a file finishes loading, so the editor can redraw. onTime(t) runs on each frame while playing.
export function createPlayer({ canvas, linkFor, fileById, onChange = () => {} }) {
  const ctx2d = canvas.getContext('2d');
  const cache = new Map();                 // file id -> { status, kind, el, w, h, bytes, buffer, url, error, promise }
  let current = null;                      // { video, tl }
  let playing = false;
  let playToken = 0;
  let lastT = 0;
  let fromT = 0;
  let startedAt = 0;
  let raf = 0;
  let started = new Set();
  let onEnd = null;
  let onTime = null;
  let actx = null;
  let dest = null;
  let music = null;                        // { out, stop() } while music plays
  let voice = null;                        // { out, stop() } while the narration plays

  const entryFor = (id) => {
    const e = id ? cache.get(id) : null;
    return e && e.status === 'ready' ? e : null;
  };
  const sources = {
    media: (i) => entryFor(current && current.tl.scenes[i] ? current.tl.scenes[i].mediaId : null),
    get logo() { return entryFor(current ? current.video.brand.logoFileId : null); },
  };

  function usedIds() {
    if (!current) return [];
    const v = current.video;
    const ids = current.tl.scenes.map((s) => s.mediaId);
    ids.push(v.brand.logoFileId);
    if (v.music.mode === 'upload') ids.push(v.music.fileId);
    if (v.voice.mode === 'upload') ids.push(v.voice.fileId);
    return [...new Set(ids.filter(Boolean))];
  }

  // Loads one file once. Resolves to its cache entry; never throws, so one bad file cannot stop the others.
  function ensure(id) {
    if (!id) return Promise.resolve(null);
    const have = cache.get(id);
    if (have) return have.promise;
    const file = fileById(id);
    if (!file) return Promise.resolve(null);   // not in the project (any more); not cached, so a later refresh can load it
    const entry = { status: 'loading', kind: null, el: null, w: 0, h: 0, bytes: null, buffer: null, url: null, error: '' };
    cache.set(id, entry);
    entry.promise = (async () => {
      try {
        const res = await fetch(await linkFor(file));
        if (!res.ok) throw new Error(`The file could not be downloaded (${res.status}).`);
        const blob = await res.blob();
        const type = file.mime_type || blob.type || '';
        if (type.startsWith('image/')) await loadImage(entry, blob);
        else if (type.startsWith('video/')) await loadVideo(entry, blob);
        else if (type.startsWith('audio/')) { entry.kind = 'audio'; entry.bytes = await blob.arrayBuffer(); }
        else throw new Error('This file type cannot be used in a video.');
        entry.status = 'ready';
      } catch (err) {
        entry.status = 'failed';
        entry.error = err.message || 'This file could not be loaded.';
      }
      // A clip that loads while the preview is paused must show the frame at the playhead, not its first frame.
      if (entry.status === 'ready' && entry.kind === 'video' && !playing && current) syncVideos(lastT, false);
      onChange();
      return entry;
    })();
    return entry.promise;
  }

  function loadImage(entry, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        if (!img.naturalWidth || !img.naturalHeight) {
          URL.revokeObjectURL(url);
          reject(new Error('This picture has no size. Try a PNG or JPEG file.'));
          return;
        }
        Object.assign(entry, { kind: 'image', el: img, w: img.naturalWidth, h: img.naturalHeight, url });
        resolve();
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This picture could not be read.')); };
      img.src = url;
    });
  }

  function loadVideo(entry, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.onloadeddata = () => {
        if (!el.videoWidth) { URL.revokeObjectURL(url); reject(new Error('This file has no picture track.')); return; }
        // A still of the first frame, for the storyboard. The preview's own clip moves, so the tile never reads it.
        const poster = document.createElement('canvas');
        poster.width = 320;
        poster.height = Math.max(1, Math.round((320 * el.videoHeight) / el.videoWidth));
        try { poster.getContext('2d').drawImage(el, 0, 0, poster.width, poster.height); } catch (e) { /* no still: the tile uses the brand colour */ }
        Object.assign(entry, { kind: 'video', el, w: el.videoWidth, h: el.videoHeight, url, poster });
        resolve();
      };
      el.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This video could not be played. Try an MP4 or WebM file.')); };
      el.src = url;
    });
  }

  function setVideo(video) {
    const tl = buildTimeline(video);
    current = { video: tl.video, tl };
    if (canvas.width !== tl.format.width || canvas.height !== tl.format.height) {
      canvas.width = tl.format.width;
      canvas.height = tl.format.height;
    }
    usedIds().forEach((id) => ensure(id));
    if (!playing) draw(clamp(lastT, 0, tl.duration));
  }

  // Waits until every photo, clip and track in the timeline is loaded (used before recording).
  async function ready() {
    await Promise.all(usedIds().map((id) => ensure(id)));
    const musicEntry = current && current.video.music.mode === 'upload' ? cache.get(current.video.music.fileId) : null;
    if (musicEntry && musicEntry.status === 'ready' && actx && !musicEntry.buffer) {
      musicEntry.buffer = await actx.decodeAudioData(musicEntry.bytes.slice(0));
    }
    const voiceEntry = current && current.video.voice.mode === 'upload' ? cache.get(current.video.voice.fileId) : null;
    if (voiceEntry && voiceEntry.status === 'ready' && voiceEntry.kind === 'audio' && actx && !voiceEntry.buffer) {
      voiceEntry.buffer = await actx.decodeAudioData(voiceEntry.bytes.slice(0));
    }
    return problems();
  }

  // Plain-language problems with media that failed to load, for the editor to show. Files that were removed from the
  // project are cleared by the editor itself, so they are not reported here.
  function problems() {
    const out = [];
    for (const id of usedIds()) {
      const file = fileById(id);
      const e = cache.get(id);
      if (file && e && e.status === 'failed') out.push(`${file.name}: ${e.error}`);
    }
    return [...new Set(out)];
  }

  function draw(t) {
    lastT = t;
    if (current) drawFrame(ctx2d, current.tl, t, sources);
  }

  function ensureContext() {
    if (!AudioCtx) return null;
    if (!actx) actx = new AudioCtx();
    return actx;
  }

  function audioDestination() {
    const c = ensureContext();
    if (!c) return null;
    if (!dest) dest = c.createMediaStreamDestination();
    return dest;
  }

  function ambientNodes(c, out) {
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.5;
    filter.connect(out);
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    const nodes = [lfo];
    // Four soft voices of a calm chord, with a slow filter sweep. Made here, so there is no licence to clear.
    for (const [freq, type, level] of [[110, 'sine', 0.2], [164.81, 'sine', 0.14], [220, 'triangle', 0.09], [55, 'sine', 0.16], [329.63, 'sine', 0.04]]) {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = (freq % 7) - 3;
      const g = c.createGain();
      g.gain.value = level;
      o.connect(g);
      g.connect(filter);
      nodes.push(o);
    }
    return nodes;
  }

  async function startMusic(fromSec, record) {
    stopMusic();
    const video = current.video;
    const mode = video.music.mode;
    if (mode === 'off' || !AudioCtx) return;
    const c = ensureContext();
    if (c.state === 'suspended') await c.resume();
    let buffer = null;
    if (mode === 'upload') {
      const entry = await ensure(video.music.fileId);
      if (!entry || entry.status !== 'ready' || entry.kind !== 'audio') return;
      if (!entry.buffer) entry.buffer = await c.decodeAudioData(entry.bytes.slice(0));
      buffer = entry.buffer;
    }
    const out = c.createGain();
    // Under a narration the music drops to a bed level, so the voice-over is clear.
    const vol = video.music.volume * (voiceDucks() ? LIMITS.duckLevel : 1);
    out.connect(c.destination);
    if (record && dest) out.connect(dest);
    const now = c.currentTime;
    const remain = current.tl.duration - fromSec;
    const fadeOutAt = Math.max(fromSec === 0 ? 0.8 : 0, remain - 1.5);
    out.gain.setValueAtTime(fromSec === 0 ? 0 : vol, now);
    if (fromSec === 0) out.gain.linearRampToValueAtTime(vol, now + 0.8);
    out.gain.setValueAtTime(vol, now + fadeOutAt);
    out.gain.linearRampToValueAtTime(0, now + Math.max(remain, fadeOutAt + 0.01));
    if (mode === 'ambient') {
      const nodes = ambientNodes(c, out);
      nodes.forEach((n) => n.start(now));
      music = { out, stop: () => nodes.forEach((n) => { try { n.stop(); } catch (e) { /* already stopped */ } }) };
    } else {
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(out);
      src.start(now, fromSec % buffer.duration);
      music = { out, stop: () => { try { src.stop(); } catch (e) { /* already stopped */ } } };
    }
  }

  function stopMusic() {
    if (!music) return;
    music.stop();
    music.out.disconnect();
    music = null;
  }

  // The narration: one take from the playhead to the end, faded out in its last moment. Its level is the Voice-over volume.
  async function startVoice(fromSec, record) {
    stopVoice();
    const v = current && current.video.voice;
    if (!v || v.mode !== 'upload' || !v.fileId || !AudioCtx) return;
    const entry = await ensure(v.fileId);
    if (!entry || entry.status !== 'ready' || entry.kind !== 'audio') return;
    const c = ensureContext();
    if (c.state === 'suspended') await c.resume();
    if (!entry.buffer) entry.buffer = await c.decodeAudioData(entry.bytes.slice(0));
    const remain = current.tl.duration - fromSec;
    const now = c.currentTime;
    const out = c.createGain();
    out.gain.setValueAtTime(v.volume, now);
    out.gain.setValueAtTime(v.volume, now + Math.max(0, remain - 0.8));
    out.gain.linearRampToValueAtTime(0, now + Math.max(remain, 0.01));
    out.connect(c.destination);
    if (record && dest) out.connect(dest);
    const src = c.createBufferSource();
    src.buffer = entry.buffer;
    src.connect(out);
    src.start(now, fromSec);
    src.stop(now + Math.max(remain, 0.01));
    voice = { out, stop: () => { try { src.stop(); } catch (e) { /* already stopped */ } } };
  }

  function stopVoice() {
    if (!voice) return;
    voice.stop();
    voice.out.disconnect();
    voice = null;
  }

  // True while a narration is set and loaded, so the music drops under it.
  function voiceDucks() {
    const v = current && current.video.voice;
    if (!v || !v.duck || v.mode !== 'upload' || !v.fileId) return false;
    const e = cache.get(v.fileId);
    return !!(e && e.status === 'ready' && e.kind === 'audio');
  }

  // Clip sound: when the video uses it, each clip's sound goes to the speakers and into the recording. Otherwise clips stay silent.
  function connectClips() {
    if (!current) return;
    const on = current.video.clipSound;
    const c = on && AudioCtx ? ensureContext() : null;
    for (const e of cache.values()) {
      if (e.kind !== 'video' || !e.el) continue;
      e.el.muted = !on;
      if (!c) continue;
      try {
        if (!e.clipNode) { e.clipNode = c.createMediaElementSource(e.el); e.clipNode.connect(c.destination); }
        if (dest && !e.clipToDest) { e.clipNode.connect(dest); e.clipToDest = true; }
      } catch (err) { /* the browser would not route this clip: it stays silent */ }
    }
  }

  // One storyboard tile: the scene's photo, or the first frame of its clip, with its number and title.
  function thumbnail(index, width) {
    const tl = current && current.tl;
    const scene = tl && tl.scenes[index];
    const w = Math.max(40, Math.round(width));
    const h = Math.round(w * (tl ? tl.format.height / tl.format.width : 9 / 16));
    const tile = document.createElement('canvas');
    tile.width = w;
    tile.height = h;
    if (!scene) return tile;
    const e = entryFor(scene.mediaId);
    const source = e ? (e.kind === 'video' ? e.poster : e.el) : null;
    drawThumb(tile.getContext('2d'), w, h, { source, color: tl.video.brand.color, number: index + 1, title: scene.title });
    return tile;
  }

  function syncVideos(t, live) {
    if (!current) return;
    for (const s of current.tl.scenes) {
      const e = entryFor(s.mediaId);
      if (!e || e.kind !== 'video') continue;
      const local = t - s.start;
      if (live) {
        if (local >= 0 && local <= s.length && !started.has(s.index)) {
          started.add(s.index);
          e.el.currentTime = 0;
          e.el.play().catch(() => { /* playback may be blocked; the last frame stays on screen */ });
        } else if (local > s.length && !e.el.paused) {
          // A clip stops once its scene is over, so finished clips do not use up the processor while the rest plays.
          e.el.pause();
        }
      } else {
        e.el.pause();
        const at = clamp(local, 0, Number.isFinite(e.el.duration) ? e.el.duration : 0);
        if (Math.abs(e.el.currentTime - at) > 0.05) {
          e.el.currentTime = at;
          // When the browser has the new frame, draw it (the preview is paused, so nothing else redraws it).
          e.el.addEventListener('seeked', () => { if (!playing) draw(lastT); }, { once: true });
        }
      }
    }
  }

  function frame() {
    raf = 0;
    if (!playing) return;
    const t = fromT + (performance.now() - startedAt) / 1000;
    if (t >= current.tl.duration) {
      draw(current.tl.duration - 0.001);
      const cb = onEnd;
      pause();
      if (cb) cb();
      return;
    }
    syncVideos(t, true);
    draw(t);
    if (onTime) onTime(t);
    raf = requestAnimationFrame(frame);
  }

  // Plays from fromSec. opts.record: the music also goes to the recording stream. opts.onEnd runs after the last frame.
  async function play(fromSec = 0, opts = {}) {
    pause();
    if (!current) return;
    const token = ++playToken;
    const duration = current.tl.duration;
    fromT = clamp(fromSec, 0, duration - 0.05);
    onEnd = opts.onEnd || null;
    onTime = opts.onTime || null;
    playing = true;
    started = new Set();
    await startMusic(fromT, !!opts.record);
    if (token !== playToken || !playing) { stopMusic(); stopVoice(); return; }
    await startVoice(fromT, !!opts.record);
    if (token !== playToken || !playing) { stopMusic(); stopVoice(); return; }
    connectClips();
    for (const s of current.tl.scenes) {
      const e = entryFor(s.mediaId);
      if (!e || e.kind !== 'video') continue;
      if (s.start <= fromT) {
        started.add(s.index);
        e.el.currentTime = clamp(fromT - s.start, 0, Number.isFinite(e.el.duration) ? e.el.duration : 0);
        e.el.play().catch(() => { /* blocked: keep the frame */ });
      } else {
        e.el.pause();
        e.el.currentTime = 0;
      }
    }
    startedAt = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function pause() {
    playToken++;
    playing = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    stopMusic();
    stopVoice();
    for (const e of cache.values()) if (e.kind === 'video' && e.el) e.el.pause();
  }

  function seek(t) {
    pause();
    if (current) {
      syncVideos(t, false);
      draw(clamp(t, 0, current.tl.duration));
    }
  }

  function dispose() {
    pause();
    onEnd = null;
    onTime = null;
    for (const e of cache.values()) {
      if (e.url) URL.revokeObjectURL(e.url);
      if (e.kind === 'video' && e.el) { e.el.removeAttribute('src'); e.el.load(); }
    }
    cache.clear();
    stopVoice();
    if (actx) actx.close().catch(() => {});
    actx = null;
    dest = null;
  }

  return {
    setVideo,
    ready,
    problems,
    draw,
    play,
    pause,
    seek,
    dispose,
    thumbnail,
    audioDestination,
    isPlaying: () => playing,
    time: () => lastT,
    duration: () => (current ? current.tl.duration : 0),
  };
}

// Records the timeline as it plays, into one file (picture and music). Resolves with { blob, ext, mime }, or null if cancelled.
export async function startRecording(player, canvas, { fps = FPS, onProgress } = {}) {
  const picked = pickRecorderType((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
  if (!picked) throw new Error('This browser cannot record video. Try the latest Chrome, Edge or Firefox.');
  if (document.hidden) throw new Error('Keep this tab open and in front while the video records.');
  if (typeof canvas.captureStream !== 'function') throw new Error('This browser cannot record the preview. Try the latest Chrome, Edge or Firefox.');
  await player.ready();
  const dest = player.audioDestination();
  // Only the picture track is stopped after a recording. The audio track belongs to the shared audio output and stays for the next one.
  const videoTrack = canvas.captureStream(fps).getVideoTracks()[0];
  const tracks = [videoTrack];
  if (dest) tracks.push(...dest.stream.getAudioTracks());
  const stream = new MediaStream(tracks);
  // 5 Mbps keeps a 60-second file under the 50 MB project limit, and still looks sharp for promotional video.
  const rec = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 5000000, audioBitsPerSecond: 128000 });
  const chunks = [];
  let cancelled = false;
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopRecorder = () => { if (rec.state !== 'inactive') rec.stop(); };
  // Browsers pause animation frames in a hidden tab, so the picture would freeze in the file. Stop the recording and say so.
  let hiddenStop = null;
  const onVisibility = () => {
    if (!document.hidden || hiddenStop || rec.state === 'inactive') return;
    hiddenStop = new Error('The video was not finished because this tab was hidden. Keep this tab in front and export again.');
    player.pause();
    stopRecorder();
  };
  const finished = new Promise((resolve, reject) => {
    rec.onstop = () => resolve(cancelled ? null : new Blob(chunks, { type: picked.type }));
    rec.onerror = (e) => reject((e && e.error) || new Error('The recording stopped unexpectedly.'));
  });
  document.addEventListener('visibilitychange', onVisibility);
  rec.start(1000);
  player.play(0, { record: true, onTime: (t) => { if (onProgress) onProgress(t); }, onEnd: stopRecorder })
    .catch(() => stopRecorder());
  const done = finished
    .finally(() => { videoTrack.stop(); document.removeEventListener('visibilitychange', onVisibility); })
    .then((blob) => {
      if (hiddenStop) throw hiddenStop;
      return blob && blob.size ? { blob, ext: picked.ext, mime: picked.type } : null;
    });
  return {
    done,
    cancel() {
      cancelled = true;
      player.pause();
      stopRecorder();
    },
  };
}
