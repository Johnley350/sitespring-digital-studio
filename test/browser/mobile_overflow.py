#!/usr/bin/env python3
"""Phone-width audit: at 320/360/390 px, on every owner and Founder screen, NO visible element may stick out past the right/left edge of the
screen (not even inside a scroll box: users cannot find buttons that are off-screen) and the page must not scroll sideways."""
import sys,os
H=open(os.path.join(os.path.dirname(__file__),'manage_ui.py')).read().split('with sync_playwright() as p:')[0]
exec(H)
JS="""()=>{const W=document.documentElement.clientWidth,bad=[];
 for(const e of document.querySelectorAll('body *')){const cs=getComputedStyle(e);if(cs.display==='none'||cs.visibility==='hidden'||e.closest('[hidden]'))continue;
  if(e.closest('dialog:not([open])'))continue;const r=e.getBoundingClientRect();if(!r.width||!r.height)continue;
  if(r.right>W+1||r.left<-1){bad.push((e.tagName+(e.id?'#'+e.id:'')+(e.className&&e.className.baseVal===undefined?'.'+String(e.className).split(' ')[0]:'')+'['+(e.getAttribute('name')||e.getAttribute('data-m')||e.getAttribute('data-bk')||'')+'] r='+Math.round(r.right)+' W='+W))}}
 return{sw:document.documentElement.scrollWidth,W,bad:bad.slice(0,6),n:bad.length}}"""
with sync_playwright() as p:
    br=p.chromium.launch()
    def new(url,fix,w,ready):
        pg=br.new_context(viewport={'width':w,'height':800},device_scale_factor=1).new_page();pg.errs=[]
        pg.on('pageerror',lambda e:pg.errs.append(str(e)))
        pg.route(lambda u:('cdn.jsdelivr.net' in u) or ('/vendor/supabase-js/' in u),lambda r:r.fulfill(body=STUB+fix,content_type='application/javascript'))
        pg.on('dialog',lambda d:d.accept());pg.goto(url);pg.wait_for_selector(ready);return pg
    def chk(name,pg):
        pg.wait_for_timeout(250);r=pg.evaluate(JS);ok(f'{name}: nothing off-screen, no sideways scroll',r['sw']<=r['W']+1 and r['n']==0,r)
    for w in (320,360,390):
        pg=new('http://127.0.0.1:8775/portal.html',fx([BA],[dict(business_id='bizA',user_id='me-id',role='owner',label=None)]),w,'#bk-root table, #bk-root .note')
        chk(f'{w}px owner bookings',pg)
        pg.click('button[data-p=manage]');pg.wait_for_selector('#bkm-root button[data-m=tab]');chk(f'{w}px owner services',pg)
        for t in ('hours','team','settings','embed','privacy','activity'):
            pg.click(f'button[data-m=tab][data-t={t}]');pg.wait_for_timeout(300);chk(f'{w}px owner {t}',pg)
        pg.click('button[data-p=security]');chk(f'{w}px owner security',pg)
        pg=new('http://127.0.0.1:8775/admin.html',fx([BA],[],role='admin'),w,'nav a[data-v=dashboard]')
        pg.click('nav a[data-v=businesses]');pg.wait_for_selector('#bkm-root');pg.wait_for_timeout(300);chk(f'{w}px Founder all-businesses',pg)
        pg.click('button[data-m=new]');pg.wait_for_selector('dialog[open]');chk(f'{w}px Founder new-business dialog',pg)
    sys.exit(0 if all(res) else 1)
