// Cinematic Studio: the editor for promo videos (15, 30 or 60 seconds). It is one studio, opened from the dashboard and from every
// service, and all of an owner's projects share one library of photos, clips, music and narration. The preview and the exported
// file are drawn by the same code (engine.mjs). Browser only. Everything the owner changes is saved through the callback the page passes in.
import { h, toast, askConfirm, download, fmtBytes } from '../dom.js';
import { checkUpload, MAX_MEDIA_BYTES } from '../api.js';
import { createPlayer, startRecording } from './engine.mjs';
import {
  DURATIONS, FORMATS, TEMPLATES, TEMPLATE_CATEGORIES, TRANSITIONS, MOTIONS, STYLES, MUSIC_MODES, VOICE_MODES, LIMITS,
  normalizeVideo, applyTemplate, defaultVideo, videoIssues, exportFileName, reorderScenes, pickVoiceRecorderType,
} from './core.mjs';

const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const AUDIO_TYPES = ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/webm'];
const PANEL_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.mp3,.wav,.ogg,.m4a';
const THUMB_WIDTH = 160;
const SERIF_FONT = /georgia|garamond|times|serif|playfair|lora|merriweather|cormorant|baskerville|didot|bodoni/i;
const isPhoto = (f) => PHOTO_TYPES.includes(f.mime_type);
const isMedia = (f) => isPhoto(f) || VIDEO_TYPES.includes(f.mime_type);
const isAudio = (f) => AUDIO_TYPES.includes(f.mime_type);
const labelFor = (f) => (f.projectName ? `${f.name} · ${f.projectName}` : f.name);
const option = (value, label) => h('option', { value, text: label });
const field = (id, label, control, hint) => h('div', { class: 'field' },
  h('label', { for: id, text: label }), control, hint ? h('p', { class: 'muted small', text: hint }) : null);
const group = (title, ...children) => h('fieldset', { class: 'video-group' }, h('legend', { text: title }), ...children);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// options: { serviceKey, initial (the saved video, if any), api, user, project, save(video), onFilesChanged() (optional) }
// Returns { el, refresh(), busy(), dispose() }. refresh() reloads the library; the page can call it after outside changes.
export function createVideoPanel({ serviceKey, initial, api, user, project, save, onFilesChanged }) {
  let video = initial && typeof initial === 'object' ? normalizeVideo(initial) : defaultVideo(serviceKey);
  let files = [];            // the library: this owner's files across their projects (the open project's always), oldest first
  let known = new Set();     // every file id the owner can see; references to anything else are cleared
  let disposed = false;
  let exporting = false;
  let stopRequested = false;
  let recording = null;      // the handle from startRecording while a video is being recorded
  let result = null;         // { blob, mime, name } of the last finished recording
  let voiceRec = null;       // { rec, stream, discard } while a narration is being recorded

  // ---------- preview ----------
  const canvas = h('canvas', { id: 'vc-canvas', role: 'img', 'aria-label': 'Preview of the promo video' });
  const stage = h('div', { class: 'video-stage' }, canvas);
  const player = createPlayer({
    canvas,
    linkFor: (file) => api.fileLink(file),
    fileById: (id) => files.find((f) => f.id === id) || null,
    onChange: () => {
      if (disposed) return;
      if (!player.isPlaying()) player.draw(player.time());
      renderStoryboard();
      renderIssues();
    },
  });

  const playBtn = h('button', { id: 'vc-play', type: 'button', class: 'ghost', text: 'Play', onclick: togglePlay });
  const seek = h('input', { id: 'vc-seek', type: 'range', min: '0', max: String(video.duration), step: '0.01', value: '0',
    'aria-label': 'Preview position', oninput: (e) => { player.seek(Number(e.target.value)); paintPlay(); showTime(player.time()); } });
  const timeLabel = h('span', { id: 'vc-time', class: 'muted small' });
  const transport = h('div', { class: 'video-transport' }, playBtn, seek, timeLabel);

  function paintPlay() {
    playBtn.textContent = player.isPlaying() ? 'Pause' : 'Play';
    playBtn.disabled = exporting;
  }
  function showTime(t) {
    timeLabel.textContent = `${clock(t)} / ${clock(video.duration)}`;
  }
  function togglePlay() {
    if (exporting) return;
    if (player.isPlaying()) { player.pause(); paintPlay(); return; }
    let from = Number(seek.value);
    if (from >= video.duration - 0.05) from = 0;
    player.play(from, {
      onTime: (t) => { seek.value = String(t); showTime(t); },
      onEnd: () => { seek.value = '0'; showTime(0); paintPlay(); },
    }).catch((err) => toast(err.message || 'The preview could not start.', 'err'));
    paintPlay();
  }

  const issuesBox = h('div', { id: 'vc-issues', 'aria-live': 'polite' });
  function renderIssues() {
    const list = [...videoIssues(video), ...player.problems().map((text) => ({ level: 'warn', text }))];
    issuesBox.replaceChildren(list.length
      ? h('ul', { class: 'video-issues' }, list.map((i) => h('li', { class: i.level, text: i.text })))
      : h('p', { class: 'note', text: 'Everything is set. Preview the video, then create the file.' }));
  }

  // ---------- export ----------
  const exportBtn = h('button', { id: 'vc-export', type: 'button', text: 'Create video file', onclick: startExport });
  const stopBtn = h('button', { id: 'vc-stop', type: 'button', class: 'ghost small', text: 'Stop recording', hidden: true, onclick: stopExport });
  const progress = h('progress', { id: 'vc-progress', max: '1', value: '0', hidden: true, 'aria-label': 'Recording progress' });
  const exportStatus = h('p', { id: 'vc-export-status', class: 'muted small', role: 'status' });
  const resultBox = h('div', { id: 'vc-result', class: 'actions', hidden: true });
  const exportArea = h('div', { class: 'video-export' },
    h('h3', { text: 'Export' }),
    h('p', { class: 'muted small', text: 'Recording runs in real time, so a 30-second video takes 30 seconds. Keep this tab open and in front while it records. Clip sound and narration are included only when you choose them in the settings.' }),
    h('div', { class: 'actions' }, exportBtn, stopBtn),
    progress, exportStatus, resultBox);

  function setExporting(on) {
    exportBtn.disabled = on;
    stopBtn.hidden = !on;
    progress.hidden = !on;
    if (!on) progress.value = 0;
    playBtn.disabled = on;
    seek.disabled = on;
    recordVoiceBtn.disabled = on;
  }

  async function startExport() {
    if (exporting) return;
    exporting = true;
    stopRequested = false;
    result = null;
    resultBox.hidden = true;
    resultBox.replaceChildren();
    setExporting(true);
    try {
      exportStatus.textContent = 'Loading your photos and clips…';
      const problems = await player.ready();
      if (problems.length) throw new Error(`Fix this before you export: ${problems[0]}`);
      exportStatus.textContent = 'Recording… keep this tab open and in front.';
      recording = await startRecording(player, canvas, {
        onProgress: (t) => { progress.value = String(Math.min(1, t / player.duration())); },
      });
      if (stopRequested) recording.cancel();
      const out = await recording.done;
      recording = null;
      if (!out) { exportStatus.textContent = 'Recording stopped. Nothing was saved.'; return; }
      result = { blob: out.blob, mime: out.mime, name: exportFileName(video.brand.name, video.format, video.duration, out.ext) };
      showResult();
    } catch (err) {
      exportStatus.textContent = '';
      toast(err.message || 'The video could not be created.', 'err');
    } finally {
      recording = null;
      exporting = false;
      setExporting(false);
      paintPlay();
    }
  }

  function stopExport() {
    stopRequested = true;
    if (recording) recording.cancel();
  }

  function showResult() {
    const tooBig = result.blob.size > MAX_MEDIA_BYTES;
    exportStatus.textContent = `Ready: ${result.name} (${fmtBytes(result.blob.size)}).${tooBig ? ' Too large to save to the project (50 MB limit). Download it instead.' : ''}`;
    resultBox.replaceChildren(
      h('button', { type: 'button', class: 'ghost', text: 'Download', onclick: () => download(result.name, result.blob) }),
      h('button', { type: 'button', text: 'Save to project files', disabled: tooBig, onclick: saveResult }));
    resultBox.hidden = false;
  }

  async function saveResult() {
    if (!result) return;
    const { blob, mime, name } = result;
    try {
      await api.uploadFile(user, project, new File([blob], name, { type: mime }), name);
      toast(`Saved ${name} to this project.`);
      await refresh();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  // ---------- settings: template, format, length ----------
  const tplSel = h('select', { id: 'vc-template', onchange: onTemplate }, [
    option('', 'Start from scratch'),
    ...Object.entries(TEMPLATE_CATEGORIES).map(([cat, label]) => {
      const items = Object.entries(TEMPLATES).filter(([, t]) => t.category === cat);
      return items.length ? h('optgroup', { label }, items.map(([key, t]) => option(key, t.label))) : null;
    }),
  ]);
  const tplSummary = h('p', { id: 'vc-template-summary', class: 'muted small' });
  const fmtSel = h('select', { id: 'vc-format', onchange: (e) => { video.format = e.target.value; commit(); syncControls(); } },
    Object.entries(FORMATS).map(([key, f]) => option(key, f.label)));
  const durBtns = DURATIONS.map((d) => [d, h('button', { type: 'button', class: 'ghost small', text: `${d} seconds`,
    onclick: () => { video.duration = d; commit(); syncControls(); } })]);

  async function onTemplate(e) {
    const key = e.target.value;
    if (!key) {
      video = normalizeVideo({ ...video, template: null });
      commit();
      syncControls();
      return;
    }
    const ok = await askConfirm({
      title: 'Use this template?',
      message: 'Scene text, motion and transitions are replaced with the template’s. Your photos, clips, logo, music, narration and brand name stay.',
      confirmLabel: 'Use template',
    });
    if (!ok) { syncControls(); return; }
    video = applyTemplate(video, key);
    commit();
    redraw();
    syncControls();
  }

  // ---------- photos, clips and fills ----------
  const upInput = h('input', { id: 'vc-upload', type: 'file', accept: PANEL_ACCEPT, 'aria-label': 'Choose a photo, clip, music track or narration to upload' });
  const upBtn = h('button', { id: 'vc-upload-btn', type: 'button', class: 'small', text: 'Upload to this project', onclick: uploadChosen });
  async function uploadChosen() {
    const file = upInput.files && upInput.files[0];
    try { checkUpload(file); } catch (err) { toast(err.message, 'err'); return; }
    upBtn.disabled = true;
    try {
      await api.uploadFile(user, project, file);
      upInput.value = '';
      toast(`Uploaded ${file.name}.`);
      await refresh();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      upBtn.disabled = false;
    }
  }

  const fillBtn = h('button', { id: 'vc-fill', type: 'button', class: 'ghost small', text: 'Fill empty scenes with my photos and clips', onclick: fillEmptyScenes });
  function fillEmptyScenes() {
    const media = files.filter(isMedia);
    if (!media.length) { toast('Upload photos or clips first.', 'err'); return; }
    const empty = video.scenes.filter((s) => !s.mediaId);
    if (!empty.length) { toast('Every scene already has a photo or clip.'); return; }
    const used = new Set(video.scenes.map((s) => s.mediaId).filter(Boolean));
    const pool = media.filter((f) => !used.has(f.id));
    let filled = 0;
    for (const s of empty) {
      if (!pool.length) break;
      s.mediaId = pool.shift().id;
      filled += 1;
    }
    commit();
    redraw();
    toast(filled < empty.length
      ? `Filled ${filled} scene${filled === 1 ? '' : 's'}. Upload more photos or clips for the rest.`
      : `Filled ${filled} scene${filled === 1 ? '' : 's'}.`);
  }

  // ---------- scenes ----------
  const scenesBox = h('div', { id: 'vc-scenes' });
  const addBtn = h('button', { id: 'vc-add-scene', type: 'button', class: 'ghost small', text: 'Add a scene', onclick: addScene });
  function addScene() {
    if (video.scenes.length >= LIMITS.scenes) return;
    video.scenes.push({ mediaId: null, hint: 'Your photo or clip', title: 'Add a title', subtitle: 'Add a short line',
      weight: 1, motion: 'zoomIn', transition: 'fade' });
    commit();
    redraw();
    const n = video.scenes.length;
    scenesBox.querySelector(`#vc-title-${n}`)?.focus();
  }
  // Moves the scene at index `from` to index `to`. Used by the storyboard (drag or arrow keys) and the Up and Down buttons.
  function moveScene(from, to) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || to < 0 || to >= video.scenes.length) return;
    video = reorderScenes(video, from, to);
    commit();
    redraw();
    storyboardBox.querySelector(`[data-index="${to}"]`)?.focus();
  }
  function removeScene(i) {
    if (video.scenes.length <= 1) return;
    video.scenes.splice(i, 1);
    commit();
    redraw();
  }
  function sceneCard(i) {
    const s = video.scenes[i];
    const n = i + 1;
    const media = h('select', {
      id: `vc-media-${n}`,
      value: s.mediaId || '',
      onchange: (e) => { video.scenes[i].mediaId = e.target.value || null; commit(); },
    }, [option('', 'None (brand colour)'), ...files.filter(isMedia).map((f) => option(f.id, labelFor(f)))]);
    return h('div', { class: 'video-scene' },
      h('div', { class: 'video-scene-head' },
        h('h4', { text: `Scene ${n}` }),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'ghost small', text: 'Up', disabled: i === 0, 'aria-label': `Move scene ${n} up`, onclick: () => moveScene(i, i - 1) }),
          h('button', { type: 'button', class: 'ghost small', text: 'Down', disabled: i === video.scenes.length - 1, 'aria-label': `Move scene ${n} down`, onclick: () => moveScene(i, i + 1) }),
          h('button', { type: 'button', class: 'danger small', text: 'Remove', disabled: video.scenes.length <= 1, 'aria-label': `Remove scene ${n}`, onclick: () => removeScene(i) }))),
      h('p', { class: 'muted small', text: `Suggested: ${s.hint || 'any photo or clip'}` }),
      field(`vc-media-${n}`, 'Photo or clip', media),
      field(`vc-title-${n}`, 'Title', h('input', { id: `vc-title-${n}`, type: 'text', maxlength: String(LIMITS.title), value: s.title,
        oninput: (e) => { video.scenes[i].title = e.target.value; commit(); } })),
      field(`vc-sub-${n}`, 'Supporting line', h('input', { id: `vc-sub-${n}`, type: 'text', maxlength: String(LIMITS.subtitle), value: s.subtitle,
        oninput: (e) => { video.scenes[i].subtitle = e.target.value; commit(); } })),
      h('div', { class: 'row2' },
        field(`vc-motion-${n}`, 'Motion', h('select', { id: `vc-motion-${n}`, value: s.motion,
          onchange: (e) => { video.scenes[i].motion = e.target.value; commit(); } },
          Object.entries(MOTIONS).map(([k, l]) => option(k, l)))),
        field(`vc-trans-${n}`, 'Transition in', h('select', { id: `vc-trans-${n}`, value: s.transition, disabled: i === 0,
          onchange: (e) => { video.scenes[i].transition = e.target.value; commit(); } },
          Object.entries(TRANSITIONS).map(([k, t]) => option(k, t.label))))),
      field(`vc-weight-${n}`, 'Share of the length', h('input', { id: `vc-weight-${n}`, type: 'number', min: String(LIMITS.minWeight), max: String(LIMITS.maxWeight), step: '0.1', value: String(s.weight),
        oninput: (e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { video.scenes[i].weight = v; commit(); } } }),
        'Larger numbers make this scene longer.'));
  }

  // ---------- storyboard: one tile per scene, in order. Drag a tile to a new place, or select it and press the arrow keys ----------
  const storyboardBox = h('div', { id: 'vc-storyboard', class: 'storyboard', role: 'list', 'aria-label': 'Storyboard: the scenes in order' });
  // Thumbnails finish loading after a move, and that redraws the tiles. Keep the keyboard focus on the same scene when it does.
  function renderStoryboard() {
    if (disposed) return;
    const focused = storyboardBox.contains(document.activeElement) ? document.activeElement.closest('[data-index]') : null;
    const focusedIndex = focused ? focused.dataset.index : null;
    storyboardBox.replaceChildren(...video.scenes.map((s, i) => storyboardTile(s, i)));
    if (focusedIndex !== null) storyboardBox.querySelector(`[data-index="${focusedIndex}"]`)?.focus({ preventScroll: true });
  }
  function storyboardTile(scene, i) {
    const n = i + 1;
    const tile = h('div', {
      id: `vc-sb-${n}`,
      class: 'sb-tile',
      role: 'listitem',
      tabindex: '0',
      draggable: 'true',
      'data-index': String(i),
      'aria-label': `Scene ${n}: ${scene.title}. Drag it to move, or press the left or right arrow key.`,
      ondragstart: (e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
        tile.classList.add('dragging');
      },
      ondragend: () => tile.classList.remove('dragging'),
      ondragover: (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; },
      ondragenter: () => tile.classList.add('drop-over'),
      ondragleave: () => tile.classList.remove('drop-over'),
      ondrop: (e) => {
        e.preventDefault();
        tile.classList.remove('drop-over');
        const raw = e.dataTransfer.getData('text/plain');
        if (raw === '') return;     // something else was dropped (a file, say): nothing to move
        moveScene(Number(raw), i);
      },
      onkeydown: (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); moveScene(i, i - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); moveScene(i, i + 1); }
      },
    }, player.thumbnail(i, THUMB_WIDTH));
    return tile;
  }

  // ---------- brand, logo, Brand Kit ----------
  const brandName = h('input', { id: 'vc-brand', type: 'text', maxlength: String(LIMITS.brand), value: video.brand.name,
    oninput: (e) => { video.brand.name = e.target.value; commit(); } });
  const cta = h('input', { id: 'vc-cta', type: 'text', maxlength: String(LIMITS.cta), value: video.brand.cta,
    oninput: (e) => { video.brand.cta = e.target.value; commit(); } });
  const colour = h('input', { id: 'vc-color', type: 'color', value: video.brand.color,
    oninput: (e) => { video.brand.color = e.target.value; commit(); } });
  const styleSel = h('select', { id: 'vc-style', onchange: (e) => { video.style = e.target.value; commit(); } },
    Object.entries(STYLES).map(([k, l]) => option(k, l)));
  const endCard = h('input', { id: 'vc-endcard', type: 'checkbox', onchange: (e) => { video.endCard = e.target.checked; commit(); } });
  const logoSlot = h('div');
  function logoSelect() {
    return h('select', {
      id: 'vc-logo',
      value: video.brand.logoFileId || '',
      onchange: (e) => { video.brand.logoFileId = e.target.value || null; commit(); },
    }, [option('', 'No logo (show the brand name)'), ...files.filter(isPhoto).map((f) => option(f.id, labelFor(f)))]);
  }
  const brandKitBtn = h('button', { id: 'vc-brandkit', type: 'button', class: 'ghost small', text: 'Use my Brand Kit', onclick: fillFromBrandKit });
  // Takes the name, primary colour and heading font from the owner's most recently changed Brand Kit project.
  async function fillFromBrandKit() {
    let kits = [];
    try {
      kits = (await api.projects()).filter((p) => p.owner_user_id === user.id && p.service_key === 'brand-kit');
    } catch (err) {
      toast(err.message, 'err');
      return;
    }
    const kit = kits[0];
    if (!kit) { toast('No Brand Kit yet. Start a Brand Kit project, then come back here.', 'err'); return; }
    const brand = kit.tool_data && typeof kit.tool_data === 'object' ? kit.tool_data : {};
    if (typeof brand.name === 'string' && brand.name.trim()) video.brand.name = brand.name.trim();
    if (typeof brand.primary === 'string') video.brand.color = brand.primary;
    if (typeof brand.headingFont === 'string') video.style = SERIF_FONT.test(brand.headingFont) ? 'serif' : 'sans';
    commit();
    syncControls();
    toast(`Brand taken from ${kit.project_name}.`);
  }

  // ---------- music ----------
  const musicMode = h('select', { id: 'vc-music', onchange: (e) => { video.music.mode = e.target.value; commit(); syncControls(); } },
    Object.entries(MUSIC_MODES).map(([k, l]) => option(k, l)));
  const musicFileSlot = h('div');
  function musicFileSelect() {
    const tracks = files.filter(isAudio);
    return h('select', {
      id: 'vc-music-file',
      value: video.music.fileId || '',
      onchange: (e) => { video.music.fileId = e.target.value || null; commit(); },
    }, [option('', tracks.length ? 'Choose a track' : 'No tracks uploaded yet'), ...tracks.map((f) => option(f.id, labelFor(f)))]);
  }
  const volume = h('input', { id: 'vc-volume', type: 'range', min: '0', max: '1', step: '0.05', value: String(video.music.volume),
    oninput: (e) => { video.music.volume = Number(e.target.value); commit(); } });
  const clipSound = h('input', { id: 'vc-clip-sound', type: 'checkbox', onchange: (e) => { video.clipSound = e.target.checked; commit(); } });

  // ---------- voice-over: a narration from the library, or one recorded here ----------
  const voiceMode = h('select', { id: 'vc-voice', onchange: (e) => { video.voice.mode = e.target.value; commit(); syncControls(); } },
    Object.entries(VOICE_MODES).map(([k, l]) => option(k, l)));
  const voiceFileSlot = h('div');
  function voiceFileSelect() {
    const tracks = files.filter(isAudio);
    return h('select', {
      id: 'vc-voice-file',
      value: video.voice.fileId || '',
      onchange: (e) => { video.voice.fileId = e.target.value || null; commit(); },
    }, [option('', tracks.length ? 'Choose a narration' : 'No audio uploaded yet'), ...tracks.map((f) => option(f.id, labelFor(f)))]);
  }
  const voiceVolume = h('input', { id: 'vc-voice-volume', type: 'range', min: '0', max: '1', step: '0.05', value: String(video.voice.volume),
    oninput: (e) => { video.voice.volume = Number(e.target.value); commit(); } });
  const voiceDuck = h('input', { id: 'vc-duck', type: 'checkbox', onchange: (e) => { video.voice.duck = e.target.checked; commit(); } });
  const voiceStatus = h('p', { id: 'vc-voice-status', class: 'muted small', role: 'status' });
  const recordVoiceBtn = h('button', { id: 'vc-record-voice', type: 'button', class: 'ghost small', text: 'Record narration', onclick: toggleVoiceRecording });
  const voiceBox = h('div', { id: 'vc-voice-box' },
    voiceFileSlot,
    h('div', { class: 'actions' }, recordVoiceBtn),
    voiceStatus,
    field('vc-voice-volume', 'Narration volume', voiceVolume),
    h('div', { class: 'field' }, h('label', { class: 'video-check' }, voiceDuck, ' Lower the music while the narration plays')));

  // Records from the microphone with the browser's recorder. The take is saved to the project and selected as the narration.
  async function toggleVoiceRecording() {
    if (voiceRec) {
      if (voiceRec.rec.state !== 'inactive') voiceRec.rec.stop();
      return;
    }
    const canRecord = typeof MediaRecorder !== 'undefined' && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    const picked = canRecord ? pickVoiceRecorderType((m) => MediaRecorder.isTypeSupported(m)) : null;
    if (!picked) {
      toast('This browser cannot record narration here. Upload a narration file instead.', 'err');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      toast('The microphone is not available. Allow it for this site, then try again.', 'err');
      return;
    }
    if (disposed) { stream.getTracks().forEach((t) => t.stop()); return; }
    const rec = new MediaRecorder(stream, { mimeType: picked.mime, audioBitsPerSecond: 128000 });
    const chunks = [];
    const began = Date.now();
    const take = { rec, stream, discard: false };
    voiceRec = take;
    const ticker = setInterval(() => {
      voiceStatus.textContent = `Recording… ${clock((Date.now() - began) / 1000)}. It stops by itself at ${clock(LIMITS.voiceMaxSeconds)}.`;
    }, 250);
    const limit = setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, LIMITS.voiceMaxSeconds * 1000);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(ticker);
      clearTimeout(limit);
      stream.getTracks().forEach((t) => t.stop());
      voiceRec = null;
      recordVoiceBtn.textContent = 'Record narration';
      if (disposed || take.discard) return;
      const blob = new Blob(chunks, { type: picked.type });
      if (!blob.size) { voiceStatus.textContent = 'Nothing was recorded.'; return; }
      const name = `narration-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${picked.ext}`;
      voiceStatus.textContent = 'Saving your narration to the library…';
      try {
        const row = await api.uploadFile(user, project, new File([blob], name, { type: picked.type }), name);
        await refresh();      // the library must hold the new take before the video can use it
        video = normalizeVideo({ ...video, voice: { ...video.voice, mode: 'upload', fileId: row.id } });
        commit();
        syncControls();
        redraw();
        voiceStatus.textContent = `Saved ${name} and set it as the narration.`;
      } catch (err) {
        voiceStatus.textContent = '';
        toast(err.message, 'err');
      }
    };
    recordVoiceBtn.textContent = 'Stop recording';
    voiceStatus.textContent = 'Recording… 0:00';
    rec.start(1000);
  }

  // ---------- redraw and sync ----------
  // Rebuilds the parts whose contents depend on the files and the scene list. Plain text changes never call this, so typing keeps focus.
  function redraw() {
    renderStoryboard();
    scenesBox.replaceChildren(...video.scenes.map((_, i) => sceneCard(i)));
    addBtn.disabled = video.scenes.length >= LIMITS.scenes;
    logoSlot.replaceChildren(field('vc-logo', 'Logo (optional: PNG, JPEG, WebP or GIF)', logoSelect()));
    musicFileSlot.replaceChildren(field('vc-music-file', 'Your music track (upload MP3, WAV, OGG or M4A above)', musicFileSelect()));
    voiceFileSlot.replaceChildren(field('vc-voice-file', 'Your narration (upload above, or record one here)', voiceFileSelect()));
    renderIssues();
  }

  // Sets the top-level controls from the video (after a template, length, format or Brand Kit change).
  function syncControls() {
    tplSel.value = video.template || '';
    tplSummary.textContent = video.template
      ? TEMPLATES[video.template].summary
      : 'Start from scratch, or choose a template to fill in the scenes, style and length.';
    fmtSel.value = video.format;
    durBtns.forEach(([d, b]) => b.setAttribute('aria-pressed', String(d === video.duration)));
    brandName.value = video.brand.name;
    cta.value = video.brand.cta;
    colour.value = video.brand.color;
    styleSel.value = video.style;
    endCard.checked = video.endCard;
    musicMode.value = video.music.mode;
    volume.value = String(video.music.volume);
    musicFileSlot.hidden = video.music.mode !== 'upload';
    clipSound.checked = video.clipSound;
    voiceMode.value = video.voice.mode;
    voiceVolume.value = String(video.voice.volume);
    voiceDuck.checked = video.voice.duck;
    voiceBox.hidden = video.voice.mode !== 'upload';
    seek.max = String(video.duration);
    showTime(player.time());
  }

  // Saves the video, then draws the preview with it. Every change goes through here.
  function commit() {
    save(normalizeVideo(video));
    applyPreview();
  }
  function applyPreview() {
    if (disposed) return;
    player.setVideo(normalizeVideo(video));
    sizeStage();
    seek.max = String(video.duration);
    showTime(player.time());
    renderIssues();
  }
  function sizeStage() {
    const { width: W, height: H } = FORMATS[video.format];
    stage.style.aspectRatio = `${W} / ${H}`;
    stage.style.maxWidth = H > W ? '340px' : '100%';
  }

  // References to files the owner can no longer see are cleared, so the editor never points at a missing file.
  function clearMissingFiles() {
    const has = (id) => !id || known.has(id);
    let changed = false;
    for (const s of video.scenes) if (!has(s.mediaId)) { s.mediaId = null; changed = true; }
    if (!has(video.brand.logoFileId)) { video.brand.logoFileId = null; changed = true; }
    if (!has(video.music.fileId)) { video.music.fileId = null; changed = true; }
    if (!has(video.voice.fileId)) { video.voice.fileId = null; changed = true; }
    return changed;
  }

  // The library: the owner's files across all their projects, plus the open project's own files.
  async function loadFiles() {
    if (disposed) return;
    try {
      const [list, projects] = await Promise.all([api.files(), api.projects()]);
      if (disposed) return;
      const names = new Map(projects.filter((p) => p.owner_user_id === user.id).map((p) => [p.id, p.project_name]));
      names.set(project.id, names.get(project.id) || project.project_name);
      known = new Set(list.map((f) => f.id));
      files = list
        .filter((f) => names.has(f.project_id))
        .map((f) => ({ ...f, projectName: names.get(f.project_id) }))
        .reverse();          // the library lists newest first; the editor fills scenes oldest first
      if (clearMissingFiles()) commit();
      redraw();
      player.setVideo(normalizeVideo(video));
    } catch (err) {
      toast(`The photos and clips could not be loaded: ${err.message}`, 'err');
    }
  }
  async function refresh() {
    await loadFiles();
    if (onFilesChanged) onFilesChanged();
  }

  // ---------- assemble ----------
  const templateGroup = group('Template', field('vc-template', 'Start from a template', tplSel), tplSummary);
  const formatGroup = group('Length and format',
    field('vc-format', 'Format', fmtSel),
    h('div', { class: 'field' }, h('span', { text: 'Length' }),
      h('div', { class: 'actions', role: 'group', 'aria-label': 'Length' }, durBtns.map(([, b]) => b))));
  const mediaGroup = group('Your photos and clips',
    h('p', { class: 'muted small', text: 'Photos (PNG, JPEG, WebP, GIF) up to 10 MB. Clips (MP4, WebM, MOV) and music or narration (MP3, WAV, OGG, M4A, WebM) up to 50 MB.' }),
    h('div', { class: 'actions' }, upInput, upBtn),
    h('div', { class: 'actions' }, fillBtn));
  const scenesGroup = group('Scenes',
    h('p', { class: 'muted small', text: 'Each scene is one photo or clip with a title. Scenes overlap through their transitions, so the total length is exact.' }),
    h('p', { class: 'muted small', text: 'Drag a tile to reorder the scenes, or select a tile and press the left or right arrow key.' }),
    storyboardBox,
    scenesBox,
    h('div', { class: 'actions' }, addBtn));
  const brandGroup = group('Brand',
    field('vc-brand', 'Property or business name', brandName, 'Shown in the corner and on the end card.'),
    h('div', { class: 'actions' }, brandKitBtn),
    h('div', { class: 'row2' }, field('vc-cta', 'Call to action (end card)', cta), field('vc-color', 'Brand colour', colour)),
    h('div', { class: 'row2' }, field('vc-style', 'Text style', styleSel), logoSlot),
    h('div', { class: 'field' }, h('label', { class: 'video-check' }, endCard, ' Show an end card with the call to action')));
  const musicGroup = group('Music',
    field('vc-music', 'Music', musicMode),
    musicFileSlot,
    field('vc-volume', 'Music volume', volume, 'The built-in ambient track is made in your browser, so it needs no licence.'),
    h('div', { class: 'field' }, h('label', { class: 'video-check' }, clipSound, ' Use the sound from my video clips')));
  const voiceGroup = group('Voice-over',
    field('vc-voice', 'Voice-over', voiceMode, 'A narration plays over the video. Music drops under it when you ask it to.'),
    voiceBox);

  const root = h('section', { class: 'card video-panel', id: 'video-creator', 'aria-labelledby': 'vc-heading' },
    h('h2', { id: 'vc-heading', text: 'Cinematic Studio' }),
    h('p', { class: 'muted', text: 'Make 15, 30 or 60-second promo videos from your own photos and clips, with transitions, text, your brand, music and narration. Preview, editing and export all run in your browser.' }),
    h('p', { class: 'note', text: 'AI-generated video is not connected. Videos are built from the photos and clips you upload. Connecting a video-generation service would need its own account, key and paid usage, which are not set up here.' }),
    h('div', { class: 'video-grid' },
      h('div', { class: 'video-preview' }, stage, transport, h('h3', { text: 'Checks' }), issuesBox, exportArea),
      h('div', { class: 'video-settings' }, templateGroup, formatGroup, mediaGroup, scenesGroup, brandGroup, musicGroup, voiceGroup)));

  applyPreview();
  redraw();
  syncControls();
  paintPlay();
  loadFiles();

  return {
    el: root,
    refresh: loadFiles,
    busy: () => exporting || !!voiceRec,
    dispose() {
      disposed = true;
      stopRequested = true;
      if (recording) recording.cancel();
      if (voiceRec) {
        voiceRec.discard = true;
        if (voiceRec.rec.state !== 'inactive') voiceRec.rec.stop();
      }
      player.dispose();
    },
  };
}
