#!/usr/bin/env python3
# Six-service catalog on the public homepage (index.html). Real page in Chromium; the Supabase library and config are stubbed, so no network calls.
# Checks: database-driven list (the six active services and their prices), the built-in fallback list, the six inquiry options,
# each "Request this service" link pre-selecting its service and jumping to #contact, no PayPal text, and no sideways scroll on a phone (390 px).
import http.server, threading, functools, json, os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PORT = 8786
BASE = f'http://127.0.0.1:{PORT}'

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k):
        pass

srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
res = []

def ok(name, cond, detail=''):
    cond = bool(cond)
    res.append(cond)
    print(('PASS ' if cond else 'FAIL ') + name + (' ' + str(detail)[:300] if not cond else ''))

SIX = ['Website Builder', 'Logo Maker', 'Website Design', 'Brand Kit', 'SEO Tools', 'Social Media Design']
OPTIONS = ['Choose a service'] + SIX + ['Other / Not Sure Yet']
COPY = {
    'Website Builder': 'Build professional websites.',
    'Logo Maker': 'Create business logos.',
    'Website Design': 'Customize layouts and visual designs.',
    'Brand Kit': 'Create brand colors, fonts, and identity.',
    'SEO Tools': 'Improve website search visibility.',
    'Social Media Design': 'Create graphics for social media.',
}
# The active rows the migration leaves in the catalog (matches the scratch run in test/sql/six_services_test.sh).
DB_ROWS = [
    {'name': 'Website Builder', 'category': 'Website', 'description': COPY['Website Builder'], 'price_from': None, 'price_note': None, 'sort_order': 1},
    {'name': 'Logo Maker', 'category': 'Brand', 'description': COPY['Logo Maker'], 'price_from': None, 'price_note': None, 'sort_order': 2},
    {'name': 'Website Design', 'category': 'Website', 'description': COPY['Website Design'], 'price_from': '499.00',
     'price_note': 'Final cost depends on website size and features.', 'sort_order': 3},
    {'name': 'Brand Kit', 'category': 'Brand', 'description': COPY['Brand Kit'], 'price_from': None, 'price_note': None, 'sort_order': 4},
    {'name': 'SEO Tools', 'category': 'Marketing', 'description': COPY['SEO Tools'], 'price_from': None, 'price_note': None, 'sort_order': 5},
    {'name': 'Social Media Design', 'category': 'Marketing', 'description': COPY['Social Media Design'], 'price_from': None, 'price_note': None, 'sort_order': 6},
]
RETIRED = ['Small Business Websites', 'Logo Design', 'Brand Identity', 'Marketing Graphics', 'Portfolio Websites',
           'Landing Pages', 'Website Content Layout', 'Mobile-Friendly Updates', 'Website Redesign', 'E-commerce Website']

def stub_library(rows, fail):
    # Replaces the Supabase library: a query chain whose order() resolves with the given rows (or an error).
    result = 'null' if fail else json.dumps(rows)
    err = '{message:"stub failure"}' if fail else 'null'
    return ("window.supabase={createClient:function(){return{from:function(){var q={select:function(){return q},eq:function(){return q},"
            "order:function(){window.__queried=true;return Promise.resolve({data:" + result + ",error:" + err + "})},"
            "insert:function(){return Promise.resolve({error:null})}};return q}}}};")

CONFIG = "window.SITESPRING_SUPABASE_CONFIG={url:'https://example.invalid',anonKey:'stub'};"

def open_page(br, rows, fail, width):
    pg = br.new_context(viewport={'width': width, 'height': 800}, device_scale_factor=1).new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    lib = stub_library(rows, fail)

    def route(r):
        u = r.request.url
        if u.endswith('/supabase-config.js'):
            return r.fulfill(body=CONFIG, content_type='application/javascript')
        if 'cdn.jsdelivr.net' in u:
            return r.fulfill(body=lib, content_type='application/javascript')
        if u.startswith(BASE):
            return r.continue_()
        return r.abort()  # no other network: fonts, images, analytics

    pg.route('**/*', route)
    pg.goto(BASE + '/index.html')
    pg.wait_for_selector('#serviceGrid .card')
    pg.wait_for_function('window.__queried === true')
    pg.wait_for_timeout(300)  # let the loader's promise finish rendering
    return pg

def check_catalog(pg, label, expect_prices):
    names = pg.eval_on_selector_all('#serviceGrid article.card h3', 'els => els.map(e => e.textContent.trim())')
    ok(f'{label}: exactly the six services, in order', names == SIX, names)
    descs = pg.eval_on_selector_all('#serviceGrid article.card h3',
                                    'els => els.map(e => e.parentElement.querySelector(":scope > p").textContent.trim())')
    ok(f'{label}: the approved one-line copy on each card', descs == [COPY[n] for n in SIX], descs)
    options = pg.eval_on_selector_all('#service option', 'els => els.map(e => e.textContent.trim())')
    ok(f'{label}: inquiry options are the six services plus "Other / Not Sure Yet"', options == OPTIONS, options)
    links = pg.eval_on_selector_all('#serviceGrid a[data-service]', 'els => els.map(e => [e.dataset.service, e.getAttribute("href"), e.textContent.trim()])')
    ok(f'{label}: one "Request this service" link per card, pointing to #contact',
       [l[0] for l in links] == SIX and all(l[1] == '#contact' and l[2] == 'Request this service' for l in links), links)
    if expect_prices:
        prices = pg.eval_on_selector_all('#serviceGrid article.card', '''els => els.map(e => {
            const p = e.querySelector('p.price'); return [e.querySelector('h3').textContent.trim(), p ? p.textContent.trim() : null]; })''')
        want = {'Website Design': 'Starting at $499'}
        good = all((p == want.get(n, 'Custom quote')) for n, p in prices) and len(prices) == 6
        ok(f'{label}: Website Design shows "Starting at $499"; the other five show "Custom quote"', good, prices)
    retired_here = pg.evaluate('''(names) => {
        const scope = [document.getElementById('services'), document.getElementById('service')];
        const text = scope.map(e => e ? e.innerText + ' ' + e.textContent : '').join(' ');
        return names.filter(n => text.includes(n)); }''', RETIRED)
    ok(f'{label}: no retired service names in the services section or the inquiry form', retired_here == [], retired_here)

def check_links_preselect(pg, label):
    for name in SIX:
        pg.click(f'#serviceGrid a[data-service="{name}"]')
        pg.wait_for_timeout(150)
        value = pg.eval_on_selector('#service', 'e => e.value')
        hash_ = pg.evaluate('() => location.hash')
        ok(f'{label}: "Request this service" for {name} pre-selects it and goes to #contact',
           value == name and hash_ == '#contact', (value, hash_))

with sync_playwright() as p:
    br = p.chromium.launch()

    # 1. Database-driven list, desktop.
    pg = open_page(br, DB_ROWS, False, 1280)
    check_catalog(pg, 'database list', expect_prices=True)
    check_links_preselect(pg, 'database list')
    ok('database list: no PayPal text on the page', 'paypal' not in pg.content().lower())
    ok('database list: no page errors', pg.errs == [], pg.errs)
    pg.context.close()

    # 2. Built-in fallback when the database is unavailable, desktop.
    pg = open_page(br, DB_ROWS, True, 1280)
    check_catalog(pg, 'fallback list', expect_prices=False)
    check_links_preselect(pg, 'fallback list')
    ok('fallback list: no page errors', pg.errs == [], pg.errs)
    pg.context.close()

    # 3. Phone width (390 px), database list: no sideways scroll, every card inside the screen.
    pg = open_page(br, DB_ROWS, False, 390)
    scroll = pg.evaluate('() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]')
    ok('390 px: the page does not scroll sideways', scroll[0] <= scroll[1], scroll)
    overflow = pg.evaluate('''() => [...document.querySelectorAll('#serviceGrid article.card, #service')]
        .map(e => e.getBoundingClientRect().right).filter(r => r > document.documentElement.clientWidth + 1).length''')
    ok('390 px: service cards and the inquiry select stay inside the screen', overflow == 0, overflow)
    ok('390 px: no page errors', pg.errs == [], pg.errs)
    pg.context.close()

    br.close()

passed, total = sum(res), len(res)
print(f'six services browser: {passed} / {total}')
sys.exit(0 if total and all(res) else 1)
