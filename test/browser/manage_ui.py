#!/usr/bin/env python3
import sys
"""Owner portal + Founder 'Businesses' management UI, against the in-memory supabase-js stub. This tests the SCREENS (what they send and show).
Database rules are tested separately in test/sql/phase2.sql and test/e2e/."""
import threading,http.server,socketserver,functools,json,re,os
from playwright.sync_api import sync_playwright
REPO=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
socketserver.TCPServer.allow_reuse_address=True
srv=socketserver.TCPServer(('127.0.0.1',8775),functools.partial(Q,directory=REPO));threading.Thread(target=srv.serve_forever,daemon=True).start()
STUB=open(os.path.join(os.path.dirname(__file__),'stub.js')).read();res=[]
def ok(n,c,x=''):c=bool(c);res.append(c);print(('PASS ' if c else 'FAIL ')+n+(' '+str(x)[:300] if not c and x else ''))
BA=dict(id='bizA',slug='lumen-lace',name='Lumen & Lace Salon (demo)',timezone='America/New_York',status='active',booking_enabled=True,capacity=2,slot_minutes=30,lead_minutes=60,horizon_days=60,max_pending_per_email=3,max_pending_total=100,max_requests_per_hour=60,max_requests_per_ip_hour=6,require_consent=True,privacy_url=None,terms_url=None,notice_version='1',notifications_enabled=False,notify_email=None)
SV=[dict(id='s1',business_id='bizA',category='Hair',name="Women's cut",price_text='$65',duration_min=60,sort_order=1,is_active=True),dict(id='s2',business_id='bizA',category='Color',name='<img src=x onerror=window.__x=1>',price_text='$85',duration_min=90,sort_order=2,is_active=True)]
HR=[dict(business_id='bizA',dow=d,open_time='09:00:00',close_time='19:00:00') for d in (2,3,4,5)]+[dict(business_id='bizA',dow=6,open_time='08:00:00',close_time='16:00:00')]
def fx(biz,members,role='owner',extra=''):
    return f"""window.__DB.bk_businesses={json.dumps(biz)};window.__DB.bk_members={json.dumps(members)};window.__DB.bk_appointments=[];window.__DB.bk_services={json.dumps(SV)};window.__DB.bk_hours={json.dumps(HR)};
window.__DB.bk_invites=[{{id:'iv1',business_id:'bizA',role:'staff',label:'Old invite',created_at:'2030-01-01',expires_at:'2030-02-01',used_at:null}}];
window.__DB.bk_audit_log=[{{id:1,business_id:'bizA',actor:'me-id',action:'service.updated',entity:'services',detail:{{price_text:{{from:'$60',to:'$65'}}}},created_at:'2030-01-02T10:00:00Z'}},{{id:2,business_id:'bizA',actor:null,action:'appointment.requested',entity:'appointments',detail:{{ref:'AB12'}},created_at:'2030-01-02T11:00:00Z'}}];
window.__DB.bk_outbox=[{{id:'o1',business_id:'bizA',kind:'customer_received',to_email:'x@example.invalid',subject:'We got it',created_at:'2030-01-02T11:00:00Z',sent_at:null,last_error:null,attempts:0}}];
const _cc=window.supabase.createClient;window.supabase.createClient=function(){{const c=_cc.apply(this,arguments);c.auth.getUser=async()=>({{data:{{user:{{id:'me-id',email:'me@example.invalid',app_metadata:{{role:'{role}'}}}}}}}});
 c.rpc=function(n,a){{window.__LOG.push({{rpc:n,args:a}});
  if(n==='bk_create_invite')return Promise.resolve({{data:{{code:'AAAAA-BBBBB-CCCCC-DDDDD',role:a.p_role,expires_at:'2030-03-01T00:00:00Z'}},error:null}});
  if(n==='bk_admin_overview')return Promise.resolve({{data:[{{id:'bizA',slug:'lumen-lace',name:'Lumen & Lace Salon (demo)',status:'active',booking_enabled:true,owners:1,staff:2,services:5,open_days:5,pending:3,upcoming:4,last_request_at:'2030-01-02T11:00:00Z',setup_gaps:[]}},{{id:'bizB',slug:'bella-barbers',name:'Bella <b>Barbers</b>',status:'paused',booking_enabled:true,owners:0,staff:0,services:0,open_days:0,pending:0,upcoming:0,last_request_at:null,setup_gaps:['no owner yet','no services']}}],error:null}});
  if(n==='bk_list_members')return Promise.resolve({{data:[{{user_id:'me-id',email:'founder@example.invalid',role:'owner'}},{{user_id:'u2',email:'staff@example.invalid',role:'staff'}}],error:null}});
  if(n==='bk_claim_invite')return Promise.resolve({{data:a.p_code==='GOOD'?{{ok:true,business:'Lumen',role:'staff'}}:{{ok:false,error:'INVALID_INVITE'}},error:null}});
  if(n==='bk_erase_customer')return Promise.resolve({{data:{{erased:2,skipped_open:1}},error:null}});
  if(n==='bk_anonymize_old')return Promise.resolve({{data:{{erased:5,skipped_open:0}},error:null}});
  if(n==='bk_admin_create_business')return Promise.resolve(a.p_slug==='taken'?{{data:null,error:{{message:'SLUG_TAKEN'}}}}:{{data:{{business_id:'bizN',slug:a.p_slug,owner_invite:'11111-22222-33333-44444',invite_expires_at:'2030-03-01'}},error:null}});
  return Promise.resolve({{data:{{ok:1}},error:null}})}};{extra}return c}};"""
with sync_playwright() as p:
    br=p.chromium.launch()
    def new(url,fix,w=1280,ready='#bk-root table, #bk-root .note'):
        pg=br.new_context(viewport={'width':w,'height':900}).new_page();pg.errs=[];pg.confirms=[]
        pg.on('pageerror',lambda e:pg.errs.append(str(e)));pg.on('console',lambda m:pg.errs.append(m.text) if m.type=='error' and 'Failed to load resource' not in m.text else None)
        pg.route(lambda u:('cdn.jsdelivr.net' in u) or ('/vendor/supabase-js/' in u),lambda r:r.fulfill(body=STUB+fix,content_type='application/javascript'))
        pg.on('dialog',lambda d:(pg.confirms.append(d.message),d.accept()))
        pg.goto(url);pg.wait_for_selector(ready);return pg
    log=lambda pg:pg.evaluate('window.__LOG')
    last=lambda pg,**k:[l for l in log(pg) if all(l.get(a)==b for a,b in k.items())]
    PU='http://127.0.0.1:8775/portal.html'
    def manage(pg):
        pg.click('button[data-p=manage]');pg.wait_for_selector('#bkm-root .card button[data-m=tab]');return pg
    # ---------- owner portal ----------
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)]))
    ok('portal: three sections (Bookings, Manage business, Account security); manage hidden until chosen',pg.locator('button[data-p]').count()==3 and pg.is_hidden('#bkm-root'))
    manage(pg);t=pg.inner_text('#bkm-root')
    ok('manage: owner of ONE business gets no business picker and no Founder button',pg.locator('[data-m=biz]').count()==0 and pg.locator('[data-m=new]').count()==0)
    ok('services tab lists services; hostile name is shown as text, not executed',pg.locator('tr[data-sid]').count()==2 and not pg.evaluate('window.__x') and pg.locator('#bkm-root img').count()==0)
    # add service: validation then success
    pg.click('button[data-m=svc-add]');pg.wait_for_timeout(150)
    ok('add service with empty fields: refused in the browser, nothing sent',not last(pg,table='bk_services',op='insert'))
    tr=pg.locator('tr[data-new]');tr.locator('[name=category]').fill('Nails');tr.locator('[name=name]').fill('Gel manicure');tr.locator('[name=price_text]').fill('$45');tr.locator('[name=duration_min]').fill('45');pg.click('button[data-m=svc-add]');pg.wait_for_timeout(250)
    ins=last(pg,table='bk_services',op='insert')
    ok('add service: sent for THIS business only, with typed values',ins and ins[-1]['payload']['business_id']=='bizA' and ins[-1]['payload']['name']=='Gel manicure' and ins[-1]['payload']['duration_min']==45 and ins[-1]['payload']['price_text']=='$45',ins)
    ok('new service appears in the list',pg.locator('tr[data-sid]').count()==3)
    pg.locator('tr[data-sid=s1] [name=price_text]').fill('$70');pg.locator('tr[data-sid=s1] button[data-m=svc-save]').click();pg.wait_for_timeout(250)
    up=last(pg,table='bk_services',op='update')
    ok('price edit: update is limited to that service AND this business',up and up[-1]['payload']['price_text']=='$70' and ['id','s1'] in up[-1]['filters'] and ['business_id','bizA'] in up[-1]['filters'],up)
    pg.locator('tr[data-sid=s1] [name=duration_min]').fill('5');pg.locator('tr[data-sid=s1] button[data-m=svc-save]').click();pg.wait_for_timeout(200)
    ok('duration below 15 minutes refused in the browser',len(last(pg,table='bk_services',op='update'))==1)
    pg.evaluate("window.__ERR={'bk_services.delete':'23503'}");pg.locator('tr[data-sid=s2] button[data-m=svc-del]').click();pg.wait_for_timeout(250)
    ok('delete a service that has bookings: asks to confirm, then explains (turn it off instead)','Delete' in pg.confirms[-1] and 'turn it off' in pg.inner_text('#toast').lower(),pg.inner_text('#toast'))
    pg.evaluate("window.__ERR=null");pg.locator('tr[data-sid=s2] button[data-m=svc-del]').click();pg.wait_for_timeout(250)
    dl=last(pg,table='bk_services',op='delete');ok('delete is limited to that service and this business',dl and ['id','s2'] in dl[-1]['filters'] and ['business_id','bizA'] in dl[-1]['filters'],dl)
    # hours
    pg.click('button[data-m=tab][data-t=hours]');pg.wait_for_selector('form[data-m=hours-save]')
    ok('hours tab shows the saved hours (Tue-Fri 09:00-19:00, Sat 08:00-16:00, Sun/Mon closed)',pg.input_value('[name=o2]')=='09:00' and pg.input_value('[name=c6]')=='16:00' and not pg.is_checked('[name=open0]') and not pg.is_checked('[name=open1]'))
    pg.fill('[name=c3]','08:00');pg.click('form[data-m=hours-save] button');pg.wait_for_timeout(200)
    ok('closing before opening is refused, nothing saved',not last(pg,table='bk_hours',op='upsert') and 'closing must be after' in pg.inner_text('#toast'))
    pg.fill('[name=c3]','20:00');pg.uncheck('[name=open5]');pg.check('[name=open1]');pg.click('form[data-m=hours-save] button');pg.wait_for_timeout(300)
    us=last(pg,table='bk_hours',op='upsert');dh=last(pg,table='bk_hours',op='delete')
    ok('hours saved: every row carries this business; Friday closed, Monday opened',us and all(r['business_id']=='bizA' for r in us[-1]['payload']) and {r['dow'] for r in us[-1]['payload']}=={1,2,3,4,6} and dh and ['business_id','bizA'] in dh[-1]['filters'],(us,dh))
    # team
    pg.click('button[data-m=tab][data-t=team]');pg.wait_for_selector('form[data-m=invite]')
    ok('team: owner can only invite STAFF (no owner option, no add-by-email)',pg.locator('form[data-m=invite] select').count()==0 and pg.locator('form[data-m=addm]').count()==0)
    pg.fill('form[data-m=invite] [name=label]','Front desk');pg.click('form[data-m=invite] button');pg.wait_for_selector('#m-code')
    ok('invitation: server called with this business and role staff; code shown once',last(pg,rpc='bk_create_invite')[-1]['args']=={'p_business':'bizA','p_role':'staff','p_label':'Front desk'} and 'AAAAA-BBBBB-CCCCC-DDDDD' in pg.inner_text('#m-code'))
    pg.click('button[data-m=tab][data-t=settings]');pg.wait_for_selector('form[data-m=settings]');pg.click('button[data-m=tab][data-t=team]');pg.wait_for_selector('form[data-m=invite]')
    ok('code is gone after leaving the tab (cannot be shown again)',pg.locator('#m-code').count()==0)
    pg.locator('button[data-m=revoke]').click();pg.wait_for_timeout(250);ok('revoke deletes that invitation',last(pg,table='bk_invites',op='delete') and ['id','iv1'] in last(pg,table='bk_invites',op='delete')[-1]['filters'])
    # settings
    pg.click('button[data-m=tab][data-t=settings]');pg.wait_for_selector('form[data-m=settings]')
    ok('settings: warns that consent is required but no privacy link is set',"no privacy notice link" in pg.inner_text('#m-body'))
    ok('settings: owner cannot see Founder-only status control; web name is read-only',pg.locator('[name=status]').count()==0 and pg.locator('input[disabled]').count()>=2)
    pg.fill('[name=privacy_url]','http://insecure.example');pg.click('form[data-m=settings] button');pg.wait_for_timeout(200)
    ok('non-https privacy link refused in the browser',not last(pg,table='bk_businesses',op='update') and 'https://' in pg.inner_text('#toast'))
    pg.fill('[name=privacy_url]','https://salon.example/privacy');pg.fill('[name=capacity]','3');pg.fill('[name=notice_version]','2');pg.click('form[data-m=settings] button');pg.wait_for_timeout(300)
    bu=last(pg,table='bk_businesses',op='update')
    ok('settings saved: only this business, no slug/status/id sent',bu and bu[-1]['filters']==[['id','bizA']] and bu[-1]['payload']['capacity']==3 and bu[-1]['payload']['privacy_url']=='https://salon.example/privacy' and bu[-1]['payload']['notice_version']=='2' and not ({'slug','status','id'}&set(bu[-1]['payload'])),bu)
    pg.check('[name=notifications_enabled]');pg.fill('[name=notify_email]','');n0=len(pg.confirms);pg.click('form[data-m=settings] button');pg.wait_for_timeout(300)
    ok('switching notifications on without your own email asks first',len(pg.confirms)>n0 and 'notification email' in pg.confirms[-1])
    ok('settings explain emails are only QUEUED until an email service is connected','only QUEUED' in pg.inner_text('#m-body'))
    # activity
    pg.click('button[data-m=tab][data-t=activity]');pg.wait_for_selector('#m-body table');ta=pg.inner_text('#m-body')
    ok('activity: your change says You; customer requests say Customer / system; price change shown from/to','You' in ta and 'Customer / system' in ta and '$60' in ta and '$65' in ta,ta)
    ok('activity: email queue shows waiting status and address','waiting' in ta and 'x@example.invalid' in ta)
    # privacy
    pg.click('button[data-m=tab][data-t=privacy]');pg.wait_for_selector('form[data-m=erase]');pg.fill('form[data-m=erase] [name=email]','gone@example.invalid');pg.click('form[data-m=erase] button');pg.wait_for_timeout(300)
    ok('erase customer: confirms, calls the server for this business, reports counts',last(pg,rpc='bk_erase_customer')[-1]['args']=={'p_business':'bizA','p_email':'gone@example.invalid'} and 'cannot be undone' in pg.confirms[-1] and 'Erased 2' in pg.inner_text('#toast') and '1 open' in pg.inner_text('#toast'),pg.inner_text('#toast'))
    pg.fill('form[data-m=anon] [name=days]','10');n=len(last(pg,rpc='bk_anonymize_old'));pg.click('form[data-m=anon] button');pg.wait_for_timeout(200)
    ok('erase old data: under 30 days refused in the browser',len(last(pg,rpc='bk_anonymize_old'))==n)
    pg.fill('form[data-m=anon] [name=days]','400');pg.click('form[data-m=anon] button');pg.wait_for_timeout(300);ok('erase old data: 400 days sent',last(pg,rpc='bk_anonymize_old')[-1]['args']=={'p_business':'bizA','p_days':400})
    # embed
    pg.click('button[data-m=tab][data-t=embed]');pg.wait_for_selector('#m-snip');sn=pg.inner_text('#m-snip')
    ok('embed snippet uses this business\'s web name and the three SiteSpring files','data-bk-widget="lumen-lace"' in sn and 'booking-widget.css' in sn and 'supabase-config.js' in sn and 'booking-widget.js' in sn,sn)
    pg.fill('#m-base','https://cdn.example/sitespring/');pg.dispatch_event('#m-base','change');ok('embed address can be changed',pg.inner_text('#m-snip').count('https://cdn.example/sitespring/')==3)
    # claim code
    ok('portal: invitation-code box present',pg.locator('form[data-m=claim]').count()==1)
    pg.fill('form[data-m=claim] [name=code]','BAD');pg.click('form[data-m=claim] button');pg.wait_for_timeout(300);ok('wrong code: generic message',"not valid" in pg.inner_text('#toast'))
    ok('owner portal: no page errors',not pg.errs,pg.errs)
    # ---------- staff-only ----------
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='staff',label=None)]));manage(pg) if False else None
    pg.click('button[data-p=manage]');pg.wait_for_selector('#bkm-root .note');ts=pg.inner_text('#bkm-root')
    ok('staff: told only owners can change things; no editing tabs or forms',('Only owners can change' in ts) and pg.locator('button[data-m=tab]').count()==0 and pg.locator('button[data-m=svc-add]').count()==0,ts)
    # ROLE regression: a staff (or owner) account must not get into the Founder dashboard, even if it types the address
    AU0='http://127.0.0.1:8775/admin.html'
    for who in ('staff','owner'):
        pg=new(AU0,fx([BA],[dict(business_id='bizA',user_id='me-id',role=who,label=None)],role='authenticated'),ready='body')
        pg.wait_for_timeout(600);bt=pg.inner_text('body')
        ok('ROLE '+who+' account on the Founder page: refused, nothing loaded','not an authorized admin' in bt and pg.locator('nav a[data-v=businesses]').count()==0 and pg.locator('#bkm-root').count()==0 and not [l for l in pg.evaluate('window.__LOG') if l.get('rpc')=='bk_admin_overview'],bt[:200])
    # ---------- Founder ----------
    AU='http://127.0.0.1:8775/admin.html'
    BB=dict(BA,id='bizB',slug='bella-barbers',name='Bella Barbers (test)')
    pg=new(AU,fx([BA,BB],[dict(business_id='bizB',user_id='u2',role='staff',label=None),dict(business_id='bizB',user_id='u3',role='owner',label=None)],role='admin'),ready='nav a[data-v=dashboard]');pg.click('nav a[data-v=businesses]');pg.wait_for_selector('#bkm-root button[data-m=open]')
    ov=pg.inner_text('#bkm-root')
    ok('founder overview: lists both businesses with counts, status and setup gaps',pg.locator('button[data-m=open]').count()==2 and '2 businesses' in ov and '3 requests waiting' in ov and '4 upcoming' in ov and '1 need setup attention' in ov and 'no owner yet, no services' in ov and 'paused' in ov and 'never' in ov,ov)
    ok('founder overview: business names are shown as text, not markup',pg.locator('#bkm-root b:text-is("Barbers")').count()==0 and 'Bella <b>Barbers</b>' in ov)
    ok('founder overview: built from the one overview function',[c for c in pg.evaluate('window.__LOG') if c.get('rpc')=='bk_admin_overview'][-1:]!=[])
    pg.locator('button[data-m=open][data-id=bizB]').click();pg.wait_for_selector('#bkm-root .card button[data-m=tab]')
    ok('founder: Manage opens that business; back button returns to the overview',pg.locator('button[data-m=ov]').count()==1)
    ok('founder: picker lists every business; "+ New business" present',pg.locator('[data-m=biz] option').count()==2 and pg.locator('button[data-m=new]').count()==1)
    pg.click('button[data-m=tab][data-t=settings]');pg.wait_for_selector('[name=status]');ok('founder: sees the status (pause) control',pg.locator('[name=status]').count()==1)
    pg.select_option('[name=status]','paused');pg.click('form[data-m=settings] button');pg.wait_for_timeout(300);bu=last(pg,table='bk_businesses',op='update');ok('founder pauses a business',bu and bu[-1]['payload']['status']=='paused' and bu[-1]['filters']==[['id','bizB']],bu)   # picker starts on the first business alphabetically (Bella)
    pg.click('button[data-m=tab][data-t=team]');pg.wait_for_selector('form[data-m=addm]');ok('founder team: emails shown, owner invitations and add-by-email available',pg.locator('form[data-m=invite] select option').count()==2 and 'staff@example.invalid' in pg.inner_text('#m-body'))
    pg.locator('button[data-m=rm][data-u=u2]').click();pg.wait_for_timeout(250);ok('founder removes a member through the founder-only function',last(pg,rpc='bk_remove_member')[-1]['args']=={'p_business':'bizB','p_user':'u2'})
    pg.click('button[data-m=new]');pg.wait_for_selector('#bkm-f')
    pg.fill('#bkm-f [name=name]','Zed Studio');pg.fill('#bkm-f [name=slug]','zed-studio');pg.fill('#bkm-f [name=svc]','Hair | Cut | $30 | 30\nHair | Bad line');pg.click('#bkm-f button:not([type=button])');pg.wait_for_timeout(250)
    ok('onboarding: malformed service line refused in the browser, nothing sent',not last(pg,rpc='bk_admin_create_business') and 'Service line 2' in pg.inner_text('#toast'),pg.inner_text('#toast'))
    pg.fill('#bkm-f [name=svc]','Hair | Cut | $30 | 30\nColor | Balayage | $200+ | 180');pg.click('#bkm-f button:not([type=button])');pg.wait_for_selector('#bkm-out code')
    cb=last(pg,rpc='bk_admin_create_business')[-1]['args']
    ok('onboarding: one server call with parsed services; hours left to server default',cb['p_slug']=='zed-studio' and cb['p_services']==[{'category':'Hair','name':'Cut','price':'$30','duration_min':30},{'category':'Color','name':'Balayage','price':'$200+','duration_min':180}] and cb['p_hours'] is None,cb)
    ok('onboarding: owner invitation code shown once, nothing is emailed','11111-22222-33333-44444' in pg.inner_text('#bkm-out') and 'No email was sent' in pg.inner_text('#bkm-out'))
    ok('founder: no page errors',not pg.errs,pg.errs)

    # ---------- two-factor (screens only; not tested against a live Supabase project) ----------
    MFA="""
c.auth.mfa={state:{aal:window.__AAL||'aal1',next:window.__NEXT||'aal1',factors:window.__FACT||[]},
 getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:c.auth.mfa.state.aal,nextLevel:c.auth.mfa.state.next},error:null}),
 listFactors:async()=>({data:{totp:c.auth.mfa.state.factors},error:null}),
 enroll:async()=>({data:{id:'f1',totp:{qr_code:'data:image/svg+xml;utf-8,<svg xmlns=%22http://www.w3.org/2000/svg%22/>',secret:'JBSWY3DPEHPK3PXP'}},error:null}),
 challengeAndVerify:async(a)=>{window.__LOG.push({mfa:'verify',args:a});return a.code==='123456'?(c.auth.mfa.state.aal='aal2',c.auth.mfa.state.factors=[{id:'f1',status:'verified'}],{data:{},error:null}):{data:null,error:{message:'bad'}}}};"""
    pg=new(PU,'window.__NEXT="aal2";window.__FACT=[{id:"f1",status:"verified"}];'+fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)],extra=MFA),ready='#mfa')
    ok('2FA: account with a second factor is asked for a code BEFORE any booking data is shown','Two-factor code' in pg.inner_text('#main') and pg.locator('#bk-root').count()==0)
    pg.fill('#mfa','000000');pg.click('button[type=submit]');pg.wait_for_selector('#mfa');ok('2FA: wrong code is refused, still no data','not accepted' in pg.inner_text('#main') and pg.locator('#bk-root').count()==0)
    pg.fill('#mfa','123456');pg.click('button[type=submit]');pg.wait_for_selector('#bk-root');ok('2FA: right code opens the portal',pg.locator('#bk-root').count()==1)
    # ---------- customer data access request (export) ----------
    AP="window.__DB.bk_appointments.push({id:'e1',business_id:'bizA',ref_code:'R1',service_name:'Cut',price_text:'$30',duration_min:30,appt_date:'2030-01-10',start_time:'09:00:00',status:'completed',customer_name:'Ann Export',customer_email:'ann@example.invalid',customer_phone:'4075550100',notes:'hello',consent_at:'2030-01-01T00:00:00Z',consent_version:'1',created_at:'2030-01-01'},{id:'e2',business_id:'bizA',ref_code:'R2',service_name:'Cut',price_text:'$30',duration_min:30,appt_date:'2030-01-11',start_time:'09:00:00',status:'pending',customer_name:'Bob Other',customer_email:'bob@example.invalid',customer_phone:'4075550101',notes:null,consent_at:null,consent_version:null,created_at:'2030-01-01'},{id:'e3',business_id:'bizB',ref_code:'R3',service_name:'Cut',price_text:'$30',duration_min:30,appt_date:'2030-01-12',start_time:'09:00:00',status:'completed',customer_name:'Ann Elsewhere',customer_email:'ann@example.invalid',customer_phone:'4075550102',notes:'OTHER BUSINESS',consent_at:null,consent_version:null,created_at:'2030-01-01'});"
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)],extra=AP));manage(pg);pg.click('button[data-m=tab][data-t=privacy]');pg.wait_for_selector('form[data-m=export]')
    pg.fill('form[data-m=export] [name=email]','  ANN@example.invalid ')
    with pg.expect_download() as dl: pg.click('form[data-m=export] button')
    d=dl.value;import json as _j;doc=_j.load(open(d.path()))
    ok('EXPORT: one customer\'s data downloads as a file for THIS business only (other business and other customers excluded)',doc['appointment_count']==1 and doc['appointments'][0]['ref_code']=='R1' and 'OTHER BUSINESS' not in _j.dumps(doc) and 'bob@' not in _j.dumps(doc),doc)
    ok('EXPORT: file name carries business + date, content includes consent record, a privacy warning is shown',d.suggested_filename.startswith('customer-data-lumen-lace-') and doc['appointments'][0]['consent_version']=='1' and 'keep it private' in pg.inner_text('#toast'),d.suggested_filename)
    ok('EXPORT: query is limited to this business and the typed email (database rules enforce it again)',[l for l in last(pg,table='bk_appointments',op='select')][-1]['filters']==[['business_id','bizA'],['customer_email','ann@example.invalid']],last(pg,table='bk_appointments',op='select')[-1:])
    pg.fill('form[data-m=export] [name=email]','nobody@example.invalid');pg.click('form[data-m=export] button');pg.wait_for_timeout(250)
    ok('EXPORT: unknown customer says none found, no file',"No appointments found" in pg.inner_text('#toast'))
    ok('EXPORT: no page errors',not pg.errs,pg.errs)
    # ---------- EMAIL STATES: never claim more than the provider told us ----------
    EM="window.__DB.bk_outbox.push({id:'o2',business_id:'bizA',kind:'customer_received',to_email:'sent@example.invalid',subject:'S',created_at:'2030-01-03T10:00:00Z',sent_at:'2030-01-03T10:01:00Z',last_error:null,attempts:1},{id:'o3',business_id:'bizA',kind:'owner_new',to_email:'bad@example.invalid',subject:'F',created_at:'2030-01-03T11:00:00Z',sent_at:null,last_error:'resend 422',attempts:5});"
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)],extra=EM));manage(pg);pg.click('button[data-m=tab][data-t=activity]');pg.wait_for_selector('#m-body table');qt=pg.inner_text('#m-body')
    ok('EMAIL: queued row says waiting, accepted row says "handed to email service" (not "sent"/"delivered"), failed row shows its error',('waiting' in qt) and ('handed to email service' in qt) and ('failed (resend 422)' in qt) and not re.search(r'\bdelivered\b',qt) and not re.search(r'\bsent\b\s*$',qt,re.M),qt[-600:])
    ok('EMAIL: the page says the provider accepting a message is not proof it reached the inbox','cannot confirm it reached the inbox' in qt,qt[-300:])
    # ---------- change password (owners get their first password from SiteSpring and must be able to replace it) ----------
    UPD="c.auth.updateUser=async(a)=>{window.__LOG.push({auth:'updateUser',keys:Object.keys(a)});window.__PWSEEN=a.password;return window.__PWFAIL?{data:null,error:{message:window.__PWFAIL}}:{data:{user:{}},error:null}};"
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='staff',label=None)],extra=UPD));pg.click('button[data-p=security]');pg.wait_for_selector('form[data-sec=pw]')
    ok('PASSWORD: staff and owners both see Change password under Account security',pg.locator('form[data-sec=pw] input[type=password]').count()==2 and pg.locator('form[data-sec=pw] input[autocomplete=new-password]').count()==2)
    def setpw(a,b):
        pg.fill('form[data-sec=pw] [name=np]',a);pg.fill('form[data-sec=pw] [name=np2]',b);pg.click('form[data-sec=pw] button');pg.wait_for_timeout(250)
    setpw('short1','short1');ok('PASSWORD: under 12 characters refused, nothing sent',"at least 12" in pg.inner_text('#toast') and not [l for l in log(pg) if l.get('auth')=='updateUser'])
    setpw('correct horse battery','correct horse batterx');ok('PASSWORD: mismatch refused, nothing sent',"do not match" in pg.inner_text('#toast') and not [l for l in log(pg) if l.get('auth')=='updateUser'])
    setpw('correct horse battery','correct horse battery');ul=[l for l in log(pg) if l.get('auth')=='updateUser']
    ok('PASSWORD: valid change sends exactly one update with only the password, fields cleared, password never shown',len(ul)==1 and ul[0]['keys']==['password'] and 'Password changed' in pg.inner_text('#toast') and pg.input_value('form[data-sec=pw] [name=np]')=='' and 'correct horse' not in pg.content())
    pg.evaluate("window.__PWFAIL='New password should be different from the old password.'");setpw('another long passphrase','another long passphrase')
    ok('PASSWORD: provider refusal is reported plainly (not claimed as changed)','not changed' in pg.inner_text('#toast') and 'Password changed' not in pg.inner_text('#toast'))
    ok('PASSWORD: no page errors',not pg.errs,pg.errs)
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)],extra=MFA));pg.click('button[data-p=security]');pg.wait_for_selector('#sec-root button:has-text("Set up")')
    pg.click('#sec-root button:has-text("Set up")');pg.wait_for_selector('#mfa-setup');ok('2FA setup: shows QR image and manual key','JBSWY3DPEHPK3PXP' in pg.inner_text('#sec-root') and pg.locator('#sec-root img').count()==1)
    pg.fill('#mfa-setup','123456');pg.click('#sec-root form button');pg.wait_for_selector('#sec-root :text("is ON")');ok('2FA setup: correct code turns it ON; verify call carries the new factor id',[l for l in log(pg) if l.get('mfa')=='verify'][-1]['args']=={'factorId':'f1','code':'123456'})
    ok('2FA screens: no page errors',not pg.errs,pg.errs)
    # mobile
    pg=new(PU,fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)]),w=390);manage(pg)
    ok('390px: every table cell carries its column name (cards on a phone are unreadable without it)',pg.evaluate("(()=>{const c=[...document.querySelectorAll('.wrap tr:not(.hd) td:not([colspan])')];return c.length>0&&c.every(td=>td.dataset.label!==undefined)&&c.filter(td=>td.dataset.label==='').length<=c.length/3})()"))
    ok('390px: management screen has no horizontal page overflow',pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
    br.close()
print(sum(res),'/',len(res))
sys.exit(0 if all(res) else 1)
