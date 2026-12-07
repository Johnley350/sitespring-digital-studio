#!/usr/bin/env python3
"""END-TO-END: the real booking widget in a real browser -> real public SQL functions on a SCRATCH PostgreSQL (via rpc_proxy.py).
Nothing is simulated except the HTTP gateway. Run through test/e2e/run.sh."""
import os, sys, json, re, subprocess, threading, functools, http.server, socketserver, datetime, time
from playwright.sync_api import sync_playwright
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); DB = os.environ.get('E2E_DB', 'bk_e2e')
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', 8791), functools.partial(Q, directory=REPO)); threading.Thread(target=srv.serve_forever, daemon=True).start()
res = []
def ok(n, c, x=''):
    c = bool(c); res.append(c); print(('PASS ' if c else 'FAIL ') + n + (' ' + str(x)[:300] if not c and x else ''))
def sql(q): return subprocess.run(['psql', '-X', '-q', '-At', '-d', DB, '-c', q], capture_output=True, text=True).stdout.strip()
CFG = "window.SITESPRING_SUPABASE_CONFIG={url:'http://127.0.0.1:8791',anonKey:'e2e-not-a-real-key'};"   # same origin as the page; /rest/v1/rpc/* is forwarded to the REST stand-in below
def fwd(r): resp = r.fetch(url=r.request.url.replace(':8791/', ':8790/')); r.fulfill(response=resp)
def nocsp(r):   # only the stand-in origin is not in the page CSP; every other rule is unchanged and tested elsewhere
    resp = r.fetch(); r.fulfill(response=resp, body=re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', '', resp.text()))
today = datetime.date.today()
def nxt(py_dow, mn=8):   # python weekday Mon=0
    d = today + datetime.timedelta(days=mn)
    while d.weekday() != py_dow: d += datetime.timedelta(days=1)
    return d.isoformat()
TUE, SUN = nxt(1), nxt(6)
with sync_playwright() as p:
    br = p.chromium.launch()
    def page(url, ip, vw=390):
        ctx = br.new_context(viewport={'width': vw, 'height': 900}, extra_http_headers={'x-test-ip': ip}); pg = ctx.new_page(); pg.errs = []
        pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.on('console', lambda m: pg.errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        pg.route('**/*.html', nocsp); pg.route('**/rest/v1/rpc/*', fwd)
        pg.route('**/supabase-config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
        pg.goto(url); pg.wait_for_selector('[name=service] option >> nth=1', state='attached', timeout=15000); return pg
    def pick(pg, svc, d):
        pg.select_option('[name=service]', svc); pg.fill('[name=date]', d); pg.dispatch_event('[name=date]', 'change')
        # final state only: slot radios, or the widget's note (its transient 'Checking availability...' does not count)
        pg.locator('#slots input, #slots-msg:not(:has-text("Checking"))').first.wait_for(state='attached', timeout=15000)
    def fill(pg, name, email, consent=True):
        pg.fill('[name=name]', name); pg.fill('[name=phone]', '(407) 555-0142'); pg.fill('[name=email]', email); pg.fill('[name=notes]', 'e2e note')
        if consent and pg.locator('[name=consent]').count(): pg.check('[name=consent]')
    SALON = 'http://127.0.0.1:8791/demo/salon/index.html'
    # ---- 1. salon demo page, real database ----
    pg = page(SALON, '10.0.0.1')
    pick(pg, "Women's cut & style", TUE)
    times = pg.eval_on_selector_all('#slots input', 'e=>e.map(x=>x.value)')
    ok('real availability from the database: Tue 9:00-19:00, 60-min service on a 30-min grid', times[0] == '09:00:00' and times[-1] == '18:00:00' and len(times) == 19, (times[:2], times[-2:], len(times)))
    pick(pg, "Women's cut & style", SUN); ok('closed day: database returns no times, widget says so', 'No open times' in pg.inner_text('#slots'))
    pick(pg, "Women's cut & style", TUE); pg.check('#slots input[value="10:00:00"]'); fill(pg, 'E2E Alice', 'alice@e2e.test', consent=False)
    pg.click('#submit'); pg.wait_for_timeout(500)
    ok('without ticking consent nothing is submitted', sql("select count(*) from bk_appointments where customer_email='alice@e2e.test'") == '0' and pg.inner_text('#e-consent') != '')
    pg.check('[name=consent]'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])', timeout=15000); t = pg.inner_text('#result'); ref = re.search(r'Reference:\s*(\w+)', t)
    ok('confirmation shows a reference issued by the database', ref and 'NOT confirmed' in t, t)
    row = sql(f"select status||'|'||service_name||'|'||appt_date||'|'||start_time||'|'||customer_name||'|'||(consent_at is not null)||'|'||consent_version from bk_appointments where ref_code='{ref.group(1) if ref else 'x'}'")
    ok('the appointment REALLY exists in the database: pending, right service/time/customer, consent recorded', row == f"pending|Women's cut & style|{TUE}|10:00:00|E2E Alice|true|1", row)
    ok('no browser errors on the booking page', not pg.errs, pg.errs)
    # ---- 2. double booking: capacity 2 at this salon ----
    pg2 = page(SALON, '10.0.0.2'); pick(pg2, "Women's cut & style", TUE); pg2.check('#slots input[value="10:00:00"]'); fill(pg2, 'E2E Bob', 'bob@e2e.test'); pg2.click('#submit'); pg2.wait_for_selector('#result:not([hidden])', timeout=15000)
    ok('second customer can take the last place at the same time (capacity 2)', 'NOT confirmed' in pg2.inner_text('#result'))
    pg3 = page(SALON, '10.0.0.3'); pick(pg3, "Women's cut & style", TUE)
    ok('slot is now gone from the list for everyone', pg3.locator('#slots input[value="10:00:00"]').count() == 0 and pg3.locator('#slots input[value="10:30:00"]').count() == 0 and pg3.locator('#slots input[value="09:30:00"]').count() == 0)
    r = pg3.evaluate("""async()=>{const r=await fetch('/rest/v1/rpc/bk_request_appointment',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({p_business:'lumen-lace',p_service:"Women's cut & style",p_date:'%s',p_time:'10:00:00',p_name:'Eve Late',p_email:'eve@e2e.test',p_phone:'4075550100',p_consent:true})});return [r.status,await r.json()]}""" % TUE)
    ok('forced third request for the full slot is refused by the database (SLOT_UNAVAILABLE)', r[0] == 400 and r[1]['message'] == 'SLOT_UNAVAILABLE', r)
    ok('exactly 2 appointments exist for that slot', sql(f"select count(*) from bk_appointments where appt_date='{TUE}' and start_time='10:00'") == '2')
    # ---- 3. visitor rate limit (6 per hour per visitor per business) ----
    pgr = page(SALON, '10.0.0.9'); outcomes = []
    for i in range(7):
        pick(pgr, 'Brow tint', TUE); time_val = f"{11 + i // 2}:{'00' if i % 2 == 0 else '30'}:00"; time_val = time_val.zfill(8)
        pgr.check(f'#slots input[value="{time_val}"]'); fill(pgr, f'E2E Rate {i}', f'rate{i}@e2e.test'); pgr.click('#submit'); pgr.wait_for_selector('#result:not([hidden])', timeout=15000)
        outcomes.append(pgr.inner_text('#result')); pgr.evaluate("document.querySelector('#result').hidden=true")
    ok('same visitor: 6 accepted, 7th refused with a friendly message', sum('NOT confirmed' in o for o in outcomes) == 6 and 'Too many requests' in outcomes[6], [o[:60] for o in outcomes])
    ok('only 6 rows stored for that visitor (7th left nothing behind)', sql("select count(*) from bk_appointments where customer_email like 'rate%@e2e.test'") == '6')
    ok('throttle stores a hash, never the IP address', sql("select count(*) from bk_throttle where bucket like '%10.0.0.9%'") == '0' and int(sql("select count(*) from bk_throttle where bucket like 'ip:%'")) >= 1)
    # ---- 4. drop-in widget on a different business, with notifications ----
    pg4 = page('http://127.0.0.1:8791/docs/booking/dropin-example.html', '10.0.1.1')
    svcs = pg4.eval_on_selector_all('[name=service] option[value]:not([value=""])', 'e=>e.map(x=>x.value)')
    ok('drop-in widget builds the form and lists ONLY this business\'s services', svcs == ['Check-up', 'Cleaning'], svcs)
    ok('consent box shows this business\'s privacy and terms links', pg4.get_attribute('.bk-consent a >> nth=0', 'href') == 'https://clinic.example/privacy' and pg4.get_attribute('.bk-consent a >> nth=1', 'href') == 'https://clinic.example/terms')
    pick(pg4, 'Cleaning', nxt(2, 9)); times4 = pg4.eval_on_selector_all('#slots input', 'e=>e.map(x=>x.value)')
    ok('clinic hours (Mon-Fri 08:00-12:00, 45-min service, 15-min grid) come from the database', times4[0] == '08:00:00' and times4[-1] == '11:15:00', (times4[:2], times4[-2:]))
    pg4.check('#slots input[value="09:00:00"]'); fill(pg4, 'E2E Carol', 'carol@e2e.test'); pg4.click('#submit'); pg4.wait_for_selector('#result:not([hidden])', timeout=15000)
    ok('real-client confirmation has no demo wording and says pending', 'pending' in pg4.inner_text('#result').lower() and 'demo' not in pg4.inner_text('#result').lower(), pg4.inner_text('#result'))
    ok('stored under the clinic, not the salon', sql("select b.slug from bk_appointments a join bk_businesses b on b.id=a.business_id where customer_email='carol@e2e.test'") == 'e2e-clinic')
    ok('notification emails queued: customer + clinic owner, with the right addresses', sql("select string_agg(kind||'>'||to_email, ',' order by kind) from bk_outbox o join bk_appointments a on a.id=o.appointment_id where a.customer_email='carol@e2e.test'") == 'customer_received>carol@e2e.test,owner_new_request>desk@clinic.example')
    ok('NOTHING was sent: queue rows are unsent (the database never sends mail)', sql("select count(*) from bk_outbox where sent_at is not null") == '0')
    ok('salon demo (notifications off) queued no email', sql("select count(*) from bk_outbox o join bk_businesses b on b.id=o.business_id where b.slug='lumen-lace'") == '0')
    r = pg4.evaluate("""async()=>{const r=await fetch('/rest/v1/rpc/bk_request_appointment',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({p_business:'e2e-clinic',p_service:"Balayage",p_date:'%s',p_time:'09:00:00',p_name:'Mallory',p_email:'m@e2e.test',p_phone:'4075550100',p_consent:true})});return [r.status,(await r.json()).message]}""" % nxt(2, 9))
    ok("cross-business: clinic cannot book the salon's service (INVALID_SERVICE)", r == [400, 'INVALID_SERVICE'], r)
    # ---- 5. honeypot and paused business ----
    pg5 = page('http://127.0.0.1:8791/docs/booking/dropin-example.html', '10.0.1.2'); pick(pg5, 'Check-up', nxt(2, 10)); pg5.check('#slots input >> nth=0'); fill(pg5, 'Bot Test', 'bot@e2e.test')
    pg5.evaluate("document.querySelector('[name=website]').value='http://spam.example'"); pg5.click('#submit'); pg5.wait_for_selector('#result:not([hidden])')
    ok('bot (honeypot filled) is told nothing was submitted and no row is created', 'Nothing was submitted' in pg5.inner_text('#result') and sql("select count(*) from bk_appointments where customer_email='bot@e2e.test'") == '0')
    sql("update bk_businesses set booking_enabled=false where slug='e2e-clinic'")
    pg6 = br.new_context(extra_http_headers={'x-test-ip': '10.0.1.3'}).new_page(); pg6.route('**/*.html', nocsp); pg6.route('**/rest/v1/rpc/*', fwd); pg6.route('**/supabase-config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript')); pg6.goto('http://127.0.0.1:8791/docs/booking/dropin-example.html'); pg6.wait_for_timeout(2500)
    ok('owner switched booking OFF: widget shows unavailable and submit is disabled', pg6.is_disabled('#submit') and 'not available' in pg6.inner_text('#slots'))
    sql("update bk_businesses set booking_enabled=true, status='paused' where slug='e2e-clinic'"); pg6.reload(); pg6.wait_for_timeout(2500)
    ok('Founder paused the business: same result, nothing can be submitted', pg6.is_disabled('#submit'))
    sql("update bk_businesses set status='active' where slug='e2e-clinic'")
    br.close()
print(sum(res), '/', len(res)); sys.exit(0 if all(res) else 1)
