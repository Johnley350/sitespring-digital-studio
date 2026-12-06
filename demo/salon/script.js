(function(){'use strict';
var $=function(s,r){return(r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
document.documentElement.classList.add('js');
/* mobile menu */
var mb=$('.menu-btn'),menu=$('#menu');
mb.addEventListener('click',function(){var o=menu.classList.toggle('open');mb.setAttribute('aria-expanded',o)});
$$('#menu a').forEach(function(a){a.addEventListener('click',function(){menu.classList.remove('open');mb.setAttribute('aria-expanded','false')})});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&menu.classList.contains('open')){menu.classList.remove('open');mb.setAttribute('aria-expanded','false');mb.focus()}});
/* service tabs (all panels stay visible if JS is off) */
var tabs=$$('.tab'),panels=$$('.panel');
function pick(t,focus){tabs.forEach(function(x){var on=x===t;x.setAttribute('aria-selected',on);x.tabIndex=on?0:-1});panels.forEach(function(p){p.hidden=p.id!==t.getAttribute('aria-controls')});if(focus)t.focus()}
tabs.forEach(function(t,i){t.addEventListener('click',function(){pick(t)});t.addEventListener('keydown',function(e){var n=null;
 if(e.key==='ArrowRight')n=tabs[(i+1)%tabs.length];else if(e.key==='ArrowLeft')n=tabs[(i-1+tabs.length)%tabs.length];else if(e.key==='Home')n=tabs[0];else if(e.key==='End')n=tabs[tabs.length-1];
 if(n){e.preventDefault();pick(n,true)}})});
pick(tabs[0]);
/* gallery lightbox */
var lb=$('#lb'),last=null;
$$('.tile').forEach(function(t){t.addEventListener('click',function(){last=t;var s=$('svg',t).cloneNode(true);s.removeAttribute('data-i');$('#lbimg').replaceChildren(s);$('#lbcap').textContent=$('span',t).textContent;if(lb.showModal)lb.showModal();else lb.setAttribute('open','')})});
function closeLb(){if(lb.close)lb.close();else lb.removeAttribute('open');if(last)last.focus()}
$('#lbclose').addEventListener('click',closeLb);
lb.addEventListener('click',function(e){if(e.target===lb)closeLb()});
lb.addEventListener('close',function(){if(last)last.focus()});
/* Booking form. Talks to Supabase through two narrow public functions only (available times; request an appointment).
   A confirmation is shown ONLY when the server returns a reference code. Otherwise the visitor is told nothing was submitted. */
var cfg=window.SITESPRING_SUPABASE_CONFIG||{},f=$('#f'),res=$('#result'),slots=$('#slots'),sub=$('#submit'),svc=f.elements.service,dt=f.elements.date,tok=0,slotOK=false;
var MSG={INVALID_NAME:'Please enter your full name.',INVALID_EMAIL:'Please enter a valid email address.',INVALID_PHONE:'Please enter a valid phone number.',INVALID_SERVICE:'Please choose a service.',INVALID_NOTES:'Notes are too long (500 characters maximum).',INVALID_SLOT:'Please choose an available time.',
 SLOT_UNAVAILABLE:'Sorry, that time is no longer available. Please choose another time.',TOO_MANY_REQUESTS:'You already have several pending requests. Please wait for the salon to respond.',BOOKING_BUSY:'Booking requests are temporarily paused. Please try again later or call us.'};
function rpc(fn,args){
 if(!cfg.url||!cfg.anonKey)return Promise.reject({code:'NOT_CONFIGURED'});
 return fetch(cfg.url+'/rest/v1/rpc/'+fn,{method:'POST',headers:{apikey:cfg.anonKey,Authorization:'Bearer '+cfg.anonKey,'Content-Type':'application/json'},body:JSON.stringify(args)})
  .then(function(r){return r.json().catch(function(){return null}).then(function(j){if(r.ok)return j;throw{code:(j&&j.message)||'HTTP_'+r.status,status:r.status}})},function(){throw{code:'NETWORK'}})}
function pad(n){return(n<10?'0':'')+n}
(function(){var t=new Date(),m=new Date(t.getTime()+60*864e5),s=function(x){return x.getFullYear()+'-'+pad(x.getMonth()+1)+'-'+pad(x.getDate())};dt.min=s(t);dt.max=s(m)})();
function fmt(t){var h=+t.slice(0,2),m=t.slice(3,5);return(h%12||12)+':'+m+' '+(h<12?'AM':'PM')}
function fdate(d){var p=d.split('-'),x=new Date(+p[0],+p[1]-1,+p[2]);return x.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'})}
function note(txt){slots.replaceChildren();var p=document.createElement('p');p.className='fine';p.id='slots-msg';p.textContent=txt;slots.appendChild(p)}
function unavailable(){note('Online booking is not available right now. Nothing can be submitted. Please call us instead.');slotOK=false}
function loadSlots(){
 $('#e-time').textContent='';var s=svc.value,d=dt.value;slotOK=false;
 if(!s||!d)return note('Choose a service and a date to see open times.');
 var me=++tok;note('Checking availability...');
 rpc('salon_available_slots',{p_service:s,p_date:d}).then(function(list){
  if(me!==tok)return;
  if(!Array.isArray(list))return unavailable();
  if(!list.length)return note('No open times on this date (we are closed Sunday and Monday, or the day is full). Please try another date.');
  slotOK=true;slots.replaceChildren();
  list.forEach(function(t,i){var l=document.createElement('label'),inp=document.createElement('input'),sp=document.createElement('span');l.className='slot';inp.type='radio';inp.name='time';inp.value=t;inp.id='slot'+i;sp.textContent=fmt(t);l.appendChild(inp);l.appendChild(sp);slots.appendChild(l)});
 }).catch(function(e){if(me!==tok)return;note(e&&e.code==='NETWORK'?'We could not check availability. Please check your connection and try again. Nothing was submitted.':'Online booking is not available right now. Nothing can be submitted. Please call us instead.');slotOK=false})}
svc.addEventListener('change',loadSlots);dt.addEventListener('change',loadSlots);
var rules={service:function(){return svc.value?'':'Please choose a service.'},
 date:function(){return dt.value&&dt.value>=dt.min&&dt.value<=dt.max?'':'Please choose a date within the next 60 days.'},
 name:function(){return f.elements.name.value.trim().length>=2?'':'Please enter your full name.'},
 phone:function(){return f.elements.phone.value.replace(/\D/g,'').length>=7&&f.elements.phone.value.replace(/\D/g,'').length<=15?'':'Please enter a valid phone number.'},
 email:function(){return/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.elements.email.value.trim())?'':'Please enter a valid email address.'}};
function check(n){var m=rules[n](),e=$('#e-'+n);e.textContent=m;f.elements[n].setAttribute('aria-invalid',m?'true':'false');return!m}
Object.keys(rules).forEach(function(n){f.elements[n].addEventListener('blur',function(){check(n)})});
function show(cls,build){res.className='status '+cls;res.replaceChildren();build(res);res.hidden=false;res.scrollIntoView({block:'nearest'})}
function line(parent,txt,strong){var p=document.createElement('p');if(strong){var b=document.createElement('strong');b.textContent=txt;p.appendChild(b)}else p.textContent=txt;parent.appendChild(p);return p}
f.addEventListener('submit',function(e){e.preventDefault();if(sub.disabled)return;res.hidden=true;
 if(f.elements.website.value){show('bad',function(r){line(r,'Sorry, we could not submit your request. Nothing was submitted.')});return}
 var bad=Object.keys(rules).filter(function(n){return!check(n)}),pick=f.querySelector('input[name=time]:checked');
 if(!pick){$('#e-time').textContent=slotOK?'Please choose an available time.':'Please choose a service and date, then an available time.';if(!bad.length)(f.querySelector('input[name=time]')||svc).focus()}else $('#e-time').textContent='';
 if(bad.length||!pick){if(bad.length)f.elements[bad[0]].focus();return}
 sub.disabled=true;sub.textContent='Submitting...';
 var args={p_service:svc.value,p_date:dt.value,p_time:pick.value,p_name:f.elements.name.value.trim(),p_email:f.elements.email.value.trim(),p_phone:f.elements.phone.value.trim(),p_notes:f.elements.notes.value.trim()||null};
 rpc('salon_request_appointment',args).then(function(r){
  if(!r||!r.ref_code)throw{code:'BAD_RESPONSE'};
  show('ok',function(x){line(x,'Request received: your appointment is NOT confirmed yet.',true);line(x,r.service+' on '+fdate(r.date)+' at '+fmt(r.time)+' ('+r.duration_min+' min, '+r.price+').');
   var p=line(x,'Reference: ');var s=document.createElement('span');s.className='ref';s.textContent=r.ref_code;p.appendChild(s);
   line(x,'Status: pending. In this demo the request appears in the SiteSpring demo dashboard for approval; no email or text message is sent, and no real salon will act on it.')});
  f.reset();Object.keys(rules).forEach(function(k){f.elements[k].removeAttribute('aria-invalid')});note('Choose a service and a date to see open times.');slotOK=false;
 }).catch(function(er){var c=er&&er.code,m=MSG[c];
  if(!m)m=c==='NETWORK'||c==='BAD_RESPONSE'?'We could not confirm that your request was received. Please try again or call us before assuming it went through.':'Online booking is not available right now. Nothing was submitted. Please call us instead.';
  show('bad',function(x){line(x,m)});if(c==='SLOT_UNAVAILABLE')loadSlots();
 }).then(function(){sub.disabled=false;sub.textContent='Request appointment'})});
})();
