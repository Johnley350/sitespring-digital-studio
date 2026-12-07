# Booking deposits in the browser: customer pay page (book-pay.html), the booking widget's deposit step, and the owner/Founder payment status + refund button.
# Real pages and scripts in Chromium; the payment service and the database are MOCKS (so this proves page behaviour, not PayPal or Supabase).
import threading, http.server, socketserver, functools, json, re, sys, os, datetime
from playwright.sync_api import sync_playwright
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
PORT = 8795
srv = socketserver.TCPServer(('127.0.0.1', PORT), functools.partial(Q, directory=REPO)); threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}'; API = 'https://x.supabase.co/functions/v1/bk-payments'; SB = 'https://jyzogizsoobgoipsuxkm.supabase.co'
STUB = open(os.path.join(os.path.dirname(__file__), 'stub.js')).read(); res = []
TOK = 'ab' * 32
def ok(n, c, x=''):
    c = bool(c); res.append(c); print(('PASS ' if c else 'FAIL ') + n + (' ' + str(x)[:300] if not c and x else ''))
CFG_ON = f"window.SITESPRING_PAYMENTS_CONFIG={{apiBase:'',bookingApiBase:'{API}'}};"

with sync_playwright() as p:
    br = p.chromium.launch()
    # ======================= A. customer pay page =======================
    class Svc:
        def __init__(s, **k): s.i = dict(business='Pay <b>Co</b>', service='Cut', date='2030-06-18', time='10:00:00', booking_status='pending', payment_status='awaiting', deposit_cents=2000); s.i.update(k); s.calls = []; s.after_capture = None; s.create = {'approveUrl': 'https://www.sandbox.paypal.com/checkoutnow?token=ORD123456'}; s.create_status = 200
        def handler(s, route):
            r = route.request; H = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json'}
            if r.method == 'OPTIONS': return route.fulfill(status=204, headers=H)
            path = r.url.split('/bk-payments/')[1]; body = json.loads(r.post_data) if r.post_data else None; s.calls.append((path.split('?')[0], body))
            if path.startswith('status'):
                if TOK not in path: return route.fulfill(status=404, headers=H, body='{"error":"NOT_FOUND"}')
                return route.fulfill(headers=H, body=json.dumps(s.i))
            if path == 'create-order': return route.fulfill(status=s.create_status, headers=H, body=json.dumps(s.create))
            if path == 'capture':
                if s.after_capture: s.i.update(s.after_capture)
                return route.fulfill(headers=H, body='{"status":"processing"}')
            route.fulfill(status=404, headers=H, body='{}')
    def pay_page(svc, qs=f'?t={TOK}', cfg=True, clock=False):
        pg = br.new_context(viewport={'width': 390, 'height': 800}).new_page(); pg.errs = []; pg.nav = []
        pg.on('pageerror', lambda e: pg.errs.append(str(e)))
        pg.route(API + '/**', svc.handler)
        pg.route('https://www.sandbox.paypal.com/**', lambda r: (pg.nav.append(r.request.url), r.fulfill(body='paypal', content_type='text/html'))[1])
        if cfg: pg.route('**/pay-config.js', lambda r: r.fulfill(body=CFG_ON, content_type='application/javascript'))
        if clock: pg.clock.install()
        pg.goto(BASE + '/book-pay.html' + qs); pg.wait_for_timeout(400); return pg
    s = Svc(); pg = pay_page(s); t = pg.inner_text('#app')
    ok('pay page: shows business, service, date, time and the deposit from the server ($20.00)', '$20.00' in t and 'Cut' in t and '10:00 AM' in t and 'June 18, 2030' in t, t)
    ok('pay page: business name is shown as text (markup not interpreted)', 'Pay <b>Co</b>' in t and pg.locator('#app b').count() == 0 and 'Pay Co' not in t)
    ok('pay page: customer name, email and phone are never shown', not re.search(r'@|\(\d{3}\)|555', t))
    ok('pay page: says the appointment is not confirmed yet', 'not confirmed' in t)
    pg.click('#pay'); pg.wait_for_timeout(500)
    ok('pay button: sends ONLY the private token (the browser never names an amount)', [c for c in s.calls if c[0] == 'create-order'][0][1] == {'token': TOK})
    ok('pay button: goes to PayPal (sandbox https address) and nowhere else', pg.nav == ['https://www.sandbox.paypal.com/checkoutnow?token=ORD123456'], pg.nav)
    s = Svc(); s.create = {'approveUrl': 'https://evil.example/pay'}; pg = pay_page(s); pg.click('#pay'); pg.wait_for_timeout(400)
    ok('pay button: an approve address that is not PayPal is refused (no redirect)', pg.url.startswith(BASE) and 'went wrong' in pg.inner_text('#app'), pg.url)
    s = Svc(); s.create_status = 409; s.create = {'error': 'ALREADY_PAID'}; pg = pay_page(s); pg.click('#pay'); pg.wait_for_timeout(300)
    ok('pay button: server says already paid -> plain message, button usable again', 'already paid' in pg.inner_text('#app') and not pg.locator('#pay').is_disabled())
    # return from PayPal
    s = Svc(); s.after_capture = {'payment_status': 'paid'}; pg = pay_page(s, f'?t={TOK}&return=1&token=ORD123456&PayerID=XYZ'); pg.wait_for_timeout(500); t = pg.inner_text('#app')
    ok('return: asks the server to capture with the order id, then shows "Deposit received" from the server status', ('capture', {'token': TOK, 'orderId': 'ORD123456'}) in s.calls and 'Deposit received' in t and 'not confirmed' in t, t)
    ok('return: the order id and PayerID are removed from the address bar', 'PayerID' not in pg.url and 'ORD123456' not in pg.url and pg.url.endswith('?t=' + TOK), pg.url)
    s = Svc(); pg = pay_page(s, f'?t={TOK}&return=1&token=FORGED0001', clock=True); pg.wait_for_timeout(200)
    ok('FORGED return: while the server says awaiting, the page never claims payment', 'Deposit received' not in pg.inner_text('#app') and 'Waiting for PayPal' in pg.inner_text('#app'), pg.inner_text('#app'))
    for _ in range(24): pg.clock.run_for(3100); pg.wait_for_timeout(80)   # each wait is a timer followed by a real network answer
    t = pg.inner_text('#app')
    ok('FORGED return: after waiting it says "do not pay again" and still not paid', 'do not pay again' in t and 'Deposit received' not in t, t)
    s = Svc(payment_status='needs_review'); t = pay_page(s).inner_text('#app')
    ok('needs review: tells the customer not to pay again and to contact the business', 'do not pay again' in t.lower() and 'need to check' in t)
    s = Svc(booking_status='cancelled', payment_status='none'); t = pay_page(s).inner_text('#app')
    ok('released/cancelled booking: no pay button, plain explanation', 'no longer open' in t)
    s = Svc(payment_status='refunded'); ok('refunded: says so', 'refunded' in pay_page(s).inner_text('#app'))
    s = Svc(); pg = pay_page(s, '?t=nothex'); ok('bad token: refused without any request', 'not valid' in pg.inner_text('#app') and not s.calls)
    pg = pay_page(Svc(), f'?t={"cd" * 32}'); ok('unknown token: not valid', 'not valid' in pg.inner_text('#app'))
    s = Svc(); pg = pay_page(s, cfg=False); ok('payment service not configured: honest message, no requests', 'not available yet' in pg.inner_text('#app') and not s.calls)
    ok('pay page: no horizontal scroll at 390px, no page errors', pg.evaluate('document.documentElement.scrollWidth<=innerWidth') and not pg.errs, pg.errs)

    # ======================= B. booking widget deposit step =======================
    CAT = {'business': {'slug': 'pay-co', 'name': 'Pay Co', 'timezone': 'America/New_York', 'enabled': True, 'horizon_days': 30, 'slot_minutes': 30, 'require_consent': True, 'privacy_url': 'https://good.example/privacy'},
           'services': [{'category': 'A', 'name': 'Trim', 'price': '$40', 'duration_min': 30}, {'category': 'A', 'name': 'Chat', 'price': '$0', 'duration_min': 30}], 'hours': []}
    def widget(dep, token, depfail=False):
        calls = []
        def handler(route):
            req = route.request; H = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
            if req.method == 'OPTIONS': return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
            fn = req.url.split('/rpc/')[1]; body = json.loads(req.post_data or '{}'); calls.append((fn, body))
            if fn == 'bk_public_catalog': return route.fulfill(headers=H, body=json.dumps(CAT))
            if fn == 'bk_deposit_info': return route.fulfill(status=404, headers=H, body='{}') if depfail else route.fulfill(headers=H, body=json.dumps(dep))
            if fn == 'bk_available_slots': return route.fulfill(headers=H, body=json.dumps(['09:00:00', '10:30:00']))
            if fn == 'bk_request_appointment': return route.fulfill(headers=H, body=json.dumps({'ref_code': 'ZZ99ZZ99', 'status': 'pending', 'service': body['p_service'], 'business': 'Pay Co', 'price': '$40', 'date': body['p_date'], 'time': body['p_time'], 'duration_min': 30}))
            if fn == 'bk_pay_token': return route.fulfill(headers=H, body=json.dumps(token))
            route.fulfill(status=404, headers=H, body='{}')
        pg = br.new_context(viewport={'width': 390, 'height': 900}).new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.route(SB + '/**', handler)
        pg.goto(BASE + '/book.html?b=pay-co'); pg.wait_for_selector('select[name=service] option:nth-child(2)', state='attached'); pg.calls = calls; return pg
    def book(pg, service):
        d = (datetime.date.today() + datetime.timedelta(days=3)).isoformat(); pg.select_option('select[name=service]', service); pg.fill('input[name=date]', d); pg.wait_for_selector('.slot span'); pg.locator('.slot span').nth(0).click()
        pg.fill('input[name=name]', 'Test Person'); pg.fill('input[name=phone]', '5551234567'); pg.fill('input[name=email]', 'Cust@Example.com'); pg.check('#bk-consent'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])'); pg.wait_for_timeout(400)
    pg = widget({'Trim': 2000}, TOK); labels = pg.eval_on_selector_all('select[name=service] option', 'o=>o.map(x=>x.textContent)')
    ok('widget: a deposit service says so in the list, others do not', any('Trim ($40, $20.00 deposit)' == l for l in labels) and any('Chat ($0)' == l for l in labels), labels)
    book(pg, 'Trim'); t = pg.inner_text('#result'); a = pg.locator('#result a.bk-pay')
    ok('widget: after booking it says a $20.00 deposit is required and offers a PayPal pay link', 'deposit of $20.00 is required' in t and a.count() == 1 and 'NOT confirmed' in t, t)
    ok('widget: pay link goes to SiteSpring\'s pay page with the private token only (no email, no name)', a.get_attribute('href') == f'{BASE}/book-pay.html?t={TOK}', a.get_attribute('href'))
    tk = [c for c in pg.calls if c[0] == 'bk_pay_token']; ok('widget: token asked with the reference and the email the customer typed', len(tk) == 1 and tk[0][1] == {'p_ref': 'ZZ99ZZ99', 'p_email': 'Cust@Example.com'}, tk)
    pg = widget({'Trim': 2000}, TOK); book(pg, 'Chat'); ok('widget: a service without deposit shows no deposit text and asks for no token', 'deposit' not in pg.inner_text('#result') and not [c for c in pg.calls if c[0] == 'bk_pay_token'])
    pg = widget({'Trim': 2000}, None); book(pg, 'Trim'); t = pg.inner_text('#result')
    ok('widget: if the token cannot be fetched it says so honestly and offers no link', 'could not open the payment page' in t and pg.locator('#result a.bk-pay').count() == 0, t)
    pg = widget({'Trim': 2000}, 'javascript:alert(1)'); book(pg, 'Trim'); ok('widget: a malformed token is never turned into a link', pg.locator('#result a.bk-pay').count() == 0 and pg.locator('a[href^="javascript"]').count() == 0)
    pg = widget({}, None, depfail=True); labels = pg.eval_on_selector_all('select[name=service] option', 'o=>o.map(x=>x.textContent)'); book(pg, 'Trim')
    ok('widget: database without payments (404): no deposit wording anywhere, booking works as before', not any('deposit' in l for l in labels) and 'deposit' not in pg.inner_text('#result') and 'ZZ99ZZ99' in pg.inner_text('#result'))
    ok('widget: no page errors', not pg.errs, pg.errs)

    # ======================= C. owner / Founder screen =======================
    def appt(id, ps, dep=2000, st='pending'):
        return dict(id=id, business_id='bizA', ref_code='R' + id.upper(), service_name='Cut', price_text='$30', duration_min=30, appt_date='2030-06-18', start_time='09:00:00', customer_name='Cust ' + id, customer_email=id + '@example.invalid', customer_phone='4075550100', notes=None, status=st, orig_date=None, orig_time=None, admin_note=None, status_changed_by=None, payment_status=ps, deposit_cents=dep if ps != 'none' else None)
    BA = dict(id='bizA', slug='pay-co', name='Pay Co', timezone='America/New_York', status='active', booking_enabled=True, capacity=2, slot_minutes=30, lead_minutes=60, horizon_days=60)
    PAYS = [dict(id='pay1', appointment_id='a1', status='completed', amount_cents=2000, refunded_cents=0, created_at='2030-01-01'),
            dict(id='pay4', appointment_id='a4', status='needs_review', amount_cents=2000, refunded_cents=0, created_at='2030-01-02'),
            dict(id='pay5', appointment_id='a5', status='partially_refunded', amount_cents=2000, refunded_cents=500, created_at='2030-01-02')]
    FIX = f"""window.__DB.bk_businesses={json.dumps([BA])};window.__DB.bk_members=[];window.__DB.bk_payments={json.dumps(PAYS)};
window.__DB.bk_appointments={json.dumps([appt('a1','paid'), appt('a2','awaiting'), appt('a3','none'), appt('a4','needs_review'), appt('a5','partially_refunded'), appt('a6','refunded')])};
window.__FETCH=[];window.__FETCHRES={{status:200,body:{{refunded_cents:2000,status:'refunded'}}}};const _f=window.fetch;window.fetch=function(u,o){{if(String(u).includes('/bk-payments/')){{window.__FETCH.push({{u:String(u),o:o}});return Promise.resolve(new Response(JSON.stringify(window.__FETCHRES.body),{{status:window.__FETCHRES.status,headers:{{'content-type':'application/json'}}}}))}}return _f.apply(this,arguments)}};
const _cc=window.supabase.createClient;window.supabase.createClient=function(){{const c=_cc.apply(this,arguments);c.auth.getSession=async()=>({{data:{{session:{{access_token:'jwt-xyz',user:{{}}}}}}}});const f=c.from;c.from=function(t){{const b=f.call(this,t);if(t==='bk_appointments'||t==='bk_businesses'||t==='bk_members'){{b.order=function(){{return b}}}}return b}};return c}};"""
    def admin(cfg=True, fix=FIX):
        pg = br.new_context(viewport={'width': 1280, 'height': 900}).new_page(); pg.errs = []; pg.prompts = ['']; pg.confirms = []
        pg.on('pageerror', lambda e: pg.errs.append(str(e)))
        pg.route(lambda u: ('cdn.jsdelivr.net' in u) or ('/vendor/supabase-js/' in u), lambda r: r.fulfill(body=STUB + fix, content_type='application/javascript'))
        if cfg: pg.route('**/pay-config.js', lambda r: r.fulfill(body=CFG_ON, content_type='application/javascript'))
        def dlg(d):
            if d.type == 'confirm': pg.confirms.append(d.message); d.accept()
            elif d.type == 'prompt': pg.confirms.append(d.message); d.accept(pg.prompts[0])
            else: d.accept()
        pg.on('dialog', dlg); pg.goto(BASE + '/admin.html'); pg.wait_for_selector('nav a[data-v=dashboard]'); pg.click('nav a[data-v=bookings]'); pg.wait_for_selector('#bk-root table')
        pg.click('button[data-bk=filter][data-s=all]'); pg.wait_for_timeout(150); return pg
    pg = admin(); tags = {pg.locator('#bk-root tr', has_text='Cust ' + i).locator('.paytag').inner_text() if pg.locator('#bk-root tr', has_text='Cust ' + i).locator('.paytag').count() else '' for i in ['a1']}
    def tag(i):
        l = pg.locator('#bk-root tr', has_text='Cust ' + i).locator('.paytag'); return l.inner_text() if l.count() else ''
    def refund_btn(i): return pg.locator('#bk-root tr', has_text='Cust ' + i).locator('button[data-bk=refund]').count()
    ok('screen: paid deposit shows "Deposit $20.00: paid"', tag('a1') == 'Deposit $20.00: paid', tag('a1'))
    ok('screen: awaiting, partly refunded, refunded, needs-review are each labelled', 'awaiting payment' in tag('a2') and 'partly refunded' in tag('a5') and tag('a6').endswith('refunded') and 'NEEDS REVIEW' in tag('a4'))
    ok('screen: a booking with no deposit shows nothing about payment', tag('a3') == '')
    ok('screen: Refund button only where money was taken (paid, partly refunded, needs review)', [refund_btn(i) for i in ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']] == [1, 0, 0, 1, 1, 0])
    pg.prompts[0] = '5.50'; pg.locator('#bk-root tr', has_text='Cust a1').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(400)
    f = pg.evaluate('window.__FETCH'); body = json.loads(f[0]['o']['body']) if f else {}
    ok('refund: partial amount sent as whole cents with the payment id and the signed-in token', len(f) == 1 and f[0]['u'] == API + '/refund' and body == {'paymentId': 'pay1', 'amountCents': 550} and f[0]['o']['headers']['Authorization'] == 'Bearer jwt-xyz', f)
    ok('refund: asked for the amount and confirmed before sending', any('Refund how many dollars' in c for c in pg.confirms) and any('Refund $5.50' in c for c in pg.confirms), pg.confirms)
    pg.prompts[0] = ''; pg.locator('#bk-root tr', has_text='Cust a5').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(400)
    body = json.loads(pg.evaluate('window.__FETCH')[-1]['o']['body']); ok('refund: empty amount refunds everything left ($15.00) and sends no amount (server decides)', body == {'paymentId': 'pay5'} and any('Refund $15.00' in c for c in pg.confirms), (body, pg.confirms))
    n = len(pg.evaluate('window.__FETCH'))
    for bad in ['abc', '-5', '1e3', '25', '0']:
        pg.prompts[0] = bad; pg.locator('#bk-root tr', has_text='Cust a1').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(200)
    ok('refund: invalid or too-large amounts are refused in the browser; nothing sent', len(pg.evaluate('window.__FETCH')) == n)
    pg.evaluate("window.__FETCHRES={status:403,body:{error:'FORBIDDEN'}}"); pg.prompts[0] = ''; pg.locator('#bk-root tr', has_text='Cust a1').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(400)
    ok('refund: a refusal from the server is shown plainly (no success message)', 'do not have access' in pg.inner_text('#toast') and 'Refunded' not in pg.inner_text('#toast'), pg.inner_text('#toast'))
    pg.evaluate("window.__FETCHRES={status:502,body:{error:'PAYPAL_ERROR'}}"); pg.locator('#bk-root tr', has_text='Cust a1').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(400)
    ok('refund: an unknown failure says nothing was changed and to check PayPal', 'Check PayPal' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    pg = admin(cfg=False); pg.locator('#bk-root tr', has_text='Cust a1').locator('button[data-bk=refund]').click(); pg.wait_for_timeout(300)
    ok('refund: payment service not configured -> says so, sends nothing', 'not set up' in pg.inner_text('#toast') and not pg.evaluate('window.__FETCH'), pg.inner_text('#toast'))
    ok('screen: no page errors', not pg.errs, pg.errs)
    br.close()
print(sum(res), '/', len(res)); sys.exit(0 if all(res) else 1)
