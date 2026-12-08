#!/usr/bin/env python3
# SiteSpring workspace (app/app.html), tested in real Chromium at a phone width (390 px).
# The app code is the real code. Only the Supabase library is replaced by test/browser/platform_stub.js, which keeps rows in
# localStorage and applies the same owner and Founder rules as the database. Nothing leaves this machine except the stub storage host,
# which is answered by the test itself.
# Covers: sign-in and failure, sign-up and reset screens, dashboard, all six services (create, edit, reopen after reload, preview,
# download, save to files), rename, duplicate, delete, file upload/download/delete with validation, the Files library, the account
# page and password change, sign-out, the Founder area (status and price, visible to the Founder only), no sideways scroll,
# no console errors, and no native alert/confirm/prompt dialogs.
import http.server, functools, os, re, sys, threading, base64
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
STUB = open(os.path.join(HERE, 'platform_stub.js'), encoding='utf-8').read()
PORT = 8794
BASE = f'http://127.0.0.1:{PORT}'
SUPABASE_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js'
PNG_1PX = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
UUID_HASH = re.compile(r'#/projects/([0-9a-f-]{36})$')
ALICE = ('alice@example.test', 'Alice-test-only-1')
ALICE_NEW_PW = 'Alice-test-only-2'
FOUNDER = ('founder@sitespring.test', 'Founder-test-only-1')

class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css'}
    def log_message(self, *a, **k):
        pass

srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()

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
        # Only the local app, the stub library and the test storage host may be reached. Anything else is refused.
        ctx.route(lambda url: not (url.startswith(BASE) or url.startswith('https://storage.test/') or url == SUPABASE_LIB),
                  lambda route: route.abort())
        ctx.route(SUPABASE_LIB, lambda route: route.fulfill(status=200, content_type='application/javascript', body=STUB))
        def storage_reply(route):
            # Like Supabase: a download name in the signed URL becomes the attachment's file name.
            from urllib.parse import urlparse, parse_qs
            name = (parse_qs(urlparse(route.request.url).query).get('download') or ['file'])[0]
            route.fulfill(status=200, body=b'stub-file-bytes', headers={
                'content-type': 'application/octet-stream', 'content-disposition': f'attachment; filename="{name}"'})
        ctx.route('https://storage.test/**', storage_reply)
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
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
        create_project(page, 'logo-maker', 'Brightline logo test')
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
        ok('seo tools: results saved to the project files', wait_appears(page, re.compile(r'-seo\.json$')))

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

        page.reload()
        page.wait_for_selector('#fld-headline')
        ok('social media: edits survive a reload', page.input_value('#fld-headline') == 'Summer sale is here')

        # ---------- rename, duplicate, delete (on the logo project) ----------
        logo_id = None
        go(page, '#/projects')
        page.wait_for_selector('h1:has-text("Projects")')
        logo_link = page.get_by_role('link', name='Brightline logo test', exact=True)
        logo_link.click()
        page.wait_for_selector('#fld-name')
        logo_id = project_id(page)
        page.get_by_role('button', name='Rename', exact=True).click()
        page.fill('dialog[open] input', 'Brightline logo renamed')
        page.click('dialog[open] button[type=submit]')
        try:
            page.wait_for_function("() => document.querySelector('h1') && document.querySelector('h1').textContent === 'Brightline logo renamed'")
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

        page.get_by_role('button', name='Delete', exact=True).click()
        page.click('dialog[open] button[type=submit]')
        try:
            page.wait_for_function("() => location.hash === '#/projects'")
            deleted = True
        except Exception:
            deleted = False
        ok('delete: the list opens after the project is removed', deleted)
        go(page, f'#/projects/{copy_id}')
        try:
            page.get_by_text('Project not found', exact=True).wait_for(state='visible', timeout=8000)
            gone = True
        except Exception:
            gone = False
        ok('delete: the removed project is no longer found', gone)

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
        page.select_option('#fl-project', label='Brightline logo renamed')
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
        go(page, '#/founder')
        page.wait_for_selector('h1:has-text("Founder")')
        row = page.locator('tr', has_text='Brightline logo renamed')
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

        # ---------- sign-up and reset screens ----------
        sign_out(page)
        page.get_by_role('button', name='Create account', exact=True).click()
        page.fill('#auth-name', 'New Person')
        page.fill('#auth-email', 'new@example.test')
        page.fill('#auth-password', 'New-person-1')
        page.click('form button[type=submit]')
        page.wait_for_selector('form .note:not([hidden])')
        ok('sign-up: asks the person to confirm their email', 'Check your email' in page.locator('form .note').inner_text())
        page.get_by_role('button', name='Forgot password', exact=True).click()
        page.fill('#auth-email', 'new@example.test')
        page.click('form button[type=submit]')
        page.wait_for_selector('form .note:not([hidden])')
        ok('reset: a neutral reset message is shown', 'reset link' in page.locator('form .note').inner_text())

        # ---------- final checks ----------
        ok('no console errors or page errors during the whole run', not errors, errors[:5])
        ok('no native alert, confirm or prompt dialogs were used', not dialogs, dialogs)
        browser.close()

if __name__ == '__main__':
    try:
        run()
    except Exception as e:  # report the stop instead of hiding it
        print('FAIL run stopped:', type(e).__name__, str(e)[:500], flush=True)
        results.append(False)
    passed = sum(1 for r in results if r)
    print(f'{passed} / {len(results)} checks passed', flush=True)
    sys.exit(0 if results and all(results) else 1)
