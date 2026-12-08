#!/usr/bin/env python3
# Public homepage (index.html) on the REAL server: the inquiry form saves a request, the Founder can read it, visitors cannot,
# and no demo banner appears. Starts server/server.mjs with a new, empty data folder. Run from the project folder:
#   python3 server/test/browser/homepage_inquiry.py
import json, os, subprocess, sys, tempfile, time, urllib.request, urllib.error
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
HOSTED = os.environ.get('SITESPRING_HOSTED_URL', '').rstrip('/')  # set this to test a live site instead (see server/README.md)
PORT = 8796
BASE = HOSTED or f'http://127.0.0.1:{PORT}'
RUN = os.urandom(3).hex()  # on a live site the inquiry gets this id in its name, so it can be found among others
NAME = f'Dana Visitor {RUN}' if HOSTED else 'Dana Visitor'
FOUNDER = (os.environ.get('SITESPRING_FOUNDER_EMAIL', ''), os.environ.get('SITESPRING_FOUNDER_PASSWORD', '')) if HOSTED else ('founder@sitespring.test', 'Founder-test-only-1')
DATA = tempfile.mkdtemp(prefix='sitespring-home-', dir=os.environ.get('SITESPRING_TEST_DIR') or None)
ENV = {**os.environ, 'SITESPRING_DATA_DIR': DATA}
FLAGS = ['--disable-warning=ExperimentalWarning']
results = []

def ok(name, cond, detail=''):
    cond = bool(cond)
    results.append(cond)
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  ' + str(detail)[:300]), flush=True)

def api(route, body, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    req = urllib.request.Request(f'{BASE}/api/{route}', data=json.dumps(body).encode(), headers=headers, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())

def main():
    server = None
    try:
        if HOSTED:
            if not all(FOUNDER):
                raise RuntimeError('set SITESPRING_FOUNDER_EMAIL and SITESPRING_FOUNDER_PASSWORD to test a live site')
            print('Testing the live site at', HOSTED, '(a test inquiry is saved on it)', flush=True)
        else:
            subprocess.run(['node', *FLAGS, os.path.join(ROOT, 'server', 'cli.mjs'), 'founder', FOUNDER[0], 'Test Founder'],
                           env={**ENV, 'SITESPRING_PASSWORD': FOUNDER[1]}, check=True, capture_output=True, timeout=60)
            log = open(os.path.join(DATA, 'server.log'), 'w')
            server = subprocess.Popen(['node', *FLAGS, os.path.join(ROOT, 'server', 'server.mjs')], cwd=ROOT,
                                      env={**ENV, 'PORT': str(PORT), 'HOST': '127.0.0.1'}, stdout=log, stderr=log)
            for _ in range(150):
                try:
                    with urllib.request.urlopen(f'{BASE}/supabase-config.js', timeout=2):
                        break
                except Exception:
                    time.sleep(0.1)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            ctx = browser.new_context(viewport={'width': 390, 'height': 844})
            ctx.route(lambda url: not url.startswith(BASE), lambda route: route.abort())
            page = ctx.new_page()
            page.set_default_timeout(15000)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(f'{BASE}/')
            page.wait_for_selector('#projectForm')
            ok('homepage: no demo banner on the real server', page.locator('#demo-banner').count() == 0)
            page.fill('#name', NAME)
            page.fill('#email', 'dana@example.test')
            page.fill('#business', 'Dana Bakery')
            page.select_option('#service', 'Logo Maker')
            page.fill('#details', 'We need a logo for a bakery opening in March.')
            page.click('#projectForm button[type=submit]')
            page.wait_for_function("() => /Thank you/.test(document.getElementById('formStatus').textContent)", timeout=15000)
            ok('inquiry: the form reports that it was submitted', True)
            status, body = api('auth/token', {'email': FOUNDER[0], 'password': FOUNDER[1]})
            token = body['data']['session']['access_token'] if status == 200 else None
            ok('founder: signs in to read inquiries', token is not None, body)
            status, rows = api('rest/service_requests', {'op': 'select', 'select': 'full_name,email,service_type,message,status'}, token)
            saved = [r for r in (rows.get('data') or []) if r.get('full_name') == NAME]
            ok('inquiry: the server stored the request for the Founder',
               len(saved) == 1 and saved[0]['service_type'] == 'Logo Maker'
               and saved[0]['status'] == 'new' and 'bakery' in saved[0]['message'], saved)
            status, anon = api('rest/service_requests', {'op': 'select', 'select': 'full_name'})
            ok('inquiry: a visitor cannot read inquiries', anon.get('data') == [], anon)
            page.goto(f'{BASE}/app/app.html')
            page.wait_for_selector('#auth-email')
            ok('workspace: no demo banner on the real server', page.locator('#demo-banner').count() == 0)
            ok('no page errors on the homepage or the workspace', not errors, errors[:5])
            browser.close()
    finally:
        if server is not None:
            server.terminate()
    passed = sum(1 for r in results if r)
    print(f'{passed} / {len(results)} checks passed', flush=True)
    print('data folder for this run:', DATA, flush=True)
    return 0 if results and all(results) else 1

if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        print('FAIL run stopped:', type(e).__name__, str(e)[:500], flush=True)
        sys.exit(1)
