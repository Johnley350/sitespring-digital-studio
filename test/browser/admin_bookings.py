import threading,http.server,socketserver,functools,json,re
import sys
from playwright.sync_api import sync_playwright
import os; REPO=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
socketserver.TCPServer.allow_reuse_address=True
srv=socketserver.TCPServer(('127.0.0.1',8773),functools.partial(Q,directory=REPO));threading.Thread(target=srv.serve_forever,daemon=True).start()
STUB=open(os.path.join(os.path.dirname(__file__),'stub.js')).read();res=[]
def ok(n,c,x=''):c=bool(c);res.append(c);print(('PASS ' if c else 'FAIL ')+n+(' '+str(x)[:300] if not c and x else ''))
SAL="""
window.__DB.bk_businesses=[{id:'bizA',slug:'lumen-lace',name:'Lumen & Lace Salon (demo)',timezone:'America/New_York',status:'active',booking_enabled:true,capacity:2,slot_minutes:30,lead_minutes:60,horizon_days:60},{id:'bizB',slug:'bella-barbers',name:'Bella Barbers (test)',timezone:'America/Chicago',status:'active',booking_enabled:true,capacity:1,slot_minutes:30,lead_minutes:60,horizon_days:30}];
window.__DB.bk_members=[];
window.__DB.bk_appointments=[
{business_id:'bizA',id:'a1',ref_code:'REF00001',service_name:"Women's cut & style",price_text:'$65',duration_min:60,appt_date:'2030-06-18',start_time:'09:00:00',customer_name:'ZZ_TEST Ann',customer_email:'ann@example.invalid',customer_phone:'(407) 555-0101',notes:'first visit',status:'pending'},
{business_id:'bizA',id:'a2',ref_code:'REF00002',service_name:'Balayage',price_text:'$220+',duration_min:180,appt_date:'2030-06-18',start_time:'13:30:00',customer_name:'<img src=x onerror=window.__x=1>',customer_email:'bob@example.invalid',customer_phone:'4075550102',status:'pending'},
{business_id:'bizA',id:'a3',ref_code:'REF00003',service_name:'Gel manicure',price_text:'$45',duration_min:45,appt_date:'2030-06-19',start_time:'15:00:00',customer_name:'ZZ_TEST Cy',customer_email:'cy@example.invalid',customer_phone:'4075550103',status:'approved'},
{business_id:'bizA',id:'a4',ref_code:'REF00004',service_name:'Lash lift',price_text:'$85',duration_min:60,appt_date:'2030-06-20',start_time:'10:00:00',customer_name:'ZZ_TEST Dee',customer_email:'dee@example.invalid',customer_phone:'4075550104',status:'rejected'},
{business_id:'bizA',id:'a5',ref_code:'REF00005',service_name:'Brow tint',price_text:'$20',duration_min:30,appt_date:'2030-06-21',start_time:'11:00:00',customer_name:'ZZ_TEST Eve',customer_email:'eve@example.invalid',customer_phone:'4075550105',status:'completed'}];
window.__FAIL=null;
const _cc=window.supabase.createClient;window.supabase.createClient=function(){const c=_cc.apply(this,arguments),orig=c.rpc,from=c.from;
 c.rpc=function(n,a){if(!n.startsWith('bk_'))return orig.apply(this,arguments);window.__LOG.push({rpc:n,args:a});
  if(window.__FAIL)return Promise.resolve({data:null,error:{message:window.__FAIL}});
  const t=window.__DB.bk_appointments,x=t.find(r=>r.id===a.p_id);
  if(n==='bk_available_slots')return Promise.resolve({data:['09:00:00','13:00:00','16:30:00'],error:null});
  if(!x)return Promise.resolve({data:null,error:{message:'NOT_FOUND'}});
  if(n==='bk_admin_set_status'){x.status=a.p_status;if(a.p_note)x.admin_note=a.p_note;return Promise.resolve({data:{id:x.id,status:x.status},error:null})}
  if(n==='bk_admin_reschedule'){x.orig_date=x.orig_date||x.appt_date;x.orig_time=x.orig_time||x.start_time;x.appt_date=a.p_date;x.start_time=a.p_time;x.status='rescheduled';return Promise.resolve({data:{id:x.id},error:null})}};
 c.from=function(t){const b=from.call(this,t);if(t==='bk_appointments'){const e=b.order;b.order=function(){return b};}return b};return c};"""
with sync_playwright() as p:
    br=p.chromium.launch()
    def new(sal=True,w=1280,extra=''):
        pg=br.new_context(viewport={'width':w,'height':900}).new_page();pg.errs=[];pg.confirms=[];pg.prompts=['']
        pg.on('pageerror',lambda e:pg.errs.append(str(e)))
        pg.route(lambda u:('cdn.jsdelivr.net' in u) or ('/vendor/supabase-js/' in u),lambda r:r.fulfill(body=STUB+(SAL if sal else '')+extra,content_type='application/javascript'))
        def dlg(d):
            if d.type=='confirm':
                pg.confirms.append(d.message); d.accept() if pg.__dict__.get('accept',True) else d.dismiss()
            elif d.type=='prompt': d.accept(pg.prompts[0])
            else: d.accept()
        pg.on('dialog',dlg); pg.accept=True
        pg.goto('http://127.0.0.1:8773/admin.html');pg.wait_for_selector('nav a[data-v=dashboard]');return pg
    def go(pg,v):pg.click(f'nav a[data-v={v}]');pg.wait_for_timeout(150)
    def log(pg):return pg.evaluate('window.__LOG')
    def rows(pg):return pg.locator('#main table tr').count()-1
    pg=new(False);ok('table absent (migration not applied): no Bookings nav, no dashboard KPIs, no error toast',pg.locator('nav a[data-v=bookings]').count()==0 and 'Booking requests pending' not in pg.inner_text('#main') and not pg.is_visible('#toast'),pg.inner_text('#toast'))
    ok('table absent: no page errors',not pg.errs,pg.errs)
    pg=new();ok('present: nav shows Salon bookings with pending count (2)',pg.locator('nav a[data-v=bookings]').inner_text().strip()=='Bookings (2)',pg.locator('nav a[data-v=bookings]').inner_text())
    m=pg.inner_text('#main');ok('dashboard: pending 2, approved upcoming 1',re.search(r'Booking requests pending \(all businesses\)\s*2',m) and re.search(r'Bookings approved, upcoming\s*1',m),m[-500:])
    ROW="({business_id:'bizA',id:'x'+i,ref_code:'REFX'+i,service_name:'Old',price_text:'$1',duration_min:30,appt_date:'%s',start_time:'09:00:00',customer_name:'Old',customer_email:'o@example.invalid',customer_phone:'4075550100',status:'%s'})"
    OLD="window.__DB.bk_appointments.push(...Array.from({length:1500},(_,i)=>"+ROW%('2020-01-01','completed')+"));"
    pg=new(extra=OLD);m=pg.inner_text('#main')
    ok('SCALE dashboard: 1500 old finished bookings do not hide or change the real numbers (pending 2, upcoming 1, no "+")',re.search(r'Booking requests pending \(all businesses\)\s*2\b(?!\+)',m) and re.search(r'Bookings approved, upcoming\s*1\b(?!\+)',m) and '+' not in m.split('upcoming')[1][:4],m[-300:])
    PEND="window.__DB.bk_appointments.push(...Array.from({length:1200},(_,i)=>"+ROW%('2030-07-01','pending')+"));"
    pg=new(extra=PEND);m=pg.inner_text('#main')
    ok('SCALE dashboard: more than 1000 waiting requests shows "NNN+" with a plus sign (honest cap), never a silently wrong number',(lambda g:g and int(g.group(1))>=990)(re.search(r'Booking requests pending \(all businesses\)\s*(\d+)\+',m)),m[-300:])
    pg=new()
    go(pg,'bookings');m=pg.inner_text('#main')
    ok('default view lists pending requests with customer name, phone, email, service, date and 12-hour time','ZZ_TEST Ann' in m and '(407) 555-0101' in m and 'ann@example.invalid' in m and "Women's cut & style" in m and '2030-06-18 9:00 AM' in m and 'pending' in m and rows(pg)==2,m)
    ok('notes and honest "not notified" warning shown','first visit' in m and 'NOT notified' in m)
    ok('XSS: hostile customer name is shown as text',pg.evaluate('window.__x===undefined') and pg.locator('#main img').count()==0 and '<img' in pg.inner_text('#main'))
    pg.click('button[data-bk=filter][data-s=all]');ok('filter All: 5 rows',rows(pg)==5)
    pg.click('button[data-bk=filter][data-s=approved]');ok('filter Approved: 1 row (Cy)',rows(pg)==1 and 'ZZ_TEST Cy' in pg.inner_text('#main'))
    pg.click('button[data-bk=filter][data-s=rejected]');ok('terminal rows (rejected) have no action buttons',pg.locator('#main button[data-bk=set],#main button[data-bk=res]').count()==0)
    pg.click('button[data-bk=filter][data-s=completed]');ok('terminal rows (completed) have no action buttons',pg.locator('#main button[data-bk=set],#main button[data-bk=res]').count()==0)
    pg.click('button[data-bk=filter][data-s=pending]')
    # approve
    pg.locator('button[data-bk=set][data-id=a1][data-s=approved]').click();pg.wait_for_timeout(300)
    rp=[l for l in log(pg) if l.get('rpc')=='bk_admin_set_status'];ok('approve: calls admin RPC with id+approved',rp and rp[-1]['args']['p_id']=='a1' and rp[-1]['args']['p_status']=='approved',rp)
    ok('approve: confirm dialog warned customer is not notified automatically',any('not notified automatically' in c for c in pg.confirms),pg.confirms)
    ok('approve: row leaves Pending, nav count now 1',rows(pg)==1 and 'Bookings (1)' in pg.locator('nav a[data-v=bookings]').inner_text())
    # reject with note
    pg.prompts[0]='Fully booked that day';pg.locator('button[data-bk=set][data-id=a2][data-s=rejected]').click();pg.wait_for_timeout(300)
    rp=[l for l in log(pg) if l.get('rpc')=='bk_admin_set_status'][-1];ok('reject: RPC rejected with note',rp['args']['p_status']=='rejected' and rp['args']['p_note']=='Fully booked that day',rp)
    # cancel declined
    pg.click('button[data-bk=filter][data-s=approved]');n0=len([l for l in log(pg) if l.get('rpc')])
    pg.accept=False;pg.locator('button[data-bk=set][data-id=a1][data-s=cancelled]').click();pg.wait_for_timeout(200)
    ok('cancel then decline confirm: NO rpc call, status unchanged',len([l for l in log(pg) if l.get('rpc')])==n0 and pg.evaluate("__DB.bk_appointments.find(r=>r.id==='a1').status")=='approved');pg.accept=True
    # reschedule
    pg.click('button[data-bk=filter][data-s=approved]');pg.locator('button[data-bk=res][data-id=a3]').click();pg.wait_for_selector('#dlg[open] input[name=d]')
    ok('reschedule dialog shows customer, service and current time','ZZ_TEST Cy' in pg.inner_text('#dlg') and 'Gel manicure' in pg.inner_text('#dlg') and '3:00 PM' in pg.inner_text('#dlg'))
    pg.fill('#dlg input[name=d]','2030-07-02');pg.dispatch_event('#dlg input[name=d]','change');pg.wait_for_function("document.querySelectorAll('#dlg select option').length>1")
    sl=[l for l in log(pg) if l.get('rpc')=='bk_available_slots'][-1];ok('reschedule: availability asked for that service/date and excludes this appointment',sl['args']=={'p_business':'lumen-lace','p_date':'2030-07-02','p_service':'Gel manicure','p_exclude':'a3'},sl)
    ok('reschedule: times listed in 12-hour format',pg.eval_on_selector_all('#dlg select option','o=>o.map(x=>x.textContent)')==['Choose a time','9:00 AM','1:00 PM','4:30 PM'])
    pg.evaluate("window.__FAIL='SLOT_UNAVAILABLE'");pg.select_option('#dlg select','13:00:00');pg.click('#dlg form button:not([type=button])');pg.wait_for_timeout(250)
    ok('reschedule rejected by server: friendly message, dialog still open, status unchanged','not available' in pg.inner_text('#toast') and pg.is_visible('#dlg') and pg.evaluate("__DB.bk_appointments.find(r=>r.id==='a3').status")=='approved',pg.inner_text('#toast'))
    pg.evaluate("window.__FAIL=null");pg.click('#dlg form button:not([type=button])');pg.wait_for_timeout(350)
    rr=[l for l in log(pg) if l.get('rpc')=='bk_admin_reschedule'][-1];ok('reschedule: RPC args exact',rr['args']['p_id']=='a3' and rr['args']['p_date']=='2030-07-02' and rr['args']['p_time']=='13:00:00',rr)
    pg.click('button[data-bk=filter][data-s=rescheduled]');m=pg.inner_text('#main');ok('rescheduled: new time shown with "moved from" original','2030-07-02 1:00 PM' in m and 'moved from 2030-06-19 3:00 PM' in m,m)
    # transition error
    pg.evaluate("window.__FAIL='INVALID_TRANSITION'");pg.locator('button[data-bk=set][data-id=a3][data-s=completed]').click();pg.wait_for_timeout(250)
    ok('invalid transition from server: friendly message',"not allowed" in pg.inner_text('#toast'),pg.inner_text('#toast'))
    ok('no direct table writes to bk_appointments (RPC only)',not [l for l in log(pg) if l.get('table')=='bk_appointments' and l.get('op') in ('insert','update','delete','upsert')])
    ok('no page errors',not pg.errs,pg.errs)
    pg=new(True,390);go(pg,'bookings');pg.click('button[data-bk=filter][data-s=all]');ok('mobile 390: bookings view does not overflow horizontally',pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
    ok('390px: every table cell carries its column name (cards on a phone are unreadable without it)',pg.evaluate("(()=>{const c=[...document.querySelectorAll('.wrap tr:not(.hd) td:not([colspan])')];return c.length>0&&c.every(td=>td.dataset.label!==undefined)&&c.filter(td=>td.dataset.label==='').length<=c.length/3})()"))
    pg=new();go(pg,'bookings')
    L=[c for c in log(pg) if c.get('table')=='bk_appointments' and ('or' in c or 'limit' in c)]
    ok('scale: bookings are loaded as a bounded window (recent + pending), newest first, with an explicit 1000-row limit',any('status.eq.pending' in str(c.get('or')) for c in L) and any(c.get('limit')==1000 for c in L),L)
    ok('scale: a period selector exists and waiting requests are always shown',pg.locator('select[data-bk=win]').count()==1 and 'Waiting requests are always shown' in pg.inner_text('#main'))
    pg.select_option('select[data-bk=win]','0');pg.wait_for_timeout(300)
    L2=[c for c in log(pg) if c.get('table')=='bk_appointments' and 'or' in c]
    ok('scale: "all time" drops the date window',len(L2)==len([c for c in L if 'or' in c]))
    ok('scale: no truncation warning when fewer than 1000 rows','Only the newest' not in pg.inner_text('#main'))
    br.close()
print(sum(res),'/',len(res))
sys.exit(0 if all(res) else 1)
