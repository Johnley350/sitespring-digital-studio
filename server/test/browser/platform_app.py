#!/usr/bin/env python3
# SiteSpring workspace (app/app.html), tested in real Chromium at a phone width (390 px), against the REAL server.
# This script starts server/server.mjs with a new, empty data folder, creates the Founder with server/cli.mjs and one client
# account through the sign-up API, then drives the page. Nothing is stubbed: accounts, sessions, projects, files and
# permissions are all handled by the server. Run from the project folder:  python3 server/test/browser/platform_app.py
import os, re, sys, json, base64, subprocess, tempfile, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
HOSTED = os.environ.get('SITESPRING_HOSTED_URL', '').rstrip('/')  # set this to test a live site instead (see server/README.md)
PORT = 8794
BASE = HOSTED or f'http://127.0.0.1:{PORT}'
RUN = os.urandom(3).hex()  # a live-site run makes its accounts and project names with this id, so it can be repeated
TAG = f' {RUN}' if HOSTED else ''
PNG_1PX = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
UUID_HASH = re.compile(r'#/projects/([0-9a-f-]{36})$')
ALICE = (f'alice.{RUN}@example.test' if HOSTED else 'alice@example.test', 'Alice-test-only-1')
NEW_EMAIL = f'new.{RUN}@example.test' if HOSTED else 'new@example.test'
RENAMED = f'Brightline logo renamed{TAG}'
ALICE_NEW_PW = 'Alice-test-only-2'
ALICE_RESET_PW = 'Alice-test-only-3'
FOUNDER = (os.environ.get('SITESPRING_FOUNDER_EMAIL', ''), os.environ.get('SITESPRING_FOUNDER_PASSWORD', '')) if HOSTED else ('founder@sitespring.test', 'Founder-test-only-1')
DATA = tempfile.mkdtemp(prefix='sitespring-ui-', dir=os.environ.get('SITESPRING_TEST_DIR') or None)
SERVER_ENV = {**os.environ, 'SITESPRING_DATA_DIR': DATA}
NODE_FLAGS = ['--disable-warning=ExperimentalWarning']
server_proc = None

def cli(*args, password=''):
    env = {**SERVER_ENV, 'SITESPRING_PASSWORD': password}
    return subprocess.run(['node', *NODE_FLAGS, os.path.join(ROOT, 'server', 'cli.mjs'), *args],
                          env=env, capture_output=True, text=True, timeout=60)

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
    if not HOSTED:  # on a live site the Founder already exists and is not made again
        r = cli('founder', FOUNDER[0], 'Test Founder', password=FOUNDER[1])
        if r.returncode != 0:
            raise RuntimeError('founder setup failed: ' + (r.stderr or r.stdout))
    status, body = api('auth/signup', {'email': ALICE[0], 'password': ALICE[1], 'full_name': 'Alice Owner'})
    if status != 200:
        raise RuntimeError('client setup failed: ' + json.dumps(body))

results = []
def ok(name, cond, detail=''):
    cond = bool(cond)
    results.append(cond)
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  ' + str(detail)[:300]), flush=True)

def wait_toast(page, text, timeout=8000):
    """True when a visible toast contains text. Returns False (does not raise) on timeout."""
    try:
        page.wait_for_function(
            "s => { const t = document.getElementById('toast'); return !!t && !t.hidden && t.textContent.includes(s); }",
            arg=text, timeout=timeout)
        return True
    except Exception:
        return False

def wait_appears(page, text, timeout=8000):
    # Matches list rows only: the Video Creator's scene menus hold the same file names as hidden <option> elements.
    loc = page.locator('li', has_text=text)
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

def hash_now(page):
    return page.evaluate("() => location.hash")

def project_id(page):
    m = UUID_HASH.search(hash_now(page))
    return m.group(1) if m else None

def no_overflow(page):
    return page.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")

def sign_in(page, email, password):
    page.fill('#auth-email', email)
    page.fill('#auth-password', password)
    page.click('form button[type=submit]')
    page.wait_for_selector('#nav a')

def sign_out(page):
    page.get_by_role('button', name='Sign out', exact=True).click()
    page.wait_for_selector('#auth-email')

def create_project(page, key, name):
    go(page, f'#/projects/new/{key}')
    page.wait_for_selector('#np-name')
    page.fill('#np-name', name)
    page.click('form button[type=submit]')
    page.wait_for_function("() => /^#\\/projects\\/[0-9a-f-]{36}$/.test(location.hash)", timeout=10000)
    page.wait_for_selector('.editor-grid')
    return project_id(page)

def export_card(page):
    return page.locator('section.card', has_text='Export and save')

def run():
    errors, dialogs = [], []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, accept_downloads=True)
        # Only the local server may be reached. Anything else is refused.
        ctx.route(lambda url: not url.startswith(BASE), lambda route: route.abort())
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        # Every error status the server returned, so the console check below can tell an expected refusal from a fault.
        bad_responses = []
        page.on('response', lambda r: bad_responses.append((r.status, r.url)) if r.status >= 400 else None)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: (dialogs.append(d.type), d.dismiss()))

        # ---------- signed out ----------
        page.goto(f'{BASE}/app/app.html')
        page.wait_for_selector('#auth-email')
        ok('signed out: the sign-in form is shown', page.locator('#auth-email').is_visible())
        ok('signed out: no sideways scroll at 390 px', no_overflow(page))

        page.fill('#auth-email', ALICE[0])
        page.fill('#auth-password', 'wrong-password-1')
        page.click('form button[type=submit]')
        page.wait_for_selector('form .alert:not([hidden])')
        ok('wrong password: a clear message is shown', 'not right' in page.locator('form .alert').inner_text(),
           page.locator('form .alert').inner_text())

        sign_in(page, *ALICE)
        page.wait_for_selector('h1:has-text("Welcome")')
        ok('sign-in: the dashboard opens with the account name', 'Alice Owner' in page.locator('h1').first.inner_text())
        ok('client: the Founder link is not shown', page.get_by_role('link', name='Founder', exact=True).count() == 0)
        services = ['Website Builder', 'Logo Maker', 'Website Design', 'Brand Kit', 'SEO Tools', 'Social Media Design']
        ok('dashboard: all six services are offered',
           all(page.locator('.service-card h3', has_text=s).count() == 1 for s in services))
        ok('dashboard: no sideways scroll at 390 px', no_overflow(page))

        # ---------- Website Builder ----------
        create_project(page, 'website-builder', 'Studio site test')
        ok('website builder: project created and opened', project_id(page) is not None)
        page.fill('#fld-business', 'Ada Studio')
        page.fill('#fld-email', 'ada@example.com')
        page.locator('button', has_text='Add service').click()
        page.fill('#svc-0-t', 'Web design')
        wait_saved(page, 'website builder')
        shadow_text = page.evaluate("() => document.querySelector('.site-preview').shadowRoot.textContent")
        ok('website builder: preview shows the business name and the service',
           'Ada Studio' in shadow_text and 'Web design' in shadow_text)
        ok('website builder: preview has the contact mailto link',
           page.evaluate("() => !!document.querySelector('.site-preview').shadowRoot.querySelector('a[href=\"mailto:ada@example.com\"]')"))
        page.reload()
        page.wait_for_selector('#fld-business')
        ok('website builder: edits are kept after a reload',
           page.input_value('#fld-business') == 'Ada Studio' and page.input_value('#svc-0-t') == 'Web design')
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('website builder: HTML download has the business name', d.value.suggested_filename == 'ada-studio.html', d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('website builder: source saved to the project files (toast)', wait_toast(page, 'Saved ada-studio-website.txt'))
        ok('website builder: saved source is listed in the project', wait_appears(page, 'ada-studio-website.txt'))
        ok('website builder: no sideways scroll at 390 px', no_overflow(page))

        # ---------- Logo Maker ----------
        create_project(page, 'logo-maker', f'Brightline logo test{TAG}')
        page.fill('#fld-name', 'Brightline')
        page.select_option('#fld-shape', 'circle')
        wait_saved(page, 'logo maker')
        svg = page.evaluate("() => decodeURIComponent(document.querySelector('.preview-box img').src)")
        ok('logo maker: preview is an SVG with the name and the chosen circle badge',
           'Brightline' in svg and '<circle' in svg, svg[:120])
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('logo maker: SVG download', d.value.suggested_filename == 'brightline-logo.svg', d.value.suggested_filename)
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').nth(1).click()
        ok('logo maker: PNG download', d.value.suggested_filename == 'brightline-logo.png', d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('logo maker: SVG saved to the project files', wait_appears(page, 'brightline-logo.svg'))

        # ---------- Website Design ----------
        create_project(page, 'website-design', 'Design system test')
        page.select_option('#fld-headingFont', 'Verdana')
        page.fill('#fld-radius', '12')
        wait_saved(page, 'website design')
        ok('website design: contrast checks are listed', page.locator('.check').count() >= 5)
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('website design: tokens CSS download', d.value.suggested_filename == 'site-tokens.css', d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('website design: tokens saved to the project files', wait_appears(page, 'site-tokens.css'))

        # ---------- Brand Kit ----------
        create_project(page, 'brand-kit', 'Brand kit test')
        page.fill('#fld-name', 'Brightline')
        page.fill('#fld-voice', 'Warm, direct')
        wait_saved(page, 'brand kit')
        ok('brand kit: four colour scales are drawn', page.locator('.scale-row').count() == 4)
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('brand kit: brand guide download', d.value.suggested_filename == 'brightline-brand-guide.html', d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('brand kit: JSON saved to the project files', wait_appears(page, 'brightline-brand.json'))

        # ---------- SEO Tools ----------
        create_project(page, 'seo-tools', 'SEO check test')
        page.fill('#fld-keyword', 'logo design')
        page.fill('#fld-title', 'Logo design studio for small businesses in Ohio')
        wait_saved(page, 'seo tools')
        ok('seo tools: a score out of 100 is shown', re.search(r'\d+/100', page.locator('.score').inner_text()) is not None)
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('seo tools: report download', d.value.suggested_filename.endswith('-seo-report.html'), d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('seo tools: results saved to the project files', wait_appears(page, re.compile(r'-seo\.json')))

        # ---------- Social Media Design ----------
        create_project(page, 'social-media-design', 'Post test')
        page.fill('#fld-headline', 'Summer sale is here')
        wait_saved(page, 'social media')
        canvas_w = page.evaluate("() => { const c = document.querySelector('.preview-box canvas'); return c ? c.width : null; }")
        ok('social media: the post is drawn at 1080 px wide', canvas_w == 1080, canvas_w)
        with page.expect_download() as d:
            export_card(page).locator('button', has_text='Download').first.click()
        ok('social media: PNG download', d.value.suggested_filename.endswith('.png'), d.value.suggested_filename)
        export_card(page).locator('button', has_text='Save to project files').first.click()
        ok('social media: PNG saved to the project files (default handle in the name)', wait_appears(page, 'yourbusiness-square.png'))
        ok('social media: no sideways scroll at 390 px', no_overflow(page))

        # Saving a file also records it in the project, so the editor has a save to finish first (as a person would wait for it)
        page.wait_for_function("() => /All changes saved/.test(document.querySelector('.save-state')?.textContent || '')")
        page.reload()
        page.wait_for_selector('#fld-headline')
        ok('social media: edits survive a reload', page.input_value('#fld-headline') == 'Summer sale is here')

        # ---------- rename, duplicate, delete (on the logo project) ----------
        logo_id = None
        go(page, '#/projects')
        page.wait_for_selector('h1:has-text("Projects")')
        logo_link = page.get_by_role('link', name=f'Brightline logo test{TAG}', exact=True)
        logo_link.click()
        page.wait_for_selector('#fld-name')
        logo_id = project_id(page)
        page.get_by_role('button', name='Rename', exact=True).click()
        page.fill('dialog[open] input', RENAMED)
        page.click('dialog[open] button[type=submit]')
        try:
            page.wait_for_function("(name) => document.querySelector('h1') && document.querySelector('h1').textContent === name", arg=RENAMED)
            renamed = True
        except Exception:
            renamed = False
        ok('rename: the title shows the new name', renamed)

        page.get_by_role('button', name='Duplicate', exact=True).click()
        page.click('dialog[open] button[type=submit]')
        try:  # wait for a DIFFERENT project id, not the one already open
            page.wait_for_function(
                "id => location.hash !== '#/projects/' + id && /^#\\/projects\\/[0-9a-f-]{36}$/.test(location.hash)", arg=logo_id)
        except Exception:
            pass
        copy_id = project_id(page)
        ok('duplicate: a new project opens', copy_id is not None and copy_id != logo_id)
        page.wait_for_selector('#fld-name')
        ok('duplicate: the copy keeps the saved tool data', page.input_value('#fld-name') == 'Brightline')

        # Only the Founder deletes a project, so a client sees no Delete button on it (the Founder deletes the copy below).
        ok('delete: a client has no Delete button on a project', page.get_by_role('button', name='Delete', exact=True).count() == 0)

        # ---------- project files ----------
        go(page, f'#/projects/{logo_id}')
        page.wait_for_selector('#upload-input')
        page.set_input_files('#upload-input', {'name': 'brief.png', 'mimeType': 'image/png', 'buffer': PNG_1PX})
        page.get_by_role('button', name='Upload file', exact=True).click()
        ok('upload: a PNG uploads and shows a message', wait_toast(page, 'Uploaded brief.png'))
        ok('upload: the file appears in the project list', wait_appears(page, 'brief.png'))
        with page.expect_download() as d:
            page.locator('li', has_text='brief.png').get_by_role('button', name='Download').click()
        ok('file download: keeps the original name', d.value.suggested_filename == 'brief.png', d.value.suggested_filename)

        page.set_input_files('#upload-input', {'name': 'bad.exe', 'mimeType': 'application/x-msdownload', 'buffer': b'MZ'})
        page.get_by_role('button', name='Upload file', exact=True).click()
        ok('upload: a disallowed file type is refused with a message', wait_toast(page, 'not allowed'))

        page.set_input_files('#upload-input', {'name': 'huge.png', 'mimeType': 'image/png', 'buffer': b'\x00' * (10 * 1024 * 1024 + 1)})
        page.get_by_role('button', name='Upload file', exact=True).click()
        ok('upload: a file over 10 MB is refused with a message', wait_toast(page, 'Files can be up to 10 MB.'))

        page.locator('li', has_text='brief.png').get_by_role('button', name='Delete', exact=True).click()
        page.click('dialog[open] button[type=submit]')
        ok('file delete: confirmed and the file is removed', wait_toast(page, 'File deleted.')
           and page.locator('li', has_text='brief.png').count() == 0)
        ok('project view: no sideways scroll at 390 px', no_overflow(page))

        # ---------- Files library ----------
        go(page, '#/files')
        page.wait_for_selector('h1:has-text("Files")')
        ok('files library: lists the saved exports of this account', wait_appears(page, 'brightline-logo.svg'))
        page.select_option('#fl-project', label=RENAMED)
        page.set_input_files('#upload-input', {'name': 'library.png', 'mimeType': 'image/png', 'buffer': PNG_1PX})
        page.get_by_role('button', name='Upload file', exact=True).click()
        ok('files library: upload goes to the chosen project', wait_appears(page, 'library.png'))
        ok('files library: no sideways scroll at 390 px', no_overflow(page))

        # ---------- account ----------
        go(page, '#/account')
        page.wait_for_selector('#ac-name')
        page.fill('#ac-name', 'Alice Owner')
        page.fill('#ac-biz', 'Owner Studio')
        page.fill('#ac-phone', '555-0100')
        page.locator('form', has=page.locator('#ac-name')).get_by_role('button', name='Save details').click()
        ok('account: details saved (toast)', wait_toast(page, 'Your details are saved.'))
        page.reload()
        page.wait_for_selector('#ac-biz')
        ok('account: details are kept after a reload', page.input_value('#ac-biz') == 'Owner Studio')

        pw_form = page.locator('form', has=page.locator('#ac-pw'))
        page.fill('#ac-pw', ALICE_NEW_PW)
        page.fill('#ac-pw2', 'Different-test-1')
        pw_form.get_by_role('button', name='Update password').click()
        ok('password: a mismatch is refused', 'do not match' in pw_form.locator('.alert').inner_text())
        page.fill('#ac-pw2', ALICE_NEW_PW)
        pw_form.get_by_role('button', name='Update password').click()
        ok('password: updated (toast)', wait_toast(page, 'Your password is updated.'))
        sign_out(page)
        ok('sign-out: the sign-in form is shown again', page.locator('#auth-email').is_visible())
        sign_in(page, ALICE[0], ALICE_NEW_PW)
        ok('password: the new password signs in', page.locator('#nav a').count() > 0)

        # ---------- Founder area: a client is refused ----------
        go(page, '#/founder')
        page.wait_for_selector('h1')
        ok('founder page: a client sees the Founder-only notice', page.get_by_text('Founder only', exact=True).count() == 1)

        # ---------- Founder ----------
        sign_out(page)
        sign_in(page, *FOUNDER)
        ok('founder: the Founder link is shown', page.get_by_role('link', name='Founder', exact=True).count() == 1)
        ok('founder: the free-access note is shown on the dashboard', page.get_by_text('Founder access is free').count() == 1)
        # The Founder deletes the duplicate project: only the Founder can delete a project.
        go(page, f'#/projects/{copy_id}')
        page.wait_for_selector('#fld-name')
        page.get_by_role('button', name='Delete', exact=True).click()
        page.click('dialog[open] button[type=submit]')
        try:
            page.wait_for_function("() => location.hash === '#/projects'")
            deleted = True
        except Exception:
            deleted = False
        ok('founder: deletes the duplicate project, and the list opens', deleted)
        go(page, f'#/projects/{copy_id}')
        try:
            page.get_by_text('Project not found', exact=True).wait_for(state='visible', timeout=8000)
            gone = True
        except Exception:
            gone = False
        ok('founder: the deleted project is no longer found', gone)
        go(page, '#/founder')
        page.wait_for_selector('h1:has-text("Founder")')
        row = page.locator('tr', has_text=RENAMED)
        ok('founder: sees the client project in the all-projects list', row.count() == 1)
        row.locator('select').select_option('review')
        row.locator('input[type=number]').fill('250')
        row.get_by_role('button', name='Save', exact=True).click()
        ok('founder: status and price saved (toast)', wait_toast(page, 'Project updated.'))
        ok('founder: no sideways scroll at 390 px', no_overflow(page))

        sign_out(page)
        sign_in(page, ALICE[0], ALICE_NEW_PW)
        go(page, f'#/projects/{logo_id}')
        page.wait_for_selector('#fld-name')
        ok('client: sees the status the Founder set', page.get_by_text('In review', exact=True).count() == 1)
        ok('client: has no price field (the Founder sets prices)', page.locator('#pd-price').count() == 0)

        # ---------- sign-up, and password reset by the Founder ----------
        sign_out(page)
        page.get_by_role('button', name='Create account', exact=True).click()
        page.fill('#auth-name', 'New Person')
        page.fill('#auth-email', NEW_EMAIL)
        page.fill('#auth-password', 'New-person-1')
        page.click('form button[type=submit]')
        try:
            page.wait_for_selector('#nav a', timeout=10000)
            signed_up = True
        except Exception:
            signed_up = False
        ok('sign-up: the new account is signed in straight away (no email step)', signed_up)
        sign_out(page)
        page.get_by_role('button', name='Forgot password', exact=True).click()
        page.fill('#auth-email', NEW_EMAIL)
        page.click('form button[type=submit]')
        page.wait_for_selector('form .alert:not([hidden])')
        ok('reset by email: refused with a clear message (no email service on this server)',
           'Ask the Founder' in page.locator('form .alert').inner_text())
        if HOSTED:
            print('SKIP founder password reset: the Founder sets a password on the server computer, so it does not run on a live site', flush=True)
        else:
            # The Founder sets a new password from the command line; the client signs in with it and the old one is refused.
            r = cli('set-password', ALICE[0], password=ALICE_RESET_PW)
            ok('founder reset: the command-line tool sets a new client password', r.returncode == 0, r.stderr or r.stdout)
            page.goto(f'{BASE}/app/app.html')
            page.wait_for_selector('#auth-email')
            page.fill('#auth-email', ALICE[0])
            page.fill('#auth-password', ALICE_NEW_PW)
            page.click('form button[type=submit]')
            try:
                page.wait_for_selector('form .alert:not([hidden])', timeout=8000)
                old_refused = 'not right' in page.locator('form .alert').inner_text()
            except Exception:
                old_refused = False
            ok('founder reset: the old password is refused', old_refused)
            sign_in(page, ALICE[0], ALICE_RESET_PW)
            ok('founder reset: the client signs in with the new password', page.locator('#nav a').count() > 0)
        # ---------- final checks ----------
        # The browser logs every error status as 'Failed to load resource'. Those are only the three wrong-password refusals
        # (sign-in with a wrong password, reset by email, and the old password after a change), each answered 400 by the sign-in API.
        refusal_logs = [e for e in errors if e.startswith('Failed to load resource')]
        real_errors = [e for e in errors if not e.startswith('Failed to load resource')]
        expected = [x for x in bad_responses if x[0] == 400 and (x[1].endswith('/api/auth/token') or x[1].endswith('/api/auth/reset'))]
        unexpected = [x for x in bad_responses if x not in expected]
        ok('no console errors or page errors during the whole run', not real_errors, real_errors[:5])
        ok('only the expected sign-in refusals returned an error status', not unexpected and len(refusal_logs) == len(expected) == (2 if HOSTED else 3),
           {'unexpected': unexpected[:5], 'logged': len(refusal_logs), 'expected': len(expected)})
        ok('no native alert, confirm or prompt dialogs were used', not dialogs, dialogs)
        browser.close()

if __name__ == '__main__':
    try:
        if HOSTED:
            if not all(FOUNDER):
                raise RuntimeError('set SITESPRING_FOUNDER_EMAIL and SITESPRING_FOUNDER_PASSWORD to test a live site')
            print('Testing the live site at', HOSTED, '(new accounts and projects are created on it)', flush=True)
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
