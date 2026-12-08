/* Per-business booking page. The business is chosen by ?b=<web name>; the form itself is the same audited widget used on client websites. */
(function(){'use strict';
var q=''; try{q=new URLSearchParams(location.search).get('b')||''}catch(e){}
var slug=/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(q)?q:'';
var host=document.getElementById('bp-host'),title=document.getElementById('bp-title'),sub=document.getElementById('bp-sub'),kick=document.getElementById('bp-kicker');
function say(t){var p=document.createElement('p');p.className='bp-msg';p.textContent=t;host.replaceChildren(p)}
if(!slug){title.textContent='Booking page not found';sub.textContent='';say('This link is missing the business name. Please use the link the business gave you.');return}
var cfg=window.SITESPRING_SUPABASE_CONFIG||{};
if(!cfg.url||!cfg.anonKey){title.textContent='Booking unavailable';say('Online booking is not set up yet. Please contact the business directly.');return}
fetch(cfg.url+'/rest/v1/rpc/bk_public_catalog',{method:'POST',headers:{apikey:cfg.anonKey,Authorization:'Bearer '+cfg.anonKey,'Content-Type':'application/json'},body:JSON.stringify({p_business:slug})})
 .then(function(r){if(!r.ok)throw 0;return r.json()})
 .then(function(c){
  if(!c||!c.business){title.textContent='Booking page not found';sub.textContent='';say('We could not find this business. Please check the link, or contact them directly.');return}
  var b=c.business;title.textContent=b.name;document.title='Book an appointment - '+b.name;kick.textContent='Online booking';
  if(b.enabled===false){sub.textContent='';say('Online booking is not open right now. Please contact '+b.name+' directly.');return}
  var d=document.createElement('div');d.setAttribute('data-bk-widget',slug);host.replaceChildren(d);
  var s=document.createElement('script');s.src='booking-widget.js';document.body.appendChild(s)})
 .catch(function(){title.textContent='Booking unavailable';say('We could not load this booking page. Please try again in a moment, or contact the business directly.')});
})();
