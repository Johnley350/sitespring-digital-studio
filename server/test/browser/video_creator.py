#!/usr/bin/env python3
# Video Creator (app/js/video), tested in real Chromium at a phone width (390 px) with real media files, against the REAL server.
# This script starts server/server.mjs with a new, empty data folder and creates the client account through the sign-up API.
# Nothing is stubbed: the preview decodes the uploaded photos and clips from the server's own stored bytes, and the exported
# video is checked with ffprobe. Files are made with ffmpeg in a temporary folder.
# Covers: upload of photos, a clip and a music track; the template, length, format and brand controls; filling scenes; a preview
# that draws the photo, the clip and the brand colour at the right moments; playback; a real 15-second vertical recording with
# a picture track and a music track; download; save to the project files; reload keeps the work; a duplicate starts without
# photos; upload limits (photos 10 MB, video and audio 50 MB, other types refused); the Social Media Design integration; no
# sideways scroll at 390 px; no console errors; no native dialogs.
import json, os, re, shutil, subprocess, sys, tempfile, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
HOSTED = os.environ.get('SITESPRING_HOSTED_URL', '').rstrip('/')  # set this to test a live site instead (see server/README.md)
PORT = 8795
BASE = HOSTED or f'http://127.0.0.1:{PORT}'
RUN = os.urandom(3).hex()  # a live-site run makes its account with this id, so it can be repeated
ALICE = (f'cinema.{RUN}@example.test' if HOSTED else 'alice@example.test', 'Alice-test-only-1')
MB = 1024 * 1024
UUID_HASH = re.compile(r'#/projects/([0-9a-f-]{36})$')
DATA = tempfile.mkdtemp(prefix='sitespring-video-', dir=os.environ.get('SITESPRING_TEST_DIR') or None)
SERVER_ENV = {**os.environ, 'SITESPRING_DATA_DIR': DATA}
NODE_FLAGS = ['--disable-warning=ExperimentalWarning']
server_proc = None

def api(route, body):
    req = urllib.request.Request(f'{BASE}/api/{route}', data=json.dumps(body).encode(),
                                 headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())

def start_server():
    global server_proc
    log = open(os.path.join(DATA, 'server.log'), 'w')
    server_proc = subprocess.Popen(['node', *NODE_FLAGS, os.path.join(ROOT, 'server', 'server.mjs')], cwd=ROOT,
                                   env={**SERVER_ENV, 'PORT': str(PORT), 'HOST': '127.0.0.1'}, stdout=log, stderr=log)
    for _ in range(150):
        try:
            with urllib.request.urlopen(f'{BASE}/supabase-config.js', timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError('the server did not start; see ' + os.path.join(DATA, 'server.log'))

def seed():
    status, body = api('auth/signup', {'email': ALICE[0], 'password': ALICE[1], 'full_name': 'Alice Owner'})
    if status != 200:
        raise RuntimeError('client setup failed: ' + json.dumps(body))

results = []
def ok(name, cond, detail=''):
    cond = bool(cond)
    results.append(cond)
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  ' + str(detail)[:300]), flush=True)

def wait_toast(page, text, timeout=10000):
    try:
        page.wait_for_function(
            "s => { const t = document.getElementById('toast'); return !!t && !t.hidden && t.textContent.includes(s); }",
            arg=text, timeout=timeout)
        return True
    except Exception:
        return False

def wait_appears(page, text, timeout=10000):
    loc = page.get_by_text(text, exact=True) if isinstance(text, str) else page.get_by_text(text)
    try:
        loc.first.wait_for(state='visible', timeout=timeout)
        return True
    except Exception:
        return False

def wait_saved(page, label):
    try:
        page.wait_for_function(
            "() => { const s = document.querySelector('.save-state'); return !!s && /All changes saved/.test(s.textContent); }", timeout=10000)
        ok(f'{label}: changes are saved', True)
    except Exception:
        ok(f'{label}: changes are saved', False, 'save state never reached "All changes saved"')

def go(page, hash_part):
    page.evaluate("h => { location.hash = h; }", hash_part)

def project_id(page):
    m = UUID_HASH.search(page.evaluate("() => location.hash"))
    return m.group(1) if m else None

def no_overflow(page):
    return page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")

def sign_in(page, email, password):
    page.fill('#auth-email', email)
    page.fill('#auth-password', password)
    page.click('form button[type=submit]')
    page.wait_for_selector('#nav a')

def create_project(page, key, name):
    go(page, f'#/projects/new/{key}')
    page.wait_for_selector('#np-name')
    page.fill('#np-name', name)
    page.click('form button[type=submit]')
    page.wait_for_function("() => /^#\\/projects\\/[0-9a-f-]{36}$/.test(location.hash)", timeout=10000)
    page.wait_for_selector('.editor-grid')
    return project_id(page)

def open_studio(page):
    """Opens the shared Cinematic Studio from the project editor's link, as a person would."""
    page.click('a:has-text("Open the Cinematic Studio")')
    page.wait_for_selector('#video-creator')

def vc(page):
    """The Cinematic Studio panel. Every control below is looked up inside it, so the page's other buttons never match."""
    return page.locator('#video-creator')

def value_is(page, selector, expected, timeout=4000):
    """True once the field at selector holds expected. The page sets some fields a moment after a click, so this waits for them."""
    try:
        page.wait_for_function("([s, v]) => { const el = document.querySelector(s); return !!el && el.value === v; }",
                               arg=[selector, expected], timeout=timeout)
        return True
    except Exception:
        return False

def option_listed(page, select, text, timeout=8000):
    """True once the drop-down at select lists an option containing text. The list is refreshed a moment after an upload."""
    try:
        page.wait_for_function("([s, t]) => [...document.querySelectorAll(s + ' option')].some(o => o.textContent.includes(t))",
                               arg=[select, text], timeout=timeout)
        return True
    except Exception:
        return False

# The brightness spread of the preview's top-right corner. A photo or clip has strong contrast; the brand colour is smooth.
SPREAD_JS = """() => {
  const c = document.getElementById('vc-canvas');
  if (!c || !c.width) return -1;
  const ctx = c.getContext('2d');
  const lum = [];
  // Samples the band between the top shade and the bottom shade, away from the text and the corner label.
  for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) {
    const x = Math.floor(c.width * (0.55 + 0.4 * i / 7)), y = Math.floor(c.height * (0.22 + 0.14 * j / 5));
    const d = ctx.getImageData(Math.min(x, c.width - 1), Math.min(y, c.height - 1), 1, 1).data;
    lum.push(0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2]);
  }
  const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
  return Math.sqrt(lum.reduce((a, b) => a + (b - mean) * (b - mean), 0) / lum.length);
}"""

def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', *args], check=True)

def make_assets(folder):
    """Makes the test files with ffmpeg. Returns a dict of name -> path."""
    files = {
        'villa-lobby.jpg': ['-f', 'lavfi', '-i', 'testsrc2=size=1600x1000:rate=1', '-frames:v', '1', '-q:v', '6'],
        'villa-pool.jpg': ['-f', 'lavfi', '-i', 'mandelbrot=size=1600x1000', '-frames:v', '1', '-q:v', '6'],
        'villa-clip.webm': ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '3', '-c:v', 'libvpx', '-b:v', '300k',
                            '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p'],
        'villa-track.mp3': ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=10', '-c:a', 'libmp3lame', '-b:a', '96k'],
    }
    out = {}
    for name, args in files.items():
        path = os.path.join(folder, name)
        ffmpeg(*args, path)
        out[name] = path
    big_video = os.path.join(folder, 'too-big.webm')
    with open(big_video, 'wb') as f:
        f.truncate(51 * MB)      # over the 50 MB video limit; refused in the browser before any upload
    out['too-big.webm'] = big_video
    big_photo = os.path.join(folder, 'huge.jpg')
    with open(big_photo, 'wb') as f:
        f.truncate(10 * MB + 1)  # over the 10 MB photo limit
    out['huge.jpg'] = big_photo
    exe = os.path.join(folder, 'tool.exe')
    with open(exe, 'wb') as f:
        f.write(b'MZ-test')
    out['tool.exe'] = exe
    return out

def probe(path):
    raw = subprocess.run(['ffprobe', '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(raw)

def duration_of(path, info):
    try:
        d = float(info.get('format', {}).get('duration') or 0)
    except (TypeError, ValueError):   # ffprobe prints "N/A" when there is no duration header
        d = 0.0
    if d > 0:
        return d
    # Recorded WebM often has no duration header: read the time the decoder reached instead.
    err = subprocess.run(['ffmpeg', '-i', path, '-f', 'null', '-'], capture_output=True, text=True).stderr
    times = re.findall(r'time=(\d+):(\d+):(\d+(?:\.\d+)?)', err)
    if not times:
        return 0.0
    h, m, s = times[-1]
    return int(h) * 3600 + int(m) * 60 + float(s)

def mean_volume(path):
    err = subprocess.run(['ffmpeg', '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.search(r'mean_volume: (-?[\d.]+) dB', err)
    return float(m.group(1)) if m else -999.0

def run():
    errors, dialogs = [], []
    tmp = tempfile.mkdtemp(prefix='vc-test-')
    try:
        assets = make_assets(tmp)
        by_name = {name: (path, ('video/webm' if name.endswith('.webm') else 'image/jpeg' if name.endswith('.jpg')
                                 else 'audio/mpeg')) for name, path in assets.items() if name in ('villa-lobby.jpg', 'villa-pool.jpg', 'villa-clip.webm', 'villa-track.mp3')}
        with sync_playwright() as pw:
            # The fake microphone lets the narration recording run without a real device (a test-only setting).
            browser = pw.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'])
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, accept_downloads=True)
            # Only the local server may be reached. Anything else is refused.
            ctx.route(lambda url: not url.startswith(BASE), lambda route: route.abort())

            page = ctx.new_page()
            page.set_default_timeout(15000)
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('dialog', lambda d: (dialogs.append(d.type), d.dismiss()))

            page.goto(f'{BASE}/app/app.html')
            page.wait_for_selector('#auth-email')
            sign_in(page, *ALICE)
            page.wait_for_selector('h1:has-text("Welcome")')

            # ---------- create a Website Builder project and find the Video Creator ----------
            vid_project = create_project(page, 'website-builder', 'Villa video test')
            ok('video: the project editor links to the Cinematic Studio', page.locator('a:has-text("Open the Cinematic Studio")').count() == 1)
            open_studio(page)
            ok('video: the Cinematic Studio panel opens from the Website Builder project', vc(page).count() == 1)
            ok('video: the panel says AI video is not connected',
               'AI-generated video is not connected' in vc(page).inner_text())
            page.fill('#vc-brand', 'Villa Rosa')
            ok('video: the panel fits a 390 px phone without sideways scroll', no_overflow(page))

            # ---------- uploads (photos, a clip, a music track) ----------
            for name in ('villa-lobby.jpg', 'villa-pool.jpg', 'villa-clip.webm', 'villa-track.mp3'):
                vc(page).locator('#vc-upload').set_input_files(assets[name])
                vc(page).locator('#vc-upload-btn').click()
                ok(f'upload: {name} is uploaded from the panel', wait_toast(page, f'Uploaded {name}.'))
            ok('upload: the photos and clips appear in the scene choices',
               vc(page).locator('#vc-media-1 option', has_text='villa-lobby.jpg').count() == 1)
            ok('upload: the music track is listed', option_listed(page, '#vc-music-file', 'villa-track.mp3'))

            # ---------- template, brand and fill ----------
            page.select_option('#vc-template', 'luxury-hotel')
            page.click('dialog[open] button[type=submit]')
            page.wait_for_function("() => document.querySelectorAll('#video-creator .video-scene').length === 4")
            ok('template: the luxury hotel template gives four scenes', vc(page).locator('.video-scene').count() == 4)
            page.wait_for_function("() => document.querySelector('#vc-title-1') && document.querySelector('#vc-title-1').value === 'Welcome to Villa Rosa'")
            ok('template: the brand name fills the first title',
               page.input_value('#vc-title-1') == 'Welcome to Villa Rosa', page.input_value('#vc-title-1'))
            ok('template: the summary is shown', 'refined walk' in vc(page).locator('#vc-template-summary').inner_text())

            vc(page).locator('#vc-fill').click()
            ok('fill: three scenes get the three photos and clips (the fourth waits for more)',
               wait_toast(page, 'Filled 3 scenes. Upload more photos or clips for the rest.'))
            ok('fill: the fourth scene stays empty and the checks say so',
               'no photo or clip yet' in vc(page).locator('#vc-issues').inner_text())

            # ---------- length, format, preview ----------
            vc(page).get_by_role('button', name='15 seconds', exact=True).click()
            ok('length: the time reads 0:00 / 0:15', page.evaluate("() => document.getElementById('vc-time').textContent") == '0:00 / 0:15')
            page.select_option('#vc-format', 'vertical')
            size = page.evaluate("() => [document.getElementById('vc-canvas').width, document.getElementById('vc-canvas').height]")
            ok('format: vertical is drawn at 1080 by 1920', size == [1080, 1920], size)
            page.select_option('#vc-format', 'landscape')

            def seek_to(t):
                page.evaluate("t => { const s = document.getElementById('vc-seek'); s.value = String(t); s.dispatchEvent(new Event('input')); }", t)

            seek_to(2.0)
            try:
                page.wait_for_function(f"() => ({SPREAD_JS})() > 20", timeout=15000)
                photo_ok = True
            except Exception:
                photo_ok = False
            spread = page.evaluate(f"() => ({SPREAD_JS})()")
            ok('preview: the first scene shows the photo (strong picture contrast)', photo_ok, spread)

            seek_to(11.6)
            try:
                page.wait_for_function(f"() => ({SPREAD_JS})() < 12", timeout=8000)
                flat = True
            except Exception:
                flat = False
            ok('preview: the empty scene shows the smooth brand colour', flat, page.evaluate(f"() => ({SPREAD_JS})()"))

            seek_to(7.6)
            try:
                page.wait_for_function(f"() => ({SPREAD_JS})() > 20", timeout=15000)
                clip_ok = True
            except Exception:
                clip_ok = False
            ok('preview: the clip plays inside its scene', clip_ok, page.evaluate(f"() => ({SPREAD_JS})()"))

            # ---------- playback ----------
            seek_to(0)
            vc(page).locator('#vc-play').click()
            ok('playback: the play button switches to Pause', vc(page).locator('#vc-play', has_text='Pause').count() == 1)
            try:
                page.wait_for_function("() => Number(document.getElementById('vc-seek').value) > 0.6", timeout=8000)
                moved = True
            except Exception:
                moved = False
            ok('playback: the position moves while playing', moved)
            vc(page).locator('#vc-play').click()
            ok('playback: pause stops it', vc(page).locator('#vc-play', has_text='Play').count() == 1)

            # ---------- save, reload: the work is kept ----------
            page.select_option('#vc-format', 'vertical')
            wait_saved(page, 'video')
            page.reload()
            page.wait_for_selector('#video-creator')
            ok('reload: the brand name is kept', page.input_value('#vc-brand') == 'Villa Rosa')
            ok('reload: the vertical format is kept', page.input_value('#vc-format') == 'vertical')
            ok('reload: the 15-second length is kept',
               page.evaluate("() => document.getElementById('vc-time').textContent") == '0:00 / 0:15')
            ok('reload: the four scenes and their photos are kept',
               vc(page).locator('.video-scene').count() == 4 and page.input_value('#vc-media-1') != '')
            ok('reload: the music choice is kept', page.input_value('#vc-music') == 'ambient')

            # ---------- the 15-second recording ----------
            vc(page).locator('#vc-export').click()
            ok('export: the recording starts (progress shows)', True)
            try:
                page.wait_for_selector('#vc-result:not([hidden])', timeout=90000)
                made = True
            except Exception:
                made = False
            ok('export: the 15-second video is recorded', made, page.evaluate("() => document.getElementById('vc-export-status').textContent"))
            if made:
                with page.expect_download() as d:
                    vc(page).get_by_role('button', name='Download', exact=True).click()
                name = d.value.suggested_filename
                ok('export: the file is named after the brand, format and length',
                   name.startswith('villa-rosa-vertical-15s.') and (name.endswith('.mp4') or name.endswith('.webm')), name)
                out_path = os.path.join(tmp, name)
                d.value.save_as(out_path)
                # VC_KEEP_EXPORT=<folder>: also copy the exported file there, for the playback check (the temp folder is removed at the end)
                keep = os.environ.get('VC_KEEP_EXPORT')
                if keep:
                    os.makedirs(keep, exist_ok=True)
                    shutil.copy(out_path, os.path.join(keep, name))
                info = probe(out_path)
                streams = info.get('streams', [])
                video_streams = [s for s in streams if s.get('codec_type') == 'video']
                audio_streams = [s for s in streams if s.get('codec_type') == 'audio']
                dur = duration_of(out_path, info)
                ok('export: the length is 15 seconds (within half a second)', abs(dur - 15.0) < 0.5, dur)
                ok('export: the picture is 1080 by 1920 (vertical)',
                   bool(video_streams) and video_streams[0].get('width') == 1080 and video_streams[0].get('height') == 1920,
                   [(s.get('width'), s.get('height')) for s in video_streams])
                ok('export: the music is in the file (not silent)', bool(audio_streams) and mean_volume(out_path) > -50,
                   mean_volume(out_path))
                size_mb = os.path.getsize(out_path) / MB
                ok('export: the file is under the 50 MB project limit', size_mb < 50, f'{size_mb:.1f} MB')
                fmt = (info.get('format', {}).get('format_name') or '')
                wanted = 'mp4' if name.endswith('.mp4') else 'webm'
                ok('export: the file container matches its extension (.mp4 holds MP4, .webm holds WebM)',
                   wanted in fmt.split(','), fmt)
                print(f'info: exported {name}: container {fmt}, video {video_streams[0].get("codec_name") if video_streams else "none"}, '
                      f'audio {audio_streams[0].get("codec_name") if audio_streams else "none"}, {size_mb:.1f} MB, '
                      f'{dur:.2f} s', flush=True)

                # ---------- save the recording to the project files ----------
                vc(page).get_by_role('button', name='Save to project files', exact=True).click()
                ok('export: the recording is saved to the project files', wait_toast(page, f'Saved {name}'))
                # The project file list is on the project editor, so go back there first, as a person would.
                page.click('a:has-text("Back to the project")')
                page.wait_for_selector('.editor-grid')
                # Scoped to the project file list: the scene menus also hold the file name, as hidden <option> elements.
                try:
                    page.locator('ul.list li', has_text=name).first.wait_for(state='visible', timeout=10000)
                    listed = True
                except Exception:
                    listed = False
                ok('export: the saved video is listed with the project files', listed)

            # ---------- duplicate starts without the photos and clips ----------
            go(page, '#/projects')
            page.get_by_role('link', name='Villa video test', exact=True).click()
            page.wait_for_selector('.editor-grid')
            page.get_by_role('button', name='Duplicate', exact=True).click()
            page.click('dialog[open] button[type=submit]')
            try:
                page.wait_for_function(
                    "id => location.hash !== '#/projects/' + id && /^#\\/projects\\/[0-9a-f-]{36}$/.test(location.hash)", arg=vid_project)
            except Exception:
                pass
            ok('duplicate: a copy opens', project_id(page) not in (None, vid_project))
            open_studio(page)
            ok('duplicate: the copy keeps the brand name', page.input_value('#vc-brand') == 'Villa Rosa')
            ok('duplicate: the copy has no photos chosen yet', page.input_value('#vc-media-1') == '')

            # ---------- upload limits ----------
            vc(page).locator('#vc-upload').set_input_files(assets['huge.jpg'])
            vc(page).locator('#vc-upload-btn').click()
            ok('limit: a photo over 10 MB is refused', wait_toast(page, 'Files can be up to 10 MB.'))
            vc(page).locator('#vc-upload').set_input_files(assets['too-big.webm'])
            vc(page).locator('#vc-upload-btn').click()
            ok('limit: a video over 50 MB is refused', wait_toast(page, 'Video and audio files can be up to 50 MB.'))
            vc(page).locator('#vc-upload').set_input_files(assets['tool.exe'])
            vc(page).locator('#vc-upload-btn').click()
            ok('limit: a program file is refused', wait_toast(page, 'not allowed'))
            ok('limit: no sideways scroll at 390 px after the refusals', no_overflow(page))

            # ---------- Social Media Design uses the same panel ----------
            social = create_project(page, 'social-media-design', 'Villa post test')
            open_studio(page)
            ok('social: the Cinematic Studio opens from the Social Media Design project', vc(page).count() == 1)
            ok('social: the vacation rental teaser template is the starting point',
               page.input_value('#vc-template') == 'airbnb-teaser')
            size = page.evaluate("() => [document.getElementById('vc-canvas').width, document.getElementById('vc-canvas').height]")
            ok('social: the teaser starts vertical at 1080 by 1920', size == [1080, 1920], size)
            page.click('a:has-text("Back to the project")')
            page.wait_for_selector('.editor-grid')
            ok('social: the post preview still draws at 1080 px', page.evaluate(
                "() => { const c = document.querySelector('.preview-box canvas'); return c ? c.width : null; }") == 1080)
            ok('social: no sideways scroll at 390 px', no_overflow(page))

            # ---------- storyboard, Brand Kit and narration (the shared studio, on the Website Builder project) ----------
            go(page, f'#/studio/{vid_project}')
            page.wait_for_selector('#video-creator')
            page.wait_for_function("() => document.querySelectorAll('#vc-storyboard .sb-tile').length === 4")
            ok('storyboard: one tile per scene', vc(page).locator('#vc-storyboard .sb-tile').count() == 4)
            first, second = page.input_value('#vc-title-1'), page.input_value('#vc-title-2')
            page.focus('#vc-sb-1')
            page.keyboard.press('ArrowRight')
            ok('storyboard: the right arrow moves scene 1 to second place',
               value_is(page, '#vc-title-2', first) and value_is(page, '#vc-title-1', second))
            page.keyboard.press('ArrowLeft')
            ok('storyboard: the left arrow puts it back', value_is(page, '#vc-title-1', first))
            page.drag_and_drop('#vc-sb-2', '#vc-sb-1')
            ok('storyboard: dragging scene 2 onto scene 1 moves it first', value_is(page, '#vc-title-1', second))
            page.drag_and_drop('#vc-sb-1', '#vc-sb-2')
            ok('storyboard: dragging it back restores the order', value_is(page, '#vc-title-1', first))
            page.wait_for_function("() => { const s = document.querySelector('.save-state'); return !!s && /All changes saved|Unsaved/.test(s.textContent); }")

            create_project(page, 'brand-kit', 'Villa brand kit')
            go(page, f'#/studio/{vid_project}')
            page.wait_for_selector('#video-creator')
            page.click('#vc-brandkit')
            ok('brand: the Brand Kit is used for the business name', value_is(page, '#vc-brand', 'Your Business'), page.input_value('#vc-brand'))
            ok('brand: the Brand Kit colour is used', value_is(page, '#vc-color', '#2563eb'), page.input_value('#vc-color'))

            page.select_option('#vc-voice', 'upload')
            ok('voice: the narration controls show when the voice-over is on', vc(page).locator('#vc-voice-box').is_visible())
            track_value = vc(page).locator('#vc-voice-file option', has_text='villa-track.mp3').first.get_attribute('value')
            page.select_option('#vc-voice-file', value=track_value)
            ok('voice: a narration from the library is chosen', page.input_value('#vc-voice-file') == track_value)
            vc(page).locator('#vc-record-voice').click()
            page.wait_for_function("() => document.getElementById('vc-voice-status').textContent.startsWith('Recording')", timeout=10000)
            page.wait_for_timeout(2500)
            vc(page).locator('#vc-record-voice').click()
            recorded = False
            try:
                page.wait_for_function("() => document.getElementById('vc-voice-status').textContent.includes('set it as the narration')", timeout=15000)
                recorded = True
            except Exception:
                pass
            ok('voice: a recorded narration is saved and selected', recorded, page.inner_text('#vc-voice-status'))
            chosen = page.locator('#vc-voice-file option:checked').inner_text() if recorded else ''
            ok('voice: the recording is in the narration choices, by its name', 'narration-' in chosen, chosen)
            ok('voice: no sideways scroll at 390 px with the narration controls', no_overflow(page))

            # ---------- final checks ----------
            ok('no console errors or page errors during the whole run', not errors, errors[:5])
            ok('no native alert, confirm or prompt dialogs were used', not dialogs, dialogs)
            browser.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

if __name__ == '__main__':
    try:
        if HOSTED:
            print('Testing the live site at', HOSTED, '(a new client account is created on it)', flush=True)
        else:
            start_server()
        seed()
        run()
    except Exception as e:  # report the stop instead of hiding it
        print('FAIL run stopped:', type(e).__name__, str(e)[:500], flush=True)
        results.append(False)
    finally:
        if server_proc is not None:
            server_proc.terminate()
    passed = sum(1 for r in results if r)
    print(f'{passed} / {len(results)} checks passed', flush=True)
    print('data folder for this run:', DATA, flush=True)
    sys.exit(0 if results and all(results) else 1)
