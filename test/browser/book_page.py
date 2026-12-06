# Per-business booking page (book.html?b=slug): real page + real widget in Chromium, public RPCs answered by a mock. Mobile checks at 390px.
import http.server, threading, functools, json, os, sys, datetime
from playwright.sync_api import sync_playwright
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a,**k): pass
h=functools.partial(Q,directory=ROOT)
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8774),h); threading.Thread(target=srv.serve_forever,daemon=True).start()
U='http://127.0.0.1:8774/book.html'; SB='https://jyzogizsoobgoipsuxkm.supabase.co'; res=[]
def ok(n,c,d=''):
    c=bool(c); res.append(c); print(('PASS ' if c else 'FAIL ')+n+(' '+str(d)[:300] if not c else ''))
CAT={
 'clinic-one':{'business':{'slug':'clinic-one','name':'Clinic <b>One</b>','timezone':'America/New_York','enabled':True,'horizon_days':30,'slot_minutes':30,'require_consent':True,'privacy_url':'javascript:alert(1)','terms_url':'https://clinic.example/terms'},'services':[{'category':'Visits','name':'Checkup','price':'$40','duration_min':30}],'hours':[]},
 'closed-co':{'business':{'slug':'closed-co','name':'Closed Co','timezone':'America/New_York','enabled':False,'horizon_days':30},'services':[],'hours':[]},
 'good-co':{'business':{'slug':'good-co','name':'Good Co','timezone':'America/New_York','enabled':True,'horizon_days':30,'slot_minutes':30,'require_consent':True,'privacy_url':'https://good.example/privacy'},'services':[{'category':'A','name':'Trim','price':'$20','duration_min':30}],'hours':[]}}
calls=[]
def handler(route):
    req=route.request; H={'access-control-allow-origin':'*','content-type':'application/json'}
    if req.method=='OPTIONS': return route.fulfill(status=204,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'})
    fn=req.url.split('/rpc/')[1]; body=json.loads(req.post_data or '{}'); calls.append((fn,body))
    if fn=='bk_public_catalog': return route.fulfill(headers=H,body=json.dumps(CAT.get(body['p_business'])))
    if fn=='bk_available_slots': return route.fulfill(headers=H,body=json.dumps(['09:00:00','10:30:00','14:00:00']))
    if fn=='bk_request_appointment': return route.fulfill(headers=H,body=json.dumps({'ref_code':'ZZ99ZZ99','status':'pending','service':body['p_service'],'price':'$40','date':body['p_date'],'time':body['p_time'],'duration_min':30}))
    route.fulfill(status=404,headers=H,body='{}')
with sync_playwright() as p:
    b=p.chromium.launch()
    def page(path,w=390):
        c=b.new_context(viewport={'width':w,'height':800},has_touch=True,is_mobile=(w<500)); pg=c.new_page(); pg.errs=[]; pg.reqs=[]
        pg.on('request',lambda r:pg.reqs.append(r.url)); pg.on('pageerror',lambda e:pg.errs.append(str(e)))
        pg.on('console',lambda x:pg.errs.append(x.text) if x.type=='error' and 'Failed to load resource' not in x.text else None)
        pg.route(SB+'/**',handler); pg.goto(U+path); pg.wait_for_timeout(700); return pg
    pg=page('?b=clinic-one')
    ok('page title and heading carry the business name as TEXT (markup not interpreted)',pg.inner_text('#bp-title')=='Clinic <b>One</b>' and pg.locator('#bp-title b').count()==0 and 'Clinic <b>One</b>' in pg.title())
    ok('the widget form is built for this business only',pg.locator('form[data-bk-business="clinic-one"]').count()==1 and pg.locator('select[name=service] option').count()==2)
    ok('catalog request is scoped to the slug',[c for c in calls if c[0]=='bk_public_catalog'][0][1]=={'p_business':'clinic-one'})
    ok('unsafe privacy link (javascript:) is neutralised, https terms link kept',pg.locator('a[href^="javascript"]').count()==0 and pg.locator('a[href="https://clinic.example/terms"]').count()==1)
    ok('no horizontal scroll at 390px',pg.evaluate('document.documentElement.scrollWidth<=window.innerWidth'))
    d=(datetime.date.today()+datetime.timedelta(days=3)).isoformat()
    pg.select_option('select[name=service]','Checkup'); pg.fill('input[name=date]',d); pg.wait_for_timeout(500)
    chips=pg.locator('.slot span'); n=chips.count()
    hs=[chips.nth(i).bounding_box()['height'] for i in range(n)]
    ok('time chips are at least 44px tall (touch targets)',n==3 and min(hs)>=44,hs)
    ok('submit button is full width and at least 44px tall on a phone',pg.evaluate("(()=>{const r=document.querySelector('#submit').getBoundingClientRect(),f=document.querySelector('form').getBoundingClientRect();return r.height>=44&&r.width>=f.width-2})()"))
    ok('inputs use 16px text (no iOS zoom on focus)',pg.evaluate("[...document.querySelectorAll('form input:not([type=checkbox]):not([type=radio]),form select,form textarea')].every(e=>parseFloat(getComputedStyle(e).fontSize)>=16)"))
    chips.nth(1).click(); pg.fill('input[name=name]','Test Person'); pg.fill('input[name=phone]','5551234567'); pg.fill('input[name=email]','t@example.com'); pg.check('#bk-consent'); pg.click('#submit'); pg.wait_for_timeout(500)
    t=pg.inner_text('#result'); sub=[c for c in calls if c[0]=='bk_request_appointment']
    ok('request goes to this business with consent, and says it is not confirmed yet',len(sub)==1 and sub[0][1]['p_business']=='clinic-one' and sub[0][1]['p_consent'] is True and 'NOT confirmed' in t and 'ZZ99ZZ99' in t,t)
    ok('only the page, its scripts and the Supabase project were contacted',all(u.startswith('http://127.0.0.1:8774/') or u.startswith(SB+'/rest/v1/rpc/') for u in pg.reqs) and not pg.errs,(pg.errs,[u for u in pg.reqs if not u.startswith('http')]))
    pg2=page('?b=good-co'); ok('a valid https privacy link is shown',pg2.locator('a[href="https://good.example/privacy"]').count()==1)
    pg3=page('?b=closed-co'); ok('booking switched off: clear message, no form',pg3.locator('form').count()==0 and 'not open right now' in pg3.inner_text('#bp-host'))
    pg4=page('?b=no-such-biz'); ok('unknown business: not found, no form',pg4.locator('form').count()==0 and 'not found' in pg4.inner_text('#bp-title').lower())
    pg5=page('?b=%3Cscript%3Ealert(1)%3C/script%3E'); ok('malformed slug: refused before any request',pg5.locator('form').count()==0 and not [c for c in calls if '<' in json.dumps(c[1])])
    pg6=page(''); ok('missing slug: friendly message',pg6.locator('form').count()==0 and 'missing' in pg6.inner_text('#bp-host').lower())
    pg7=page('?b=good-co',w=1280); ok('desktop layout is a centred column, no horizontal scroll',pg7.evaluate('document.documentElement.scrollWidth<=window.innerWidth')and pg7.locator('form').count()==1)
    b.close()
print(sum(res),'/',len(res)); sys.exit(0 if all(res) else 1)
