/* SiteSpring booking widget (reusable). One script for every SiteSpring client site.
   Usage: put  <form data-bk-business="client-slug" ...>  on the page (markup template: docs/booking/widget-snippet.html)
   and load supabase-config.js, then this file. The widget talks ONLY to three public database functions, each scoped to
   the business slug. It never reads tables and holds no secrets (public project URL + public anon key only).
   A confirmation is shown ONLY when the server returns a reference code; otherwise the visitor is told nothing was submitted. */
(function(){'use strict';var SRC=(document.currentScript&&document.currentScript.src)||'';function safeUrl(u){return/^https:\/\/[^\s]{4,300}$/.test(String(u||''))?String(u):'#'}
/* Drop-in mode: <div data-bk-widget="client-slug"></div> builds the whole form itself (no markup to copy). Existing <form data-bk-business> markup still works. */
(function(){var h=document.querySelector('div[data-bk-widget]');if(!h||document.querySelector('form[data-bk-business]'))return;
 var slug=h.getAttribute('data-bk-widget');h.innerHTML='<form data-bk-business novalidate autocomplete="on" aria-label="Request an appointment">'
 +'<label>Service<select name="service" required aria-describedby="e-service"><option value="">Choose a service</option></select><span class="err" id="e-service"></span></label>'
 +'<label>Preferred date<input name="date" type="date" required aria-describedby="e-date"><span class="err" id="e-date"></span></label>'
 +'<fieldset class="times" aria-describedby="e-time"><legend>Available times</legend><div id="slots" role="radiogroup" aria-label="Available times" aria-live="polite"><p class="fine" id="slots-msg">Choose a service and a date to see open times.</p></div><span class="err" id="e-time"></span></fieldset>'
 +'<div class="row"><label>Full name<input name="name" autocomplete="name" required maxlength="100" aria-describedby="e-name"><span class="err" id="e-name"></span></label>'
 +'<label>Phone<input name="phone" type="tel" autocomplete="tel" inputmode="tel" required maxlength="30" aria-describedby="e-phone"><span class="err" id="e-phone"></span></label></div>'
 +'<label>Email<input name="email" type="email" autocomplete="email" required maxlength="200" aria-describedby="e-email"><span class="err" id="e-email"></span></label>'
 +'<label>Notes (optional)<textarea name="notes" maxlength="500"></textarea></label>'
 +'<div class="hp" aria-hidden="true"><label>Leave this field empty<input name="website" tabindex="-1" autocomplete="off"></label></div>'
 +'<button type="submit" id="submit">Request appointment</button><div class="status" id="result" role="status" aria-live="polite" hidden></div></form>';
 h.firstChild.setAttribute('data-bk-business',slug);if(h.hasAttribute('data-bk-demo'))h.firstChild.setAttribute('data-bk-demo','')})();
var f=document.querySelector('form[data-bk-business]');if(!f)return;
var biz=f.getAttribute('data-bk-business'),demo=f.hasAttribute('data-bk-demo'),cfg=window.SITESPRING_SUPABASE_CONFIG||{},dep={};
var $=function(s){return f.querySelector(s)},res=$('#result'),slots=$('#slots'),sub=$('#submit'),svc=f.elements.service,dt=f.elements.date,tok=0,slotOK=false,cat=null,tz=null;
var MSG={INVALID_NAME:'Please enter your full name.',INVALID_EMAIL:'Please enter a valid email address.',INVALID_PHONE:'Please enter a valid phone number.',INVALID_SERVICE:'Please choose a service.',INVALID_NOTES:'Notes are too long (500 characters maximum).',INVALID_SLOT:'Please choose an available time.',
 SLOT_UNAVAILABLE:'Sorry, that time is no longer available. Please choose another time.',TOO_MANY_REQUESTS:'You already have several pending requests. Please wait for a reply.',BOOKING_BUSY:'Booking requests are temporarily paused. Please try again later or call us.',
 CONSENT_REQUIRED:'Please tick the box to agree to the privacy notice.',RATE_LIMITED:'Too many requests from your connection. Please wait a while and try again, or call us.',DUPLICATE_REQUEST:'You already requested this exact time. Please wait for a reply.'};
function rpc(fn,args){
 if(!cfg.url||!cfg.anonKey)return Promise.reject({code:'NOT_CONFIGURED'});
 return fetch(cfg.url+'/rest/v1/rpc/'+fn,{method:'POST',headers:{apikey:cfg.anonKey,Authorization:'Bearer '+cfg.anonKey,'Content-Type':'application/json'},body:JSON.stringify(args)})
  .then(function(r){return r.json().catch(function(){return null}).then(function(j){if(r.ok)return j;throw{code:(j&&j.message)||'HTTP_'+r.status,status:r.status}})},function(){throw{code:'NETWORK'}})}
function pad(n){return(n<10?'0':'')+n}
function ymd(x){return x.getFullYear()+'-'+pad(x.getMonth()+1)+'-'+pad(x.getDate())}
function today(){try{return new Date().toLocaleDateString('en-CA',{timeZone:tz||undefined})}catch(e){return ymd(new Date())}}
function addDays(s,n){var p=s.split('-'),x=new Date(Date.UTC(+p[0],+p[1]-1,+p[2]+n));return x.getUTCFullYear()+'-'+pad(x.getUTCMonth()+1)+'-'+pad(x.getUTCDate())}
function fmt(t){var h=+t.slice(0,2),m=t.slice(3,5);return(h%12||12)+':'+m+' '+(h<12?'AM':'PM')}
function fdate(d){var p=d.split('-'),x=new Date(+p[0],+p[1]-1,+p[2]);return x.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'})}
function horizon(){return(cat&&cat.business&&cat.business.horizon_days)||60}
function note(txt){slots.replaceChildren();var p=document.createElement('p');p.className='fine';p.id='slots-msg';p.textContent=txt;slots.appendChild(p)}
function setErr(n,m){var e=$('#e-'+n);if(e)e.textContent=m}
function unavailable(){note('Online booking is not available right now. Nothing can be submitted. Please call us instead.');slotOK=false;sub.disabled=true;Array.prototype.forEach.call(f.elements,function(e){e.disabled=true})}
var cbox=null;
function consentRequired(){return!(cat&&cat.business&&cat.business.require_consent===false)}
/* Consent checkbox: uses markup already on the page (name="consent"), or adds one when the business requires it. The privacy link comes from the business's own settings. */
function consentUI(){var b=cat.business;cbox=f.elements.consent||null;
 if(!cbox&&b.require_consent!==false){var l=document.createElement('label'),sp=document.createElement('span'),er=document.createElement('span');
  l.className='bk-consent';l.style.cssText='display:flex;gap:.6rem;align-items:flex-start;font-weight:400;min-height:44px;padding:.35rem 0';
  cbox=document.createElement('input');cbox.type='checkbox';cbox.name='consent';cbox.id='bk-consent';cbox.style.cssText='width:auto;min-height:0;margin-top:.25rem;flex:none';cbox.setAttribute('aria-describedby','e-consent');
  sp.appendChild(document.createTextNode(demo?'I understand this is a demonstration website and I will use sample details, not my real ones.':'I agree that '+b.name+' may use my name, phone and email to handle this request.'));
  if(!demo&&b.privacy_url){sp.appendChild(document.createTextNode(' '));var a=document.createElement('a');a.href=safeUrl(b.privacy_url);a.target='_blank';a.rel='noopener';a.textContent='Privacy notice';sp.appendChild(a)}
  if(!demo&&b.terms_url){sp.appendChild(document.createTextNode(' \u00b7 '));var t=document.createElement('a');t.href=safeUrl(b.terms_url);t.target='_blank';t.rel='noopener';t.textContent='Terms';sp.appendChild(t)}
  l.appendChild(cbox);l.appendChild(sp);er.className='err';er.id='e-consent';f.insertBefore(l,sub);f.insertBefore(er,sub)}
 var pl=f.querySelector('a[data-bk-privacy]');if(pl&&b.privacy_url)pl.href=safeUrl(b.privacy_url)}
function setRange(){dt.min=today();dt.max=addDays(dt.min,horizon())}
/* load this business's public catalog; the page never trusts its own copy of services */
function init(){
 setRange();
 rpc('bk_public_catalog',{p_business:biz}).then(function(c){
  if(!c||!c.business||!c.business.enabled||!Array.isArray(c.services)||!c.services.length)return unavailable();
  cat=c;tz=c.business.timezone;setRange();consentUI();
  /* Services that need a deposit are labelled before the customer chooses. Older databases without payments answer 404: then there are none. */
  return rpc('bk_deposit_info',{p_business:biz}).then(function(d){return d&&typeof d==='object'&&!Array.isArray(d)?d:{}},function(){return{}}).then(function(d){dep=d;
  if(svc.options.length<=1&&c.services.length){var og={};c.services.forEach(function(s){var g=og[s.category];if(!g){g=og[s.category]=document.createElement('optgroup');g.label=s.category;svc.appendChild(g)}
    var o=document.createElement('option');o.value=s.name;o.textContent=s.name+' ('+s.price+(Number.isInteger(dep[s.name])?', $'+(dep[s.name]/100).toFixed(2)+' deposit':'')+')';g.appendChild(o)})}})
 }).catch(unavailable)}
/* Deposit: the page only LINKS to SiteSpring's payment page with a private token the database gave this customer. The amount is never taken from here. */
function offerDeposit(x,r,email){var cents=dep[r.service];if(!Number.isInteger(cents))return;var amt='$'+(cents/100).toFixed(2),p=document.createElement('p');p.textContent='A deposit of '+amt+' is required for this request. Requests whose deposit is not paid are released after a short time.';x.appendChild(p);
 var page='';try{page=new URL('book-pay.html',SRC||undefined).href}catch(e){}if(!page&&cfg.payPage)page=cfg.payPage;
 rpc('bk_pay_token',{p_ref:r.ref_code,p_email:email}).then(function(tk){var q=document.createElement('p');
  if(typeof tk==='string'&&/^[0-9a-f]{64}$/.test(tk)&&/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:\/])/.test(page)){var a=document.createElement('a');a.href=page+'?t='+tk;a.className='bk-pay';a.style.cssText='display:inline-block;padding:.7rem 1rem;border-radius:8px;background:#0b5fff;color:#fff;font-weight:600;text-decoration:none;min-height:44px';a.textContent='Pay '+amt+' deposit with PayPal';q.appendChild(a)}
  else q.textContent='We could not open the payment page. Please contact '+(r.business||'the business')+' to pay your deposit.';x.appendChild(q)},function(){var q=document.createElement('p');q.textContent='We could not open the payment page. Please contact '+(r.business||'the business')+' to pay your deposit.';x.appendChild(q)})}
function loadSlots(){
 setErr('time','');var s=svc.value,d=dt.value;slotOK=false;
 if(!s||!d)return note('Choose a service and a date to see open times.');
 var me=++tok;note('Checking availability...');
 rpc('bk_available_slots',{p_business:biz,p_service:s,p_date:d}).then(function(list){
  if(me!==tok)return;
  if(!Array.isArray(list))return unavailable();
  if(!list.length)return note('No open times on this date (closed, or the day is full). Please try another date.');
  slotOK=true;slots.replaceChildren();
  list.forEach(function(t,i){var l=document.createElement('label'),inp=document.createElement('input'),sp=document.createElement('span');l.className='slot';inp.type='radio';inp.name='time';inp.value=t;inp.id='slot'+i;sp.textContent=fmt(t);l.appendChild(inp);l.appendChild(sp);slots.appendChild(l)});
 }).catch(function(e){if(me!==tok)return;note(e&&e.code==='NETWORK'?'We could not check availability. Please check your connection and try again. Nothing was submitted.':'Online booking is not available right now. Nothing can be submitted. Please call us instead.');slotOK=false})}
svc.addEventListener('change',loadSlots);dt.addEventListener('change',loadSlots);
var rules={service:function(){return svc.value?'':'Please choose a service.'},
 date:function(){return dt.value&&dt.value>=dt.min&&dt.value<=dt.max?'':'Please choose a date within the next '+horizon()+' days.'},
 name:function(){return f.elements.name.value.trim().length>=2?'':'Please enter your full name.'},
 phone:function(){var n=f.elements.phone.value.replace(/\D/g,'').length;return n>=7&&n<=15?'':'Please enter a valid phone number.'},
 email:function(){return/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.elements.email.value.trim())?'':'Please enter a valid email address.'}};
function check(n){var m=rules[n]();setErr(n,m);f.elements[n].setAttribute('aria-invalid',m?'true':'false');return!m}
Object.keys(rules).forEach(function(n){f.elements[n].addEventListener('blur',function(){check(n)})});
function show(cls,build){res.className='status '+cls;res.replaceChildren();build(res);res.hidden=false;res.scrollIntoView({block:'nearest'})}
function line(parent,txt,strong){var p=document.createElement('p');if(strong){var b=document.createElement('strong');b.textContent=txt;p.appendChild(b)}else p.textContent=txt;parent.appendChild(p);return p}
f.addEventListener('submit',function(e){e.preventDefault();if(sub.disabled)return;res.hidden=true;
 if(f.elements.website&&f.elements.website.value){show('bad',function(r){line(r,'Sorry, we could not submit your request. Nothing was submitted.')});return}
 var bad=Object.keys(rules).filter(function(n){return!check(n)}),pick=f.querySelector('input[name=time]:checked');
 if(cbox&&consentRequired()&&!cbox.checked){setErr('consent','Please tick the box to agree.');bad.push('consent')}else setErr('consent','');
 if(!pick){setErr('time',slotOK?'Please choose an available time.':'Please choose a service and date, then an available time.');if(!bad.length)(f.querySelector('input[name=time]')||svc).focus()}else setErr('time','');
 if(bad.length||!pick){if(bad.length)f.elements[bad[0]].focus();return}
 sub.disabled=true;var label=sub.textContent;sub.textContent='Submitting...';
 var args={p_business:biz,p_service:svc.value,p_date:dt.value,p_time:pick.value,p_name:f.elements.name.value.trim(),p_email:f.elements.email.value.trim(),p_phone:f.elements.phone.value.trim(),p_notes:f.elements.notes.value.trim()||null,p_consent:!!(cbox&&cbox.checked)};
 rpc('bk_request_appointment',args).then(function(r){
  if(!r||!r.ref_code)throw{code:'BAD_RESPONSE'};
  show('ok',function(x){line(x,'Request received: your appointment is NOT confirmed yet.',true);line(x,r.service+' on '+fdate(r.date)+' at '+fmt(r.time)+' ('+r.duration_min+' min, '+r.price+').');
   var p=line(x,'Reference: ');var s=document.createElement('span');s.className='ref';s.textContent=r.ref_code;p.appendChild(s);
   line(x,demo?'Status: pending. In this demo the request appears in the SiteSpring demo dashboard for approval; no email or text message is sent, and no real business will act on it.':'Status: pending. '+(r.business||'The business')+' will review your request and contact you to confirm. Keep your reference number.');if(!demo)offerDeposit(x,r,args.p_email)});
  f.reset();Object.keys(rules).forEach(function(k){f.elements[k].removeAttribute('aria-invalid')});note('Choose a service and a date to see open times.');slotOK=false;
 }).catch(function(er){var c=er&&er.code,m=MSG[c];
  if(!m)m=c==='NETWORK'||c==='BAD_RESPONSE'?'We could not confirm that your request was received. Please try again or call us before assuming it went through.':'Online booking is not available right now. Nothing was submitted. Please call us instead.';
  show('bad',function(x){line(x,m)});if(c==='SLOT_UNAVAILABLE')loadSlots();
 }).then(function(){if(!(cat&&cat.business&&cat.business.enabled===false)&&cat)sub.disabled=false;sub.textContent=label})});
init();
})();
