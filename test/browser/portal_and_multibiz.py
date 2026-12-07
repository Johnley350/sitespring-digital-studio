import threading,http.server,socketserver,functools,json,re
import sys
from playwright.sync_api import sync_playwright
import os; REPO=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
socketserver.TCPServer.allow_reuse_address=True
srv=socketserver.TCPServer(('127.0.0.1',8774),functools.partial(Q,directory=REPO));threading.Thread(target=srv.serve_forever,daemon=True).start()
STUB=open(os.path.join(os.path.dirname(__file__),'stub.js')).read();res=[]
def ok(n,c,x=''):c=bool(c);res.append(c);print(('PASS ' if c else 'FAIL ')+n+(' '+str(x)[:300] if not c and x else ''))
def fx(biz,members,appts):
    return f"""window.__DB.bk_businesses={json.dumps(biz)};window.__DB.bk_members={json.dumps(members)};window.__DB.bk_appointments={json.dumps(appts)};
window.__FAIL=null;const _cc=window.supabase.createClient;window.supabase.createClient=function(){{const c=_cc.apply(this,arguments),orig=c.rpc;c.auth.getUser=async()=>({{data:{{user:{{id:'me-id',email:'me@example.invalid',app_metadata:{{role:'admin'}}}}}}}});
 c.rpc=function(n,a){{if(!n.startsWith('bk_'))return orig.apply(this,arguments);window.__LOG.push({{rpc:n,args:a}});
  if(n==='bk_available_slots')return Promise.resolve({{data:['09:00:00','13:00:00'],error:null}});
  const x=window.__DB.bk_appointments.find(r=>r.id===a.p_id);if(!x)return Promise.resolve({{data:null,error:{{message:'NOT_FOUND'}}}});
  if(n==='bk_admin_set_status'){{x.status=a.p_status;return Promise.resolve({{data:{{id:x.id}},error:null}})}}
  if(n==='bk_admin_reschedule'){{x.status='rescheduled';return Promise.resolve({{data:{{id:x.id}},error:null}})}}}};
 const f=c.from;c.from=function(t){{const b=f.call(this,t);if(t==='bk_appointments'||t==='bk_businesses'||t==='bk_members'){{const o=b.order;b.order=function(){{return b}}}}return b}};return c}};"""
def A(id,b,name,st='pending',d='2030-06-18',t='09:00:00',who=None):
    return dict(id=id,business_id=b,ref_code='R'+id.upper(),service_name='Svc '+name,price_text='$10',duration_min=30,appt_date=d,start_time=t,customer_name=name,customer_email=name.lower().replace(' ','')+'@example.invalid',customer_phone='4075550100',notes=None,status=st,orig_date=None,orig_time=None,admin_note=None,status_changed_by=(None if st=='pending' else (who or 'someone-else')))
BA=dict(id='bizA',slug='lumen-lace',name='Lumen & Lace Salon (demo)',timezone='America/New_York',status='active',booking_enabled=True,capacity=2,slot_minutes=30,lead_minutes=60,horizon_days=60)
BB=dict(id='bizB',slug='bella-barbers',name='Bella Barbers (test)',timezone='America/Chicago',status='active',booking_enabled=True,capacity=1,slot_minutes=30,lead_minutes=60,horizon_days=30)
APP=[A('a1','bizA','Ann A'),A('a2','bizA','Amy A','approved',who='me-id'),A('a3','bizA','Al A','approved'),A('b1','bizB','Bob B'),A('b2','bizB','Bea B')]
with sync_playwright() as p:
    br=p.chromium.launch()
    def new(url,fix,w=1280,nosession=False,ready='nav a[data-v=dashboard]'):
        pg=br.new_context(viewport={'width':w,'height':900}).new_page();pg.errs=[];pg.confirms=[]
        pg.on('pageerror',lambda e:pg.errs.append(str(e)));pg.on('console',lambda m:pg.errs.append(m.text) if m.type=='error' and 'Failed to load resource' not in m.text else None)
        extra="""const _c2=window.supabase.createClient;window.supabase.createClient=function(){const c=_c2.apply(this,arguments);c.auth.getSession=async()=>({data:{session:null}});c.auth.signInWithPassword=async a=>{window.__LOGIN=a;return a.password==='good-pass'?{error:null}:{error:{message:'Invalid login credentials'}}};return c};""" if nosession else ''
        pg.route(lambda u:('cdn.jsdelivr.net' in u) or ('/vendor/supabase-js/' in u),lambda r:r.fulfill(body=STUB+fix+extra,content_type='application/javascript'))
        pg.on('dialog',lambda d:(pg.confirms.append(d.message),d.accept()))
        pg.goto(url);pg.wait_for_selector(ready);return pg
    log=lambda pg:pg.evaluate('window.__LOG')
    rows=lambda pg:pg.locator('#bk-root table tr').count()-1
    # ---------- Founder admin, two businesses ----------
    pg=new('http://127.0.0.1:8774/admin.html',fx([BA,BB],[],APP));pg.click('nav a[data-v=bookings]');pg.wait_for_selector('#bk-root table')
    ok('founder: business selector lists both businesses',pg.eval_on_selector_all('[data-bk=biz] option','o=>o.map(x=>x.textContent)')==['All businesses (2)','Lumen & Lace Salon (demo)','Bella Barbers (test)'])
    ok('founder: business column shown, pending rows from both businesses',rows(pg)==3 and 'Bella Barbers' in pg.inner_text('#bk-root table') and 'Lumen & Lace' in pg.inner_text('#bk-root table'),pg.inner_text('#bk-root'))
    pg.select_option('[data-bk=biz]','bizB');ok('founder: selecting Business B shows only B customers',rows(pg)==2 and 'Bob B' in pg.inner_text('#bk-root table') and 'Ann A' not in pg.inner_text('#bk-root table'))
    ok('founder: business panel shows state/capacity/role',re.search(r'online booking is\s*ON',pg.inner_text('#bk-root')) and 'your role: founder' in pg.inner_text('#bk-root'),pg.inner_text('#bk-root')[:400])
    pg.locator('button[data-bk=res][data-id=b1]').click();pg.wait_for_selector('#dlg[open] input[name=d]');pg.fill('#dlg input[name=d]','2030-07-02');pg.dispatch_event('#dlg input[name=d]','change');pg.wait_for_function("document.querySelectorAll('#dlg select option').length>1")
    sl=[l for l in log(pg) if l.get('rpc')=='bk_available_slots'][-1]['args'];ok('reschedule B booking asks B availability (p_business=bella-barbers, excludes itself)',sl=={'p_business':'bella-barbers','p_date':'2030-07-02','p_service':'Svc Bob B','p_exclude':'b1'},sl)
    pg.evaluate("document.querySelector('#dlg').close()")
    pg.locator('button[data-bk=set][data-id=b2][data-s=approved]').click();pg.wait_for_timeout(300)
    ok('approve uses appointment id only (server derives the business)',[l['args'] for l in log(pg) if l.get('rpc')=='bk_admin_set_status'][-1]=={'p_id':'b2','p_status':'approved','p_note':None})
    pg.locator('button[data-bk=toggle]').click();pg.wait_for_timeout(300)
    up=[l for l in log(pg) if l.get('table')=='bk_businesses' and l.get('op')=='update'];ok('toggle booking OFF updates only business B',up and up[-1]['payload']=={'booking_enabled':False} and up[-1]['filters']==[['id','bizB']],up)
    pg.click('nav a[data-v=dashboard]');pg.wait_for_timeout(200);ok('dashboard KPI counts pending across ALL businesses (A:1 + B:1 left)',re.search(r'Booking requests pending \(all businesses\)\s*2',pg.inner_text('#main')),pg.inner_text('#main')[-400:])
    ok('no direct writes to bk_appointments',not [l for l in log(pg) if l.get('table')=='bk_appointments' and l.get('op') in ('insert','update','delete','upsert')])
    ok('founder admin: no page errors',not pg.errs,pg.errs)
    # ---------- Portal: owner of A only ----------
    PU='http://127.0.0.1:8774/portal.html'
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner')],[a for a in APP if a['business_id']=='bizA']),ready='#bk-root table')
    t=pg.inner_text('#bk-root')
    ok('portal owner: sees only own business bookings, no business selector or column',rows(pg)==1 and 'Ann A' in t and 'Bob B' not in t and pg.locator('[data-bk=biz]').count()==0 and 'Bella' not in t and '<th>business</th>' not in pg.content(),t)
    pg.click('button[data-bk=filter][data-s=approved]');ta=pg.inner_text('#bk-root table')
    ok('AUDIT shown: own change says "you", another account\'s says "another account"',ta.count('changed by you')==1 and ta.count('changed by another account')==1,ta)
    pg.click('button[data-bk=filter][data-s=pending]')
    ok('AUDIT: pending (customer) requests show no "changed by"','changed by' not in pg.inner_text('#bk-root table'))
    ok('portal owner: role shown and booking toggle available','your role: owner' in t and pg.locator('button[data-bk=toggle]').count()==1,t[:300])
    pg.locator('button[data-bk=res][data-id=a1]').click();pg.wait_for_selector('dialog[open] input[name=d]');pg.fill('dialog input[name=d]','2030-07-02');pg.dispatch_event('dialog input[name=d]','change');pg.wait_for_function("document.querySelectorAll('dialog select option').length>1")
    ok('portal reschedule uses own business slug',[l for l in log(pg) if l.get('rpc')=='bk_available_slots'][-1]['args']['p_business']=='lumen-lace')
    ok('portal: sign-out button visible, no page errors / CSP violations',pg.is_visible('#out') and not pg.errs,pg.errs)
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='staff')],[a for a in APP if a['business_id']=='bizA']),ready='#bk-root table')
    ok('portal staff: can manage bookings but has NO booking on/off control',pg.locator('button[data-bk=set]').count()>0 and pg.locator('button[data-bk=toggle]').count()==0 and 'your role: staff' in pg.inner_text('#bk-root'))
    # login flow
    # ---------- ROLE REGRESSION: an owner can read every member row of the business, the role must still be the owner's own ----------
    TEAM_O=[dict(business_id='bizA',user_id='me-id',role='owner'),dict(business_id='bizA',user_id='s1',role='staff'),dict(business_id='bizA',user_id='s2',role='staff')]
    TEAM_S=[dict(business_id='bizA',user_id='o9',role='owner'),dict(business_id='bizA',user_id='me-id',role='staff')]
    AP_A=[a for a in APP if a['business_id']=='bizA']
    pg=new(PU,fx([BA],TEAM_O,AP_A),ready='#bk-root table');t=pg.inner_text('#bk-root')
    ok('ROLE owner (staff rows listed AFTER owner row): shows owner, not staff','your role: owner' in t and 'your role: staff' not in t,t[:300])
    ok('ROLE owner: keeps owner-only booking on/off control',pg.locator('button[data-bk=toggle]').count()==1)
    pg=new(PU,fx([BA],list(reversed(TEAM_O)),AP_A),ready='#bk-root table')
    ok('ROLE owner (rows in the opposite order): still owner',"your role: owner" in pg.inner_text('#bk-root'))
    pg=new(PU,fx([BA],TEAM_S,AP_A),ready='#bk-root table');t=pg.inner_text('#bk-root')
    ok('ROLE staff (another account is owner): shows staff, NOT owner','your role: staff' in t and 'your role: owner' not in t,t[:300])
    ok('ROLE staff: no owner-only booking on/off control',pg.locator('button[data-bk=toggle]').count()==0)
    pg.click('button[data-p=manage]');pg.wait_for_selector('#bkm-root .note')
    mt=pg.inner_text('#bkm-root')
    ok('ROLE staff: Manage business is refused (owners only), no editing controls','Only owners' in mt and pg.locator('#bkm-root [data-m=tab]').count()==0 and pg.locator('#bkm-root [data-m=svc-add], #bkm-root form[data-m=invite]').count()==0,repr(mt)[:300])
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='someone-else',role='owner')],AP_A),ready='#bk-root table')
    ok('ROLE not a member of the business: no role claimed, no owner controls','your role: owner' not in pg.inner_text('#bk-root') and pg.locator('button[data-bk=toggle]').count()==0,pg.inner_text('#bk-root')[:200])
    pg=new(PU,fx([BA],[dict(business_id='bizA',role='owner')],AP_A),ready='#bk-root table')
    ok('ROLE rows without a user id never grant a role (least privilege)',pg.locator('button[data-bk=toggle]').count()==0)
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner')],[a for a in APP if a['business_id']=='bizA']),nosession=True,ready='#em')
    ok('portal signed out: only sign-in form, no booking data',pg.locator('#bk-root').count()==0 and 'Ann A' not in pg.inner_text('body') and not pg.is_visible('#out'))
    pg.fill('#em','owner@lumen.test');pg.fill('#pw','wrong');pg.click('button[type=submit]');pg.wait_for_selector('.err')
    ok('portal wrong password: generic message, still no data','Sign-in failed' in pg.inner_text('.err') and pg.locator('#bk-root').count()==0,pg.inner_text('body'))
    pg.fill('#em','owner@lumen.test');pg.fill('#pw','good-pass');pg.click('button[type=submit]');pg.wait_for_selector('#bk-root table')
    ok('portal correct login: shows own bookings',rows(pg)==1 and 'Ann A' in pg.inner_text('#bk-root'))
    # edge states
    pg=new(PU,fx([],[],[]),ready='#bk-root .note');ok('portal: account with no business membership gets a clear message and no data','not a member of any business' in pg.inner_text('#bk-root'),pg.inner_text('#bk-root'))
    pg=new(PU,"window.__DB.bk_businesses=undefined;delete window.__DB.bk_businesses;delete window.__DB.bk_appointments;",ready='#bk-root .note');ok('portal: database not set up yet -> honest message, no crash','not available' in pg.inner_text('#bk-root') and not pg.errs,pg.inner_text('#bk-root'))
    XSS=[A('x1','bizA','<img src=x onerror=window.__x=1>')]
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner')],XSS),ready='#bk-root table');ok('portal XSS: hostile customer name rendered as text',pg.evaluate('window.__x===undefined') and pg.locator('#bk-root img').count()==0)
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner')],[a for a in APP if a['business_id']=='bizA']),w=390,ready='#bk-root table');ok('portal 390px: no horizontal overflow',pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
    ok('390px: every table cell carries its column name (cards on a phone are unreadable without it)',pg.evaluate("(()=>{const c=[...document.querySelectorAll('.wrap tr:not(.hd) td:not([colspan])')];return c.length>0&&c.every(td=>td.dataset.label!==undefined)&&c.filter(td=>td.dataset.label==='').length<=c.length/3})()"))
    br.close()
print(sum(res),'/',len(res))
sys.exit(0 if all(res) else 1)
