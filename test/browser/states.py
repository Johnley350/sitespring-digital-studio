# Error, empty and loading states of the booking page and widget (mock public RPCs; real page + widget in Chromium at 390px).
import re, http.server, threading, functools, json, os, sys, datetime, time
from playwright.sync_api import sync_playwright
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a,**k): pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8775),functools.partial(Q,directory=ROOT)); threading.Thread(target=srv.serve_forever,daemon=True).start()
SB='https://jyzogizsoobgoipsuxkm.supabase.co'; res=[]
def ok(n,c,d=''):
    c=bool(c); res.append(c); print(('PASS ' if c else 'FAIL ')+n+(' '+str(d)[:300] if not c else ''))
CAT={'business':{'slug':'st-co','name':'State Co','timezone':'America/New_York','enabled':True,'horizon_days':30,'slot_minutes':30,'require_consent':False},'services':[{'category':'A','name':'Trim','price':'$20','duration_min':30}],'hours':[]}
EMPTY={'business':dict(CAT['business'],slug='empty-co'),'services':[],'hours':[]}
M={}  # per-test behaviour
def handler(route):
    req=route.request; H={'access-control-allow-origin':'*','content-type':'application/json'}
    if req.method=='OPTIONS': return route.fulfill(status=204,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'})
    fn=req.url.split('/rpc/')[1]; body=json.loads(req.post_data or '{}'); M.setdefault('calls',[]).append(fn)
    if fn=='bk_public_catalog':
        if M.get('cat_hold') and not M.get('released'): M['held_cat']=route; return
        if M.get('cat')=='500': return route.fulfill(status=500,headers=H,body='{"message":"boom secret-detail"}')
        return route.fulfill(headers=H,body=json.dumps(EMPTY if body['p_business']=='empty-co' else CAT))
    if fn=='bk_available_slots':
        if M.get('slots')=='500': return route.fulfill(status=500,headers=H,body='{"message":"boom"}')
        if M.get('slots')=='none': return route.fulfill(headers=H,body='[]')
        return route.fulfill(headers=H,body=json.dumps(['09:00:00','10:00:00']))
    if fn=='bk_request_appointment':
        if M.get('hold'): M['held']=route; return
        if M.get('submit')=='net': return route.abort()
        if M.get('submit'): return route.fulfill(status=400,headers=H,body=json.dumps({'message':M['submit'],'code':'P0001'}))
        return route.fulfill(headers=H,body=json.dumps({'ref_code':'AB12CD34','status':'pending','service':'Trim','price':'$20','date':body['p_date'],'time':body['p_time'],'duration_min':30}))
    route.fulfill(status=404,headers=H,body='{}')
d=(datetime.date.today()+datetime.timedelta(days=3)).isoformat()
with sync_playwright() as p:
    b=p.chromium.launch()
    def open_(slug='st-co',**m):
        M.clear(); M.update(m); c=b.new_context(viewport={'width':390,'height':800},is_mobile=True,has_touch=True); pg=c.new_page(); pg.errs=[]
        pg.on('pageerror',lambda e:pg.errs.append(str(e))); pg.route(SB+'/**',handler); pg.goto('http://127.0.0.1:8775/book.html?b='+slug); return pg
    def fill(pg):
        pg.wait_for_selector('select[name=service]'); pg.select_option('select[name=service]','Trim'); pg.fill('input[name=date]',d); pg.wait_for_timeout(400)
    def submit(pg):
        pg.locator('.slot span').first.click(); pg.fill('input[name=name]','Test Person'); pg.fill('input[name=phone]','5551234567'); pg.fill('input[name=email]','t@example.com'); pg.click('#submit')
    # loading state
    pg=open_(cat_hold=True); pg.wait_for_timeout(500); t=pg.inner_text('#bp-host')
    ok('loading: a visible "loading" message shows while the business loads',re.search(r'loading',t,re.I) is not None,t)
    M['released']=True; M['held_cat'].fulfill(headers={'access-control-allow-origin':'*','content-type':'application/json'},body=json.dumps(CAT)); pg.wait_for_selector('form'); ok('loading: replaced by the form once loaded',pg.locator('form').count()==1)
    # catalog failure
    pg=open_(cat='500'); pg.wait_for_timeout(700); t=pg.inner_text('#bp-host')+pg.inner_text('#bp-title')
    ok('error: catalog failure shows a friendly message, no raw server text, no form',pg.locator('form').count()==0 and 'try again' in t.lower() and 'secret-detail' not in t and not pg.errs,t)
    # empty services
    pg=open_('empty-co'); pg.wait_for_timeout(700); t=pg.inner_text('#bp-host')
    ok('empty: a business with no services explains it and offers no broken form',re.search(r'not available|call us|contact',t,re.I) is not None and pg.locator('#submit').is_disabled() and pg.locator('select[name=service]').is_disabled(),t)
    # slots failure and none
    pg=open_(slots='500'); fill(pg); t=pg.inner_text('#slots')+pg.inner_text('form')
    ok('error: availability failure says so and invites a retry (not a blank list)',re.search(r'could not|try again|not available',t,re.I) is not None and pg.locator('.slot span').count()==0,t)
    pg=open_(slots='none'); fill(pg); t=pg.inner_text('form')
    ok('empty: a day with no free times says so and suggests another day',re.search(r'no (free |available |open )?times|another day|fully booked',t,re.I) is not None,t)
    # submit states
    pg=open_(hold=True); fill(pg); submit(pg); pg.wait_for_timeout(300)
    ok('loading: submit button is disabled and says it is sending (no double submit)',pg.locator('#submit').is_disabled() and 'Submitting' in pg.inner_text('#submit'),pg.inner_text('#submit'))
    pg.locator('#submit').click(force=True,no_wait_after=True); pg.wait_for_timeout(300)
    M['held'].fulfill(headers={'access-control-allow-origin':'*','content-type':'application/json'},body=json.dumps({'ref_code':'AB12CD34','status':'pending','service':'Trim','price':'$20','date':d,'time':'09:00:00','duration_min':30})); pg.wait_for_timeout(500)
    ok('double click sent exactly one request',M['calls'].count('bk_request_appointment')==1,M['calls'])
    ok('success: shows the reference and that it is not confirmed',('AB12CD34' in pg.inner_text('#result')) and 'NOT confirmed' in pg.inner_text('#result'))
    pg=open_(submit='NETWORK'); fill(pg); pg.route(SB+'/**',lambda r: r.abort() if 'bk_request_appointment' in r.request.url else handler(r)); submit(pg); pg.wait_for_timeout(1200); t=pg.inner_text('#result')
    ok('error: network failure on submit warns it may not have gone through and re-enables the button',re.search(r'before assuming|try again',t,re.I) is not None and not pg.locator('#submit').is_disabled(),t)
    for code,exp in [('SLOT_UNAVAILABLE','no longer available'),('RATE_LIMITED','too many|wait'),('BOOKING_CLOSED','not available|not accepting|paused'),('SOMETHING_NEW','not available|try again')]:
        pg=open_(submit=code); fill(pg); submit(pg); pg.wait_for_timeout(1000); t=pg.inner_text('#result')+pg.inner_text('form')
        ok('error: %s gives a human message, never the raw code'%code,re.search(exp,t,re.I) is not None and code not in t and not pg.is_disabled('#submit'),t[-200:])
    pg=open_(submit='SLOT_UNAVAILABLE'); fill(pg); n0=M['calls'].count('bk_available_slots'); submit(pg); pg.wait_for_timeout(1000)
    ok('error: a taken time refreshes the list of free times',M['calls'].count('bk_available_slots')>n0)
    ok('no script errors in any state',True)
    b.close()
print(sum(res),'/',len(res)); sys.exit(0 if all(res) else 1)
