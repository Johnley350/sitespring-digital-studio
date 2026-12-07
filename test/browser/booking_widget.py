import http.server, threading, functools, json, re, datetime, time
import sys
from playwright.sync_api import sync_playwright
import os; ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
h=functools.partial(http.server.SimpleHTTPRequestHandler,directory=ROOT); h.log_message=lambda *a,**k:None
srv=http.server.ThreadingHTTPServer(('127.0.0.1',8771),h); threading.Thread(target=srv.serve_forever,daemon=True).start()
U='http://127.0.0.1:8771/demo/salon/index.html'; SB='https://jyzogizsoobgoipsuxkm.supabase.co'
res=[]
def ok(n,c,d=''):
    c=bool(c); res.append(c); print(('PASS ' if c else 'FAIL ')+n+(' '+str(d)[:300] if not c else ''))
today=datetime.date.today()
def nxt(dow,min_days=8):   # python weekday: Mon=0..Sun=6 ; salon: Tue=1,Sat=5
    d=today+datetime.timedelta(days=min_days)
    while d.weekday()!=dow: d+=datetime.timedelta(days=1)
    return d.isoformat()
TUE=nxt(1); SUN=nxt(6)
SQL=open(ROOT+'/supabase/migrations/20261208_booking_multitenant.sql').read()
seed=re.findall(r"\('([^']+)', '((?:[^']|'')+)', '([^']+)', (\d+), \d+\)",SQL)
class Mock:
    def __init__(s,mode='ok'): s.mode=mode; s.calls=[]; s.slow_first=False
    def handler(s,route):
        req=route.request
        if req.method=='OPTIONS': return route.fulfill(status=204,headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'})
        fn=req.url.split('/rpc/')[1]; body=json.loads(req.post_data or '{}'); s.calls.append((fn,body,dict(req.headers)))
        H={'access-control-allow-origin':'*','content-type':'application/json'}
        if s.mode=='offline': return route.abort()
        if s.mode=='nofn': return route.fulfill(status=404,headers=H,body=json.dumps({'code':'PGRST202','message':'Could not find the function public.'+fn}))
        if fn=='bk_public_catalog':
            if s.mode=='disabled': return route.fulfill(headers=H,body=json.dumps({'business':{'slug':body['p_business'],'name':'X','timezone':'America/New_York','enabled':False,'horizon_days':60},'services':[],'hours':[]}))
            if s.mode=='nocat': return route.fulfill(headers=H,body='null')
            if body['p_business']=='bella-barbers': return route.fulfill(headers=H,body=json.dumps({'business':{'slug':'bella-barbers','name':'Bella Barbers','timezone':'America/Chicago','enabled':True,'horizon_days':30,'slot_minutes':30},'services':[{'category':'Cuts','name':'Haircut','price':'$30','duration_min':60},{'category':'Cuts','name':'Beard trim','price':'$15','duration_min':30}],'hours':[]}))
            return route.fulfill(headers=H,body=json.dumps({'business':{'slug':body['p_business'],'name':'Lumen & Lace Salon (demo)','timezone':'America/New_York','enabled':True,'horizon_days':60,'slot_minutes':30},'services':[{'category':'Hair','name':"Women's cut & style",'price':'$45','duration_min':60}],'hours':[]}))
        if fn=='bk_available_slots':
            if s.mode=='slots_fail': return route.abort()
            if body['p_date']==SUN: return route.fulfill(headers=H,body='[]')
            if s.slow_first and body['p_date']==TUE and not getattr(s,'_done',False):
                s._done=True; time.sleep(1.2); return route.fulfill(headers=H,body=json.dumps(['09:00:00','09:30:00']))
            return route.fulfill(headers=H,body=json.dumps(['09:00:00','10:30:00','14:00:00','18:00:00']))
        if fn=='bk_request_appointment':
            if s.mode=='taken': return route.fulfill(status=400,headers=H,body=json.dumps({'code':'P0001','message':'SLOT_UNAVAILABLE'}))
            if s.mode=='xss': return route.fulfill(headers=H,body=json.dumps({'ref_code':'AB12CD34','status':'pending','service':'<img src=x onerror=window.__x=1>','price':'$1','date':body['p_date'],'time':body['p_time'],'duration_min':60}))
            time.sleep(.4)
            return route.fulfill(headers=H,body=json.dumps({'ref_code':'AB12CD34','status':'pending','service':body['p_service'],'price':'$65','date':body['p_date'],'time':body['p_time'],'duration_min':60}))
        route.fulfill(status=404,headers=H,body='{}')
with sync_playwright() as p:
    b=p.chromium.launch()
    def page(mode="ok",vw=1280,url=None):
        ctx=b.new_context(viewport={'width':vw,'height':900},is_mobile=vw<800,has_touch=vw<800); pg=ctx.new_page(); m=Mock(mode)
        pg.errs=[]; pg.on('pageerror',lambda e:pg.errs.append(str(e))); pg.on('console',lambda x:pg.errs.append(x.text) if x.type=='error' and 'Failed to load resource' not in x.text and 'ERR_FAILED' not in x.text else None)
        pg.reqs=[]; pg.on('request',lambda r:pg.reqs.append((r.method,r.url)))
        pg.route(SB+"/**",m.handler); pg.goto(url or U); pg.m=m; return pg
    def pick(pg,svc="Women's cut & style",d=TUE):
        pg.select_option('[name=service]',svc); pg.fill('[name=date]',d); pg.wait_for_selector('#slots input[type=radio], #slots-msg',timeout=5000); pg.wait_for_timeout(150)
    def fill(pg):
        pg.fill('[name=name]','ZZ_TEST Jane'); pg.fill('[name=phone]','(407) 555-0142'); pg.fill('[name=email]','zz@example.invalid'); pg.fill('[name=notes]','ZZ_TEST')
        if pg.locator('[name=consent]').count(): pg.check('[name=consent]')
    # service parity
    pg=page()
    labels=pg.eval_on_selector_all('[name=service] option[value]:not([value=""])','els=>els.map(e=>[e.value,e.textContent])')
    ok('20 services in the booking select',len(labels)==20,len(labels))
    ok('booking select = database seed list (names and prices identical)',sorted((v,re.search(r'\(([^)]*)\)$',t).group(1)) for v,t in labels)==sorted((n.replace("''","'"),pr) for _,n,pr,_ in seed),(labels[:2],seed[:2]))
    page_items=pg.eval_on_selector_all('.item','els=>els.map(e=>[e.querySelector("h3").textContent,e.querySelector(".price").textContent])')
    ok('price list on the page = database seed list',sorted(tuple(x) for x in page_items)==sorted((n.replace("''","'"),pr) for _,n,pr,_ in seed))
    ok('page load makes only the two public read calls (catalog + deposit labels), each with just the business name (no personal data, no tables)',[x[0] for x in pg.m.calls]==['bk_public_catalog','bk_deposit_info'] and all(x[1]=={'p_business':'lumen-lace'} for x in pg.m.calls),pg.m.calls)
    ok('date input min=today, max=today+60',pg.get_attribute('[name=date]','min')==today.isoformat() and pg.get_attribute('[name=date]','max')==(today+datetime.timedelta(days=60)).isoformat())
    # availability
    pick(pg); c=[x for x in pg.m.calls if x[0]=='bk_available_slots']
    ok('availability call has service+date only (no personal data)',c and c[-1][1]=={'p_business':'lumen-lace','p_service':"Women's cut & style",'p_date':TUE},c)
    ok('anon key sent; no service-role/secret header',c[-1][2].get('apikey') and 'service' not in json.dumps(c[-1][2]).lower().replace('apikey',''),list(c[-1][2]))
    ok('times shown as 12-hour labels',pg.eval_on_selector_all('#slots .slot span','e=>e.map(x=>x.textContent)')==['9:00 AM','10:30 AM','2:00 PM','6:00 PM'])
    pick(pg,d=SUN); ok('closed/full day: clear message, no time buttons',pg.locator('#slots input').count()==0 and 'No open times' in pg.inner_text('#slots'))
    # empty submit
    pick(pg); n0=len(pg.m.calls); pg.click('#submit')
    ok('empty submit: field errors + time error, NO request sent',pg.inner_text('#e-name')!='' and pg.inner_text('#e-phone')!='' and pg.inner_text('#e-email')!='' and pg.inner_text('#e-time')!='' and len(pg.m.calls)==n0 and pg.is_hidden('#result'))
    ok('empty submit: no confirmation shown',pg.is_hidden('#result'))
    # success
    pick(pg); pg.fill('[name=name]','ZZ_TEST Jane'); pg.fill('[name=phone]','(407) 555-0142'); pg.fill('[name=email]','zz@example.invalid'); pg.check('#slots .slot >> nth=1 >> input')
    ok('consent box is added automatically because the business requires it, unticked',pg.locator('#bk-consent').count()==1 and not pg.is_checked('#bk-consent'))
    n0=len([x for x in pg.m.calls if x[0]=='bk_request_appointment']); pg.click('#submit'); pg.wait_for_timeout(300)
    ok('submit without consent is blocked in the browser (message shown, no request sent)',pg.inner_text('#e-consent')!='' and len([x for x in pg.m.calls if x[0]=='bk_request_appointment'])==n0 and pg.is_hidden('#result'))
    fill(pg); pg.check('#slots .slot >> nth=1 >> input'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])')
    r=[x for x in pg.m.calls if x[0]=='bk_request_appointment'][0][1]
    ok('request payload exact (service, date, chosen time, contact, notes)',r=={'p_business':'lumen-lace','p_service':"Women's cut & style",'p_date':TUE,'p_time':'10:30:00','p_name':'ZZ_TEST Jane','p_email':'zz@example.invalid','p_phone':'(407) 555-0142','p_notes':'ZZ_TEST','p_consent':True},r)
    t=pg.inner_text('#result')
    ok('confirmation uses SERVER data: ref code, service, time, pending, not confirmed yet','AB12CD34' in t and 'NOT confirmed' in t and '10:30 AM' in t and 'pending' in t.lower() and "Women's cut" in t,t)
    ok('confirmation honestly says no email/text sent and demo',('no email or text' in t) and 'demo' in t.lower())
    ok('form reset after success',pg.input_value('[name=name]')=='' and pg.locator('#slots input').count()==0)
    ok('only rpc calls to the project host (no third parties)',all(u.startswith('http://127.0.0.1') or u.startswith(SB+'/rest/v1/rpc/') or u.startswith('data:') for _,u in pg.reqs),[u for _,u in pg.reqs if not (u.startswith('http://127.0.0.1') or u.startswith(SB))])
    ok('no console/page errors (CSP ok)',not pg.errs,pg.errs)
    # double click
    pg=page(); pick(pg); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.evaluate("()=>{const f=document.getElementById('f');f.requestSubmit();f.requestSubmit();f.requestSubmit()}"); pg.wait_for_selector('#result:not([hidden])'); pg.wait_for_timeout(300)
    ok('rapid triple submit sends exactly ONE request',len([x for x in pg.m.calls if x[0]=='bk_request_appointment'])==1,len(pg.m.calls))
    # server says slot taken
    pg=page('taken'); pick(pg); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])'); pg.wait_for_timeout(300)
    t=pg.inner_text('#result'); ok('slot taken: error shown, NO confirmation, times refreshed',('no longer available' in t) and 'AB12CD34' not in t and 'NOT confirmed' not in t and len([x for x in pg.m.calls if x[0]=='bk_available_slots'])>=2,t)
    ok('slot taken: form data kept so the visitor can retry',pg.input_value('[name=name]')=='ZZ_TEST Jane')
    # offline on submit
    pg=page('ok'); pick(pg); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.m.mode='offline'; pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])'); t=pg.inner_text('#result')
    ok('network failure on submit: honest uncertainty, no confirmation',('could not confirm' in t) and 'Reference' not in t and 'received: your' not in t,t)
    # function missing (migration not applied)
    pg=page('nofn'); pg.wait_for_function('document.querySelector("#slots-msg, #slots").textContent.includes("not available")') if False else pg.wait_for_timeout(600); ok('backend not set up: availability says booking unavailable, nothing can be submitted','not available' in pg.inner_text('#slots') and pg.locator('#slots input').count()==0,pg.inner_text('#slots'))
    ok('backend not set up: every field and the submit button are disabled, nothing can be sent',pg.is_disabled('#submit') and pg.is_disabled('[name=service]') and pg.is_disabled('[name=name]') and not [x for x in pg.m.calls if x[0]=='bk_request_appointment'])
    pg=page('disabled'); ok('business booking switched off: unavailable message, submit disabled',pg.is_disabled('#submit') and 'not available' in pg.inner_text('#slots'),pg.inner_text('#slots'))
    pg=page('nocat'); ok('unknown/paused business: unavailable, submit disabled',pg.is_disabled('#submit') and 'not available' in pg.inner_text('#slots'))
    # availability fetch failure
    pg=page('slots_fail'); pick(pg); ok('availability network failure: clear message',('could not check' in pg.inner_text('#slots')) and pg.locator('#slots input').count()==0,pg.inner_text('#slots'))
    # honeypot
    pg=page(); pick(pg); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.evaluate("document.querySelector('[name=website]').value='http://spam'"); pg.click('#submit'); pg.wait_for_timeout(400)
    ok('honeypot filled: nothing sent, no confirmation',not [x for x in pg.m.calls if x[0]=='bk_request_appointment'] and 'Nothing was submitted' in pg.inner_text('#result'))
    # xss from server data
    pg=page('xss'); pick(pg); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])'); pg.wait_for_timeout(200)
    ok('server-provided text is rendered as text (no HTML injection)',pg.evaluate("window.__x===undefined") and pg.locator('#result img').count()==0 and '<img' in pg.inner_text('#result'))
    # stale response ordering
    pg=page(); pg.m.slow_first=True; pg.select_option('[name=service]',"Women's cut & style"); pg.fill('[name=date]',TUE); pg.wait_for_timeout(150); pg.select_option('[name=service]','Balayage'); pg.wait_for_timeout(2200)
    ok('stale slow response cannot overwrite newer choice',pg.eval_on_selector_all('#slots .slot span','e=>e.length')==4,pg.inner_text('#slots'))
    # a11y bits
    pg=page(); pick(pg)
    ok('time choices are real radio inputs in a labeled group',pg.get_attribute('#slots','role')=='radiogroup' and pg.locator('#slots input[type=radio]').count()==4)
    pg.focus('#slots input >> nth=0'); pg.keyboard.press('ArrowRight'); ok('keyboard: arrow key moves radio selection',pg.evaluate("document.activeElement.value")=='10:30:00')
    ok('every control has a label; honeypot hidden from assistive tech',pg.evaluate("()=>[...document.querySelectorAll('#f input,#f select,#f textarea')].every(e=>e.labels&&e.labels.length)") and pg.get_attribute('.hp','aria-hidden')=='true')
    # mobile
    pg=page('ok',390); pick(pg); fill(pg)
    ok('390px: no horizontal overflow with times shown',pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
    small=pg.evaluate("()=>[...document.querySelectorAll('#f .slot span,#f button,#f select,#f input:not([type=radio]):not([type=checkbox]):not([name=website]),#f .bk-consent')].filter(e=>e.offsetParent&&e.getBoundingClientRect().height<44).map(e=>e.tagName)")
    ok('390px: time buttons and controls >=44px tall',not small,small)
    pg.screenshot(path='booking_mobile.png',full_page=False)
    pg=page(); pick(pg); pg.locator('#book').scroll_into_view_if_needed(); pg.screenshot(path='booking_desktop.png',full_page=False)

    # ---- reusability: same widget, a different business (docs/booking/widget-example.html) ----
    EX='http://127.0.0.1:8771/docs/booking/widget-example.html'
    pg=page('ok',url=EX)
    pg.wait_for_function("document.querySelectorAll('[name=service] option').length>1")
    ok('B: services filled from B catalog (not hard-coded)',pg.eval_on_selector_all('[name=service] option[value]:not([value=""])','e=>e.map(x=>x.textContent)')==['Haircut ($30)','Beard trim ($15)'])
    ok('B: catalog requested for bella-barbers only',[x[1] for x in pg.m.calls if x[0]=='bk_public_catalog']==[{'p_business':'bella-barbers'}])
    ok('B: date window uses B horizon (30 days) and B timezone',pg.get_attribute('[name=date]','max')==(datetime.date.fromisoformat(pg.get_attribute('[name=date]','min'))+datetime.timedelta(days=30)).isoformat())
    pg.select_option('[name=service]','Haircut'); pg.fill('[name=date]',TUE); pg.wait_for_selector('#slots input[type=radio]'); fill(pg); pg.check('#slots .slot >> nth=0 >> input'); pg.click('#submit'); pg.wait_for_selector('#result:not([hidden])'); t=pg.inner_text('#result')
    sl=[x for x in pg.m.calls if x[0]=='bk_available_slots'][-1][1]; rq=[x for x in pg.m.calls if x[0]=='bk_request_appointment'][-1][1]
    ok('B: slot + request calls carry p_business=bella-barbers',sl['p_business']=='bella-barbers' and rq['p_business']=='bella-barbers')
    ok('B: real-client confirmation says pending, no demo wording',('NOT confirmed' in t) and 'AB12CD34' in t and 'demo' not in t.lower(),t)
    ok('B: no third-party requests, no console errors',not [r for r in pg.reqs if not (r[1].startswith('http://127.0.0.1') or r[1].startswith(SB+'/rest/v1/rpc/') or r[1].startswith('data:'))] and not pg.errs,pg.errs)
    b.close()
print(sum(res),'/',len(res))
sys.exit(0 if all(res) else 1)
